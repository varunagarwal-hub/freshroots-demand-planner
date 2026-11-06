// Metrics over time, business results and kill-criteria warnings.
const { parseCsv, parseNumber, round } = require('./util');
const { nowIso } = require('./db');
const { UserError } = require('./review');

async function runMetrics(db) {
  const runs = await db.all("SELECT * FROM runs WHERE status IN ('ready', 'po_created') ORDER BY id");
  const out = [];
  for (const run of runs) {
    const recs = await db.all('SELECT * FROM recommendations WHERE run_id = ?', run.id);
    const normal = recs.filter(r => !r.is_exception);
    const decided = normal.filter(r => ['approved', 'edited', 'rejected', 'alternative'].includes(r.status));
    const unchanged = decided.filter(r => r.status === 'approved').length;
    const exceptions = await db.all('SELECT * FROM exceptions WHERE run_id = ?', run.id);
    const byType = {};
    for (const e of exceptions) for (const t of JSON.parse(e.types)) byType[t] = (byType[t] || 0) + 1;
    const geminiAnswered = recs.filter(r => r.llm_action).length;
    const firstDecision = (await db.get('SELECT MIN(decided_at) AS t FROM decisions WHERE run_id = ?', run.id)).t;
    const reviewSeconds = (await db.get('SELECT COALESCE(SUM(seconds), 0) AS s FROM review_sessions WHERE run_id = ?', run.id)).s;
    let dataAge = null;
    if (run.data_as_of) {
      // Age of the data on the run date, plus the time from the run starting to the first decision.
      const at = firstDecision ? new Date(firstDecision) : null;
      const runDay = new Date((run.run_date || run.data_as_of) + 'T00:00:00Z');
      if (at) dataAge = round(((runDay - new Date(run.data_as_of + 'T00:00:00Z')) + Math.max(0, at - new Date(run.started_at))) / 86400000, 1);
    }
    out.push({
      run_id: run.id,
      run_date: run.run_date,
      status: run.status,
      ai_status: run.ai_status,
      skus: recs.length,
      decided: decided.length,
      approved_unchanged_pct: decided.length ? round(unchanged / decided.length, 4) : null,
      override_rate: decided.length ? round((decided.length - unchanged) / decided.length, 4) : null,
      exceptions: exceptions.length,
      exception_rate: recs.length ? round(exceptions.filter(e => e.recommendation_id).length / recs.length, 4) : null,
      exceptions_by_type: byType,
      mismatch_rate: geminiAnswered ? round((byType.LLM_RULE_MISMATCH || 0) / geminiAnswered, 4) : null,
      review_minutes: reviewSeconds ? round(reviewSeconds / 60, 1) : (firstDecision ? 0 : null),
      data_age_days: dataAge,
    });
  }
  return out;
}

async function topOverrideReasons(db, limit = 8) {
  const rows = await db.all("SELECT override_reason FROM decisions WHERE is_override = 1 AND override_reason IS NOT NULL AND decision != 'exception'");
  const counts = new Map();
  for (const r of rows) {
    const k = r.override_reason.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!]+$/, '');
    const e = counts.get(k) || { reason: r.override_reason.trim(), count: 0 };
    e.count++;
    counts.set(k, e);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, limit);
}

function killWarnings(perRun, criteria) {
  const warnings = [];
  for (const c of criteria || []) {
    const vals = perRun.map(r => r[c.metric]).filter(v => v !== null && v !== undefined);
    const n = c.runs_in_a_row || 1;
    if (vals.length >= n && vals.slice(-n).every(v => v > c.above)) {
      warnings.push({ metric: c.metric, above: c.above, runs_in_a_row: n, message: c.message || `${c.metric} above ${c.above} for ${n} runs in a row.` });
    }
  }
  return warnings;
}

// ---- Business results ----
function quarterOf(month) {
  const [y, m] = month.split('-').map(Number);
  return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
}

async function businessResults(db) {
  const months = await db.all('SELECT * FROM business_results ORDER BY month');
  const q = new Map();
  for (const r of months) {
    const k = quarterOf(r.month);
    const e = q.get(k) || { quarter: k, stockout_lost_sales: 0, writeoffs: 0, months: 0 };
    e.stockout_lost_sales += r.stockout_lost_sales || 0;
    e.writeoffs += r.writeoffs || 0;
    e.months++;
    q.set(k, e);
  }
  return { months, quarters: [...q.values()] };
}

// Accepts CSV text with columns Month (YYYY-MM), Stockout_Lost_Sales, Writeoffs (rupees).
async function saveBusinessResults(db, { csv, rows }) {
  let input = rows;
  if (csv) {
    const parsed = parseCsv(csv);
    const need = ['Month', 'Stockout_Lost_Sales', 'Writeoffs'];
    const missing = need.filter(c => !parsed.header.includes(c));
    if (missing.length) throw new UserError(`The file needs these columns: ${need.join(', ')}. Missing: ${missing.join(', ')}.`);
    input = parsed.rows.map(r => ({ month: r.Month, stockout_lost_sales: r.Stockout_Lost_Sales, writeoffs: r.Writeoffs, line: r._line }));
  }
  if (!Array.isArray(input) || !input.length) throw new UserError('No rows found.');
  const clean = input.map((r, i) => {
    const month = String(r.month || '').trim();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new UserError(`Row ${r.line || i + 1}: month must look like 2026-10.`);
    const s = parseNumber(r.stockout_lost_sales); const w = parseNumber(r.writeoffs);
    if (s.value === null || s.value < 0 || w.value === null || w.value < 0) throw new UserError(`Row ${r.line || i + 1}: amounts must be numbers in rupees (0 or more).`);
    return { month, s: s.value, w: w.value };
  });
  await db.tx(async (t) => {
    for (const r of clean) {
      await t.run(`INSERT INTO business_results (month, stockout_lost_sales, writeoffs, uploaded_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (month) DO UPDATE SET stockout_lost_sales = excluded.stockout_lost_sales, writeoffs = excluded.writeoffs, uploaded_at = excluded.uploaded_at`, r.month, r.s, r.w, nowIso());
    }
  });
  return clean.length;
}

async function metricsPayload(db, settings) {
  const perRun = await runMetrics(db);
  return {
    runs: perRun,
    top_override_reasons: await topOverrideReasons(db),
    business: await businessResults(db),
    baseline: settings.baseline || {},
    warnings: killWarnings(perRun, settings.kill_criteria),
    kill_criteria: settings.kill_criteria || [],
  };
}

module.exports = { runMetrics, topOverrideReasons, killWarnings, businessResults, saveBusinessResults, metricsPayload };
