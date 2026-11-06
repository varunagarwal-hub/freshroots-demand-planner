// One planning run: load -> clean -> numbers -> rules + Gemini -> exceptions -> save.
const { loadExport } = require('./loader');
const { processData, summarise } = require('./cleaning');
const { computeMetrics } = require('./numbers');
const { checkSku, sameFlags, sortFlags } = require('./rules');
const { loadRules } = require('./config');
const ai = require('./ai');
const { nowIso } = require('./db');
const { todayStr, mean, weekMonday, parseDate, daysBetween } = require('./util');

// "2026-10-19" or a Date -> "19 Oct 2026"
const niceDate = d => (typeof d === 'string' ? parseDate(d) : d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const EXCEPTION_PRIORITY = ['DATA_ISSUE', 'LLM_RULE_MISMATCH', 'CONFLICTING_FLAGS', 'UNUSUAL_DISTRIBUTOR', 'SUDDEN_SWING', 'NEW_LAUNCH'];

async function createRun(db, { runDate, trigger }) {
  return db.insert('INSERT INTO runs (started_at, run_date, trigger, status, progress) VALUES (?, ?, ?, ?, ?)', nowIso(), runDate, trigger, 'running', 'Starting');
}

async function failRun(db, runId, message) {
  await db.run('UPDATE runs SET status = ?, error = ?, finished_at = ?, lease_until = NULL WHERE id = ?', 'failed', message, nowIso(), runId);
}

const setProgress = (db, runId, text) => db.run('UPDATE runs SET progress = ? WHERE id = ?', text, runId);

// Files uploaded in the app (they replace the matching files in the data folder).
async function uploadedFiles(db) {
  const rows = await db.all('SELECT name, content FROM data_files');
  return Object.fromEntries(rows.map(r => [r.name, r.content]));
}

// Distributor-level check, used only when distributor_sales.csv is provided.
function unusualDistributors(rows, threshold) {
  const out = new Map();
  if (!rows || !rows.length) return out;
  const byDist = new Map();
  for (const r of rows) {
    const d = String(r.Distributor_ID || '').trim().toUpperCase();
    const w = String(r.Week || '').trim().toUpperCase();
    const u = Number(r.Units_Sold);
    if (!d || !/^\d{4}-W\d{2}$/.test(w) || !isFinite(u)) continue;
    if (!byDist.has(d)) byDist.set(d, new Map());
    const m = byDist.get(d);
    m.set(w, (m.get(w) || 0) + u);
  }
  for (const [d, weeks] of byDist) {
    const sorted = [...weeks.entries()].sort((a, b) => weekMonday(a[0]) - weekMonday(b[0]));
    if (sorted.length < 5) continue;
    const latest = sorted[sorted.length - 1][1];
    const avg4 = mean(sorted.slice(-5, -1).map(x => x[1]));
    if (avg4 > 0 && Math.abs(latest - avg4) / avg4 > threshold) {
      out.set(d, `Distributor ${d}'s latest week (${latest}) is ${Math.round(((latest - avg4) / avg4) * 100)}% away from its 4-week average (${Math.round(avg4)}).`);
    }
  }
  return out;
}

// Runs (or carries on) a planning run. Returns { done: true } when finished. Throws
// OutOfTimeError when the time budget runs out before all Gemini requests were made; calling
// it again later carries on (answers already received come from the cache, and nothing is
// saved until the very end).
async function executeRun({ cfg, db, llm, runId, deadline = Infinity }) {
  const run = await db.get('SELECT * FROM runs WHERE id = ?', runId);
  if (llm) llm.deadline = deadline;
  const runDate = run.run_date;
  const s = cfg.settings;
  let aiDown = !llm;
  let aiNote = llm ? '' : 'No Gemini API key is set.';
  const model = cfg.geminiModel;
  const onAiError = (e) => {
    if (e instanceof ai.OutOfTimeError) throw e;
    if (e instanceof ai.AiUnavailableError) { aiDown = true; aiNote = e.message; return; }
    aiDown = true; aiNote = 'Gemini error: ' + String(e.message || e).slice(0, 200);
  };

  // 1. Rules
  let rules; let rulesText;
  try { ({ rules, text: rulesText } = await loadRules(cfg, db)); } catch (e) { await failRun(db, runId, e.userMessage || e.message); return { done: true }; }

  // 2. SAP export
  const { data, structuralProblems } = loadExport(cfg.dataFolder, await uploadedFiles(db));
  if (structuralProblems.length) {
    for (const p of structuralProblems) {
      await db.run('INSERT INTO cleaning_log (run_id, file, problem_type, reason, fix, source, details) VALUES (?, ?, ?, ?, ?, ?, ?)',
        runId, p.file, 'WRONG_COLUMNS', 'The run stopped because this file cannot be read safely.', 'cannot_fix', 'check', p.message);
    }
    await failRun(db, runId, 'The data could not be loaded: ' + structuralProblems.map(p => p.message).join(' '));
    return { done: true };
  }
  const rawCounts = Object.fromEntries(Object.entries(data).filter(([, v]) => v).map(([k, v]) => [k, v.length]));

  // 3. Cleaning: find problems, ask Gemini for fixes in one request (chunked at scale), apply.
  const cleanOpts = { runDate, inventoryMaxAgeDays: s.data?.inventory_max_age_days ?? 7 };
  const firstPass = processData(data, cleanOpts);
  const fixes = new Map();
  if (firstPass.problems.length && !aiDown) {
    await setProgress(db, runId, 'Gemini is checking the data problems');
    const chunk = s.ai?.cleaning_problems_per_request ?? 300;
    for (let i = 0; i < firstPass.problems.length && !aiDown; i += chunk) {
      const part = firstPass.problems.slice(i, i + chunk);
      try {
        const res = await ai.askJson({ llm, db, model, prompt: ai.cleaningPrompt(part), validate: ai.validateCleaning(part), deadline });
        if (res.value) {
          for (const f of res.value.fixes) {
            const idx = Number(String(f.id).replace(/^p/, '')) - 1;
            if (part[idx]) fixes.set(part[idx].key, { fix: String(f.fix), reason: String(f.reason || '').trim() || 'Proposed by Gemini.', source: 'gemini' });
          }
        }
      } catch (e) { onAiError(e); }
    }
  }
  const clean = fixes.size ? processData(data, cleanOpts, p => fixes.get(p.key)) : firstPass;
  const cleaningSummary = summarise(clean, rawCounts);

  // 4. Numbers
  const numbers = computeMetrics(clean, rules, runDate);
  const ctx = { festival: numbers.festival, upliftOn: numbers.upliftOn, uplift: numbers.uplift, nextWeeks: numbers.nextWeeks };

  // 5. Rule checker for every SKU
  const ruleResults = new Map(numbers.metrics.map(m => [m.sku_id, checkSku(m, rules, ctx)]));

  // 6. Gemini forecasts in batches
  const llmResults = new Map();
  let batchesTried = 0; let batchesOk = 0;
  const batchSize = Math.max(1, s.ai?.batch_size ?? 25);
  const usable = numbers.metrics.filter(m => m.weeks_of_history > 0);
  const batchCount = Math.ceil(usable.length / batchSize);
  for (let i = 0; i < usable.length; i += batchSize) {
    const batch = usable.slice(i, i + batchSize);
    batchesTried++;
    if (aiDown) continue;
    await setProgress(db, runId, `Gemini forecast, batch ${batchesTried} of ${batchCount}`);
    try {
      const res = await ai.askJson({
        llm, db, model,
        prompt: ai.forecastPrompt({ batch, rulesText, runDate, festival: numbers.festival, uplift: numbers.uplift, nextWeeks: numbers.nextWeeks }),
        validate: ai.validateForecast(batch),
        deadline,
      });
      if (res.value) {
        batchesOk++;
        for (const m of batch) llmResults.set(m.sku_id, res.value.skus.find(x => x.sku_id === m.sku_id));
      } else {
        aiNote = aiNote || `Gemini sent an unusable answer twice for some SKUs (${res.error}); the rule checker was used for them.`;
      }
    } catch (e) { onAiError(e); }
  }
  let aiStatus;
  if (batchesTried === 0) aiStatus = aiDown ? 'rules_only' : 'ok';
  else if (batchesOk === 0) aiStatus = 'rules_only';
  else aiStatus = batchesOk < batchesTried ? 'partial' : 'ok';
  if (aiStatus === 'rules_only' && !aiNote) aiNote = 'Gemini did not return a usable answer.';

  // 7. Exceptions
  const distBehaviour = unusualDistributors(clean.distributorSales, rules.exceptions?.distributor_swing_threshold ?? 0.5);
  // Run-wide data checks: when the whole stock file is old, or sales stopped arriving, Raghav
  // makes one decision for the run instead of one exception per SKU.
  const dataChecks = [];
  const runDay = parseDate(runDate);
  const staleSkus = new Set(clean.issues.filter(i => i.type === 'STALE_INVENTORY' && i.known).map(i => i.sku_id));
  const wholeStockStale = staleSkus.size > 0 && numbers.metrics.every(m => staleSkus.has(m.sku_id));
  if (wholeStockStale) {
    const oldest = [...clean.inventory.values()].map(v => v.asOf).filter(Boolean).sort()[0];
    const maxAge = s.data?.inventory_max_age_days ?? 7;
    dataChecks.push({ type: 'STALE_STOCK', text: oldest
      ? `The stock file is dated ${niceDate(oldest)}, ${daysBetween(parseDate(oldest), runDay)} days before this run (the limit is ${maxAge}). Weeks of cover may be wrong for every SKU.`
      : 'The stock dates in the inventory file cannot be read, so weeks of cover may be wrong for every SKU.' });
  }
  const salesMaxAge = s.data?.sales_max_age_days ?? 10;
  if (clean.anchorWeek && runDay) {
    const weekEnd = new Date(weekMonday(clean.anchorWeek).getTime() + 6 * 86400000);
    const gap = daysBetween(weekEnd, runDay);
    if (gap > salesMaxAge) dataChecks.push({ type: 'STALE_SALES', text: `The latest sales week is ${clean.anchorWeek}, which ended on ${niceDate(weekEnd)}, ${gap} days before this run (the limit is ${salesMaxAge}). Recent demand changes are not in these numbers.` });
  }

  const issuesBySku = new Map();
  const orphanIssues = [];
  for (const iss of clean.issues) {
    if (wholeStockStale && iss.type === 'STALE_INVENTORY') continue; // covered by the run-wide check
    if (iss.known) { if (!issuesBySku.has(iss.sku_id)) issuesBySku.set(iss.sku_id, []); issuesBySku.get(iss.sku_id).push(iss.text); } else orphanIssues.push(iss);
  }
  const activeStatuses = (rules.exceptions?.active_distributor_statuses || ['Active']).map(x => String(x).toUpperCase());
  const swingLimit = rules.exceptions?.sudden_swing_threshold ?? 0.4;
  const newLaunchWeeks = rules.exceptions?.new_launch_min_weeks ?? 12;

  const dataAsOf = [...clean.inventory.values()].map(v => v.asOf).filter(Boolean).sort()[0] || null;

  await setProgress(db, runId, 'Saving results');
  await db.tx(async (t) => {
    for (const e of clean.log) {
      await t.run(`INSERT INTO cleaning_log (run_id, file, row_ref, sku_id, week, problem_type, field, original_value, new_value, fix, reason, source, details)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      runId, e.file, e.row_ref, e.sku_id, e.week, e.problem_type, e.field,
      e.original_value === null ? null : String(e.original_value), e.new_value === null ? null : String(e.new_value),
      e.fix, e.reason, e.source, e.details);
    }

    for (const m of numbers.metrics) {
      await t.run(`INSERT INTO sku_metrics (run_id, sku_id, sku_json, avg_12w, avg_4w, latest_week, latest_week_units, swing_vs_4w, ratio_4w_12w,
              stock_on_hand, inventory_as_of, avg_weekly_sales, demand_for_cover, weeks_of_cover, weeks_of_cover_no_uplift, weeks_of_history, history_json)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      runId, m.sku_id, m.sku, m.avg_12w, m.avg_4w, m.latest_week, m.latest_week_units, m.swing_vs_4w, m.ratio_4w_12w,
      m.stock_on_hand, m.inventory_as_of, m.avg_weekly_sales, m.demand_for_cover, m.weeks_of_cover, m.weeks_of_cover_no_uplift, m.weeks_of_history, m.history);

      const r = ruleResults.get(m.sku_id);
      const g = llmResults.get(m.sku_id) || null;
      const types = [];
      const details = [];
      const add = (t, text) => { if (!types.includes(t)) types.push(t); details.push({ type: t, text }); };

      if (issuesBySku.has(m.sku_id)) for (const t of issuesBySku.get(m.sku_id)) add('DATA_ISSUE', `Data problem that could not be fixed automatically: ${t}`);
      if (m.weeks_of_history < newLaunchWeeks) add('NEW_LAUNCH', `Only ${m.weeks_of_history} week(s) of sales history (the rules need ${newLaunchWeeks}), so the averages are not reliable yet.`);
      if (r.conflicting) add('CONFLICTING_FLAGS', `The rules raise ${r.flags.join(' and ') || 'no'} flag(s) together, which point in different directions.`);
      if (m.swing_vs_4w !== null && Math.abs(m.swing_vs_4w) > swingLimit) add('SUDDEN_SWING', `The latest week (${m.latest_week_units}) is ${Math.round(m.swing_vs_4w * 100)}% away from the 4-week average (${m.avg_4w}); the limit is ${Math.round(swingLimit * 100)}%.`);
      const dist = clean.distributors.get(m.sku.Distributor_ID);
      if (!dist) add('UNUSUAL_DISTRIBUTOR', `Distributor ${m.sku.Distributor_ID || '(blank)'} is not in the distributor master.`);
      else if (!activeStatuses.includes(String(dist.Status).toUpperCase())) add('UNUSUAL_DISTRIBUTOR', `Distributor ${dist.Distributor_ID} (${dist.Distributor_Name}) has status "${dist.Status}", not active.`);
      if (distBehaviour.has(m.sku.Distributor_ID)) add('UNUSUAL_DISTRIBUTOR', distBehaviour.get(m.sku.Distributor_ID));

      if (g) {
        const gFlags = sortFlags(g.flags);
        const differs = [];
        if (!sameFlags(gFlags, r.flags)) differs.push(`flags (Gemini: ${gFlags.join(', ') || 'none'}; rules: ${r.flags.join(', ') || 'none'})`);
        // Gemini answering "exception" for an SKU the checks already send to Raghav agrees with the outcome.
        const agreedException = g.action === 'EXCEPTION' && types.length > 0;
        if (!agreedException && g.action !== r.action) differs.push(`action (Gemini: ${g.action}; rules: ${r.action})`);
        if (!agreedException && Math.round(g.quantity) !== r.quantity) differs.push(`quantity (Gemini: ${Math.round(g.quantity)}; rules: ${r.quantity})`);
        if (differs.length) add('LLM_RULE_MISMATCH', `Gemini and the rule checker disagree on ${differs.join(', ')}.`);
        if (g.exception?.is_exception && ai.EXC_TYPES.includes(g.exception.type) && !types.includes(g.exception.type)) {
          add(g.exception.type, `Gemini flagged this as ${g.exception.type.replace(/_/g, ' ').toLowerCase()}: ${g.reason}`);
        }
      }

      const isExc = types.length > 0;
      const gAlts = g && Array.isArray(g.alternatives)
        ? g.alternatives.filter(a => a && typeof a.quantity === 'number' && a.quantity >= 0).slice(0, 2).map(a => ({ action: String(a.action || 'REORDER'), quantity: Math.round(a.quantity), reason: String(a.reason || '') }))
        : null;
      const recId = await t.insert(`INSERT INTO recommendations (run_id, sku_id, rule_flags, rule_action, rule_qty, rule_reason, rule_alternatives, rule_forecast,
              llm_flags, llm_action, llm_qty, llm_reason, llm_alternatives, llm_forecast, llm_exception, source,
              flags, action, quantity, reason, alternatives, forecast, is_exception, status)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      runId, m.sku_id, r.flags, r.action, r.quantity, r.reason, r.alternatives, r.forecast,
      g ? sortFlags(g.flags) : null, g ? g.action : null, g ? Math.round(g.quantity) : null, g ? g.reason : null, gAlts, g ? g.forecast_next_4_weeks.map(Math.round) : null, g ? g.exception || null : null,
      g ? 'gemini' : 'rules',
      r.flags, r.action, r.quantity, g ? g.reason : r.reason, gAlts && gAlts.length ? gAlts : r.alternatives, g ? g.forecast_next_4_weeks.map(Math.round) : r.forecast,
      isExc ? 1 : 0, isExc ? 'exception_open' : 'pending');

      if (isExc) {
        types.sort((a, b) => EXCEPTION_PRIORITY.indexOf(a) - EXCEPTION_PRIORITY.indexOf(b));
        await t.run('INSERT INTO exceptions (run_id, sku_id, recommendation_id, primary_type, types, details, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
          runId, m.sku_id, recId, types[0], types, details, 'open');
      }
    }

    // Problems not linked to a known SKU (e.g. unknown SKU IDs) still go to Raghav.
    const orphanGroups = new Map();
    for (const iss of orphanIssues) {
      const k = iss.sku_id || '(no SKU)';
      if (!orphanGroups.has(k)) orphanGroups.set(k, []);
      orphanGroups.get(k).push({ type: 'DATA_ISSUE', text: `Data problem that could not be fixed automatically: ${iss.text}` });
    }
    for (const [k, details] of orphanGroups) {
      await t.run('INSERT INTO exceptions (run_id, sku_id, recommendation_id, primary_type, types, details, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
        runId, k, null, 'DATA_ISSUE', ['DATA_ISSUE'], details, 'open');
    }

    await t.run(`UPDATE runs SET status = 'ready', progress = NULL, lease_until = NULL, finished_at = ?, ai_status = ?, ai_note = ?, festival = ?, festival_multiplier = ?,
            data_as_of = ?, latest_week = ?, sku_count = ?, rules_snapshot = ?, cleaning_summary = ?, data_checks = ? WHERE id = ?`,
    nowIso(), aiStatus, aiNote || null, numbers.festival ? 1 : 0, numbers.uplift, dataAsOf, clean.anchorWeek,
    numbers.metrics.length, rulesText, { ...cleaningSummary, sent_to_raghav: cleaningSummary.sent_to_raghav - (wholeStockStale ? staleSkus.size : 0) }, dataChecks.length ? dataChecks : null, runId);
  });
  return { done: true };
}

// One step of a run, within a time budget. Takes a "lease" on the run first so two servers
// never work on the same run at once. Returns { done, leased }.
async function stepRun({ cfg, db, llm, runId, budgetMs = Infinity }) {
  const now = new Date();
  const leaseMs = Number.isFinite(budgetMs) ? budgetMs + 60000 : 24 * 3600 * 1000;
  const got = await db.run(`UPDATE runs SET lease_until = ? WHERE id = ? AND status = 'running' AND (lease_until IS NULL OR lease_until < ?)`,
    new Date(now.getTime() + leaseMs).toISOString(), runId, now.toISOString());
  if (!got.changes) return { done: false, leased: false };
  try {
    await executeRun({ cfg, db, llm, runId, deadline: now.getTime() + budgetMs });
    return { done: true, leased: true };
  } catch (e) {
    if (e instanceof ai.OutOfTimeError) {
      await db.run('UPDATE runs SET lease_until = NULL WHERE id = ?', runId);
      return { done: false, leased: true };
    }
    console.error(e);
    await failRun(db, runId, 'Something went wrong during the run: ' + (e.userMessage || e.message));
    return { done: true, leased: true };
  }
}

// Creates and runs a whole planning run in one go (on your own computer). Returns the run id.
async function runPlanning({ cfg, db, llm, runDate, trigger = 'manual' }) {
  const date = runDate || cfg.runDate || String(cfg.settings.data?.plan_as_of || '').trim() || todayStr();
  const runId = await createRun(db, { runDate: date, trigger });
  await stepRun({ cfg, db, llm, runId });
  return runId;
}

module.exports = { runPlanning, createRun, executeRun, stepRun, unusualDistributors };
