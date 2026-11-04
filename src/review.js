// Raghav's decisions (the human gate) and draft purchase orders.
const fs = require('fs');
const path = require('path');
const { nowIso } = require('./db');
const { toCsv, parseCsv } = require('./util');

class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const j = s => (s === null || s === undefined ? null : JSON.parse(s));

async function getOpenRun(db, runId) {
  const run = await db.get('SELECT * FROM runs WHERE id = ?', runId);
  if (!run) throw new UserError('That run was not found.', 404);
  if (run.status === 'po_created') throw new UserError('Draft POs have already been created for this run, so its decisions are locked.', 409);
  if (run.status !== 'ready') throw new UserError('This run is not ready for review.', 409);
  return run;
}

function requireReason(reason, what) {
  const r = String(reason || '').trim();
  if (r.length < 3) throw new UserError(`Please give a reason for ${what}. Reasons are required for every override.`);
  return r;
}

// decision: approve | edit | reject | alternative
async function decideRecommendation(db, recId, body = {}) {
  const rec = await db.get('SELECT * FROM recommendations WHERE id = ?', recId);
  if (!rec) throw new UserError('That recommendation was not found.', 404);
  await getOpenRun(db, rec.run_id);
  if (rec.is_exception) throw new UserError('This SKU is an exception. Decide it in the Exceptions section.', 409);

  let { decision } = body;
  let action = rec.action;
  let qty = rec.quantity;
  let reason = null;
  if (decision === 'edit') {
    const q = Number(body.quantity);
    if (!Number.isFinite(q) || q < 0 || !Number.isInteger(q)) throw new UserError('Quantity must be a whole number, 0 or more.');
    if (q === rec.quantity) decision = 'approve';
    else {
      reason = requireReason(body.reason, 'changing the quantity');
      qty = q;
      if (q > 0 && !['REORDER', 'REORDER_IMMEDIATE'].includes(action)) action = 'REORDER';
    }
  } else if (decision === 'reject') {
    reason = requireReason(body.reason, 'rejecting a recommendation');
    action = 'REJECTED'; qty = 0;
  } else if (decision === 'alternative') {
    const alts = j(rec.alternatives) || [];
    const alt = alts[Number(body.alternativeIndex)];
    if (!alt) throw new UserError('That alternative was not found.');
    reason = requireReason(body.reason, 'choosing an alternative');
    action = alt.action; qty = alt.quantity;
  } else if (decision !== 'approve') {
    throw new UserError('Unknown decision.');
  }
  const statusFor = { approve: 'approved', edit: 'edited', reject: 'rejected', alternative: 'alternative' };
  await db.tx(async (t) => {
    await t.run(`INSERT INTO decisions (run_id, recommendation_id, sku_id, decided_at, decision, action, quantity, recommended_qty, is_override, override_reason)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    rec.run_id, rec.id, rec.sku_id, nowIso(), decision, action, qty, rec.quantity, decision === 'approve' ? 0 : 1, reason);
    await t.run('UPDATE recommendations SET status = ?, decided_action = ?, decided_qty = ? WHERE id = ?', statusFor[decision], action, qty, rec.id);
  });
  return db.get('SELECT * FROM recommendations WHERE id = ?', rec.id);
}

async function approveAll(db, runId) {
  await getOpenRun(db, runId);
  const pending = await db.all("SELECT id FROM recommendations WHERE run_id = ? AND status = 'pending' AND is_exception = 0", runId);
  for (const p of pending) await decideRecommendation(db, p.id, { decision: 'approve' });
  return pending.length;
}

// choice: rules | gemini | alternative | custom | other_distributor | no_order ; note always required.
// distributors: the distributor list, needed to check an "other_distributor" choice.
async function decideException(db, excId, body = {}, { distributors = [] } = {}) {
  const exc = await db.get('SELECT * FROM exceptions WHERE id = ?', excId);
  if (!exc) throw new UserError('That exception was not found.', 404);
  await getOpenRun(db, exc.run_id);
  const note = String(body.note || '').trim();
  if (note.length < 3) throw new UserError('Please add a note explaining your decision. Every exception needs one.');
  const rec = exc.recommendation_id ? await db.get('SELECT * FROM recommendations WHERE id = ?', exc.recommendation_id) : null;

  let action = 'NO_ORDER';
  let qty = 0;
  let party = null;
  const choice = body.choice || (rec ? 'no_order' : 'acknowledge');
  if (rec) {
    if (choice === 'rules') {
      if (rec.rule_action === 'EXCEPTION') throw new UserError('The rule checker has no answer for this SKU. Choose another option.');
      action = rec.rule_action; qty = rec.rule_qty;
    } else if (choice === 'gemini') {
      if (!rec.llm_action || rec.llm_action === 'EXCEPTION') throw new UserError('Gemini has no answer for this SKU. Choose another option.');
      action = rec.llm_action; qty = rec.llm_qty;
    } else if (choice === 'alternative') {
      const alt = (j(rec.alternatives) || [])[Number(body.alternativeIndex)];
      if (!alt) throw new UserError('That alternative was not found.');
      action = alt.action; qty = alt.quantity;
    } else if (choice === 'custom') {
      const q = Number(body.quantity);
      if (!Number.isFinite(q) || q < 0 || !Number.isInteger(q)) throw new UserError('Quantity must be a whole number, 0 or more.');
      qty = q; action = q > 0 ? 'REORDER' : 'NO_ORDER';
    } else if (choice === 'other_distributor') {
      const d = distributors.find(x => x.id === String(body.distributorId || '').trim().toUpperCase());
      if (!d) throw new UserError('Choose a distributor from the list.');
      if (!d.active) throw new UserError(`${d.name} is not active. Choose an active distributor.`);
      const q = Number(body.quantity);
      if (!Number.isFinite(q) || q <= 0 || !Number.isInteger(q)) throw new UserError('Enter the quantity to order from that distributor (a whole number above 0).');
      qty = q; action = 'REORDER'; party = d.id;
    } else if (choice !== 'no_order') throw new UserError('Unknown choice.');
  } else if (choice !== 'acknowledge' && choice !== 'no_order') {
    throw new UserError('This problem is not linked to a known SKU, so it can only be acknowledged.');
  }
  const ruleQty = rec ? (rec.rule_action === 'EXCEPTION' ? null : rec.rule_qty) : null;
  await db.tx(async (t) => {
    await t.run(`UPDATE exceptions SET status = 'decided', decided_at = ?, decision = ?, decision_action = ?, decision_qty = ?, note = ?, decision_party = ? WHERE id = ?`,
      nowIso(), choice, action, qty, note, party, exc.id);
    await t.run(`INSERT INTO decisions (run_id, recommendation_id, exception_id, sku_id, decided_at, decision, action, quantity, recommended_qty, is_override, override_reason)
            VALUES (?, ?, ?, ?, ?, 'exception', ?, ?, ?, ?, ?)`,
    exc.run_id, rec ? rec.id : null, exc.id, exc.sku_id, nowIso(), action, qty, ruleQty, ruleQty === null || ruleQty !== qty ? 1 : 0, note);
    if (rec) await t.run("UPDATE recommendations SET status = 'exception_decided', decided_action = ?, decided_qty = ?, decided_party = ? WHERE id = ?", action, qty, party, rec.id);
  });
  return db.get('SELECT * FROM exceptions WHERE id = ?', exc.id);
}

// One note for many exceptions: takes the rule checker's answer wherever it has one (a problem
// not linked to an SKU is acknowledged). Exceptions the rule checker cannot answer stay open.
async function acceptRuleAnswers(db, runId, note) {
  await getOpenRun(db, runId);
  if (String(note || '').trim().length < 3) throw new UserError('Please add a note. It is recorded on every exception decided this way.');
  const open = await db.all(`SELECT e.id, e.recommendation_id, r.rule_action FROM exceptions e LEFT JOIN recommendations r ON r.id = e.recommendation_id
                             WHERE e.run_id = ? AND e.status = 'open' ORDER BY e.id`, runId);
  let decided = 0;
  for (const e of open) {
    if (e.recommendation_id && (!e.rule_action || e.rule_action === 'EXCEPTION')) continue;
    await decideException(db, e.id, { choice: e.recommendation_id ? 'rules' : 'acknowledge', note });
    decided++;
  }
  return { decided, left_open: open.length - decided };
}

// Raghav's one decision on the run-wide data checks (old stock file, sales stopped arriving).
async function acceptDataChecks(db, runId, note) {
  const run = await getOpenRun(db, runId);
  const n = String(note || '').trim();
  if (!run.data_checks) throw new UserError('This run has no data warnings to accept.', 409);
  if (n.length < 3) throw new UserError('Please add a note, for example why the data is still good enough for this run.');
  const ack = { note: n, at: nowIso() };
  await db.run('UPDATE runs SET data_ack = ? WHERE id = ?', ack, runId);
  await db.run("INSERT INTO decisions (run_id, decided_at, decision, is_override, override_reason) VALUES (?, ?, 'data_check', 0, ?)", runId, ack.at, n);
  return ack;
}

const ORDER_STATUSES = ['approved', 'edited', 'alternative', 'exception_decided'];

// Lines that would go on a PO right now.
function approvedLines(db, runId) {
  return db.all(`SELECT r.*, m.sku_json FROM recommendations r JOIN sku_metrics m ON m.run_id = r.run_id AND m.sku_id = r.sku_id
                 WHERE r.run_id = ? AND r.status IN (${ORDER_STATUSES.map(() => '?').join(',')}) AND r.decided_qty > 0`, runId, ...ORDER_STATUSES);
}

async function gateStatus(db, runId) {
  const open = (await db.get("SELECT COUNT(*) AS n FROM exceptions WHERE run_id = ? AND status = 'open'", runId)).n;
  const undecided = (await db.get("SELECT COUNT(*) AS n FROM recommendations WHERE run_id = ? AND status = 'pending'", runId)).n;
  const run = await db.get('SELECT data_checks, data_ack FROM runs WHERE id = ?', runId);
  const dataOpen = !!(run && run.data_checks && !run.data_ack);
  return { open_exceptions: open, undecided_lines: undecided, approved_lines: (await approvedLines(db, runId)).length, data_check_open: dataOpen, can_create: open === 0 && !dataOpen };
}

// Distributors with their status (from an uploaded distributor_master.csv, else the data folder).
async function distributorList(db, cfg, activeStatuses = ['ACTIVE']) {
  try {
    const up = await db.get("SELECT content FROM data_files WHERE name = 'distributor_master.csv'");
    const text = up ? up.content : fs.readFileSync(path.join(cfg.dataFolder, 'distributor_master.csv'), 'utf8');
    return parseCsv(text).rows.map(r => {
      const status = String(r.Status || '').trim();
      return { id: String(r.Distributor_ID || '').trim().toUpperCase(), name: String(r.Distributor_Name || '').trim(), region: String(r.Region || '').trim(), status, active: activeStatuses.includes(status.toUpperCase()) };
    }).filter(d => d.id);
  } catch { return []; }
}

// Distributor names: from an uploaded distributor_master.csv if there is one, else the data folder.
async function distributorNames(db, cfg) {
  const names = new Map();
  try {
    const up = await db.get("SELECT content FROM data_files WHERE name = 'distributor_master.csv'");
    const text = up ? up.content : fs.readFileSync(path.join(cfg.dataFolder, 'distributor_master.csv'), 'utf8');
    for (const r of parseCsv(text).rows) names.set(String(r.Distributor_ID).trim().toUpperCase(), String(r.Distributor_Name).trim());
  } catch { /* names are optional */ }
  return names;
}

const PO_HEADER = ['Purchase Order Number', 'Purchase Order Date', 'Vendor Name', 'Vendor ID', 'SKU', 'Item Name', 'Quantity', 'Unit', 'Status'];

// The draft PO file (CSV) procurement can download, built from the saved draft PO lines.
async function poCsv(db, runId) {
  const rows = await db.all('SELECT * FROM draft_pos WHERE run_id = ? ORDER BY po_number, sku_id', runId);
  if (!rows.length) return null;
  return {
    fileName: rows[0].file_name,
    csv: toCsv(PO_HEADER, rows.map(r => [r.po_number, r.po_date, r.party_name, r.party_id, r.sku_id, r.item_name, r.quantity, r.unit, r.status])),
  };
}

async function createDraftPOs(db, cfg, runId) {
  const run = await getOpenRun(db, runId);
  const gate = await gateStatus(db, runId);
  if (gate.open_exceptions > 0) {
    throw new UserError(`${gate.open_exceptions} exception(s) still need a decision. Draft POs can only be created when every exception is decided.`, 409);
  }
  if (gate.data_check_open) throw new UserError('This run has data warnings (an old stock file or missing recent sales). Accept them on the Review page, or upload fresh files and run again, before creating draft POs.', 409);
  const lines = await approvedLines(db, runId);
  if (!lines.length) throw new UserError('There are no approved lines with a quantity above zero, so there is nothing to order.', 409);

  const groupBy = cfg.settings.purchase_orders?.group_by || 'Distributor_ID';
  const distNames = await distributorNames(db, cfg);
  const poDate = run.run_date;
  const createdAt = nowIso();
  const groups = new Map();
  for (const l of lines) {
    const sku = JSON.parse(l.sku_json);
    // An exception decided as "order from another distributor" goes on that distributor's PO.
    const party = (groupBy === 'Distributor_ID' && l.decided_party) || String(sku[groupBy] ?? '(none)').trim() || '(none)';
    if (!groups.has(party)) groups.set(party, []);
    groups.get(party).push({ l, sku });
  }
  const fileName = `draft_po_run${runId}_${poDate}.csv`;
  let lineCount = 0;
  await db.tx(async (t) => {
    await t.run('DELETE FROM draft_pos WHERE run_id = ?', runId);
    let n = 0;
    for (const [party, items] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
      n++;
      const poNumber = `DPO-${runId}-${String(n).padStart(3, '0')}`;
      const partyName = groupBy === 'Distributor_ID' ? (distNames.get(party) || party) : party;
      for (const { l, sku } of items) {
        await t.run(`INSERT INTO draft_pos (run_id, po_number, party_id, party_name, po_date, sku_id, item_name, quantity, unit, status, file_name, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
        runId, poNumber, party, partyName, poDate, l.sku_id, sku.SKU_Name, l.decided_qty, sku.Unit_of_Measure || '', fileName, createdAt);
        lineCount++;
      }
    }
    await t.run("UPDATE runs SET status = 'po_created' WHERE id = ?", runId);
    await t.run('UPDATE review_sessions SET ended_at = COALESCE(ended_at, ?) WHERE run_id = ?', createdAt, runId);
  });
  // On your own computer, also keep a copy in the exports folder.
  if (!cfg.cloud) {
    const { csv } = await poCsv(db, runId);
    fs.mkdirSync(cfg.exportFolder, { recursive: true });
    fs.writeFileSync(path.join(cfg.exportFolder, fileName), csv);
  }
  return { fileName, poCount: groups.size, lineCount };
}

// ---- Review time ----
async function startReview(db, runId) {
  const t = nowIso();
  return db.insert('INSERT INTO review_sessions (run_id, started_at, last_seen_at) VALUES (?, ?, ?)', runId, t, t);
}

async function pingReview(db, sessionId) {
  const s = await db.get('SELECT * FROM review_sessions WHERE id = ?', sessionId);
  if (!s || s.ended_at) return null;
  const t = new Date();
  // Count time only while the page is in use (gaps over 5 minutes count as a break).
  const gap = (t - new Date(s.last_seen_at)) / 1000;
  const add = gap <= 300 ? gap : 0;
  await db.run('UPDATE review_sessions SET last_seen_at = ?, seconds = seconds + ? WHERE id = ?', t.toISOString(), add, sessionId);
  return db.get('SELECT * FROM review_sessions WHERE id = ?', sessionId);
}

module.exports = {
  UserError, decideRecommendation, approveAll, decideException, acceptRuleAnswers, acceptDataChecks, distributorList, createDraftPOs, gateStatus, approvedLines, startReview, pingReview, poCsv,
};
