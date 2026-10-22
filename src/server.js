// The web app: serves the pages and the data they need, and runs the schedule.
const fs = require('fs');
const path = require('path');
const util = require('util');
const express = require('express');
const YAML = require('yaml');
const { loadConfig, validateRules, readYaml } = require('./config');
const { openDb } = require('./db');
const { runPlanning } = require('./pipeline');
const { makeClient } = require('./ai');
const review = require('./review');
const metrics = require('./metrics');
const { todayStr, parseDate } = require('./util');

const j = s => (s === null || s === undefined ? null : JSON.parse(s));

// Re-reads .env and settings.yaml so edits apply from the next run without a restart.
function freshConfig(cfg) {
  const envPath = path.join(cfg.root, '.env');
  let env = {};
  if (!cfg.fixed && fs.existsSync(envPath)) {
    try { env = util.parseEnv(fs.readFileSync(envPath, 'utf8')); } catch { env = {}; }
  }
  let settings = cfg.settings;
  try { settings = readYaml(cfg.settingsPath); } catch { /* keep last good settings */ }
  return {
    ...cfg,
    settings,
    geminiApiKey: cfg.fixed ? cfg.geminiApiKey : (env.GEMINI_API_KEY ?? cfg.geminiApiKey ?? '').trim(),
    geminiModel: cfg.fixed ? cfg.geminiModel : (env.GEMINI_MODEL || cfg.geminiModel).trim(),
    runDate: cfg.fixed ? cfg.runDate : (env.RUN_DATE ?? cfg.runDate ?? '').trim(),
  };
}

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
function nextScheduled(schedule, from = new Date()) {
  if (!schedule || schedule.enabled === false) return null;
  const days = (schedule.days || []).map(d => DAYS.indexOf(String(d).slice(0, 3).toLowerCase())).filter(d => d >= 0);
  const [hh, mm] = String(schedule.time || '07:00').split(':').map(Number);
  if (!days.length) return null;
  for (let i = 0; i < 8; i++) {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, hh || 0, mm || 0, 0, 0);
    if (days.includes(d.getDay()) && d > from) return d;
  }
  return null;
}

function createApp({ cfg, db, llmFactory = makeClient }) {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  // no-cache: the browser always checks for a newer page after an update
  app.use(express.static(path.join(cfg.root, 'static'), { extensions: ['html'], setHeaders: res => res.setHeader('Cache-Control', 'no-cache') }));

  const state = { running: null, nextRun: null };

  async function startRun(trigger, runDateOverride) {
    if (state.running) throw new review.UserError('A run is already in progress. Please wait for it to finish.', 409);
    const c = freshConfig(cfg);
    const runDate = runDateOverride || c.runDate || todayStr();
    if (!parseDate(runDate)) throw new review.UserError('RUN_DATE must look like 2026-10-22.');
    const llm = llmFactory(c);
    const p = runPlanning({ cfg: c, db, llm, runDate, trigger });
    state.running = p;
    p.finally(() => { state.running = null; });
    return p;
  }
  app.locals.startRun = startRun;
  app.locals.state = state;

  const wrap = fn => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (e) {
      if (e instanceof review.UserError) res.status(e.status).json({ error: e.message });
      else { console.error(e); res.status(500).json({ error: 'Something went wrong on the server: ' + e.message }); }
    }
  };

  const runRow = r => r && ({
    ...r,
    cleaning_summary: j(r.cleaning_summary),
    rules_snapshot: undefined,
  });

  function runCounts(runId) {
    const c = db.get(`SELECT COUNT(*) skus,
        SUM(CASE WHEN status IN ('approved','edited','rejected','alternative') THEN 1 ELSE 0 END) decided,
        SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) approved_unchanged,
        SUM(CASE WHEN status IN ('edited','rejected','alternative') THEN 1 ELSE 0 END) overrides,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) pending
      FROM recommendations WHERE run_id = ?`, runId);
    const e = db.get("SELECT COUNT(*) total, SUM(CASE WHEN status='open' THEN 1 ELSE 0 END) open FROM exceptions WHERE run_id = ?", runId);
    return { ...c, exceptions: e.total, open_exceptions: e.open || 0 };
  }

  // ---- State shown in the header ----
  app.get('/api/state', wrap(() => {
    const c = freshConfig(cfg);
    const latest = db.get("SELECT * FROM runs WHERE status IN ('ready','po_created') ORDER BY id DESC LIMIT 1");
    const lastAny = db.get('SELECT * FROM runs ORDER BY id DESC LIMIT 1');
    const perRun = metrics.runMetrics(db);
    return {
      latest_run: runRow(latest),
      last_attempt: runRow(lastAny),
      running: !!state.running,
      ai_configured: !!c.geminiApiKey,
      model: c.geminiModel,
      run_date_setting: c.runDate || null,
      today: todayStr(),
      inventory_max_age_days: c.settings.data?.inventory_max_age_days ?? 7,
      next_scheduled: state.nextRun ? state.nextRun.toISOString() : null,
      schedule: c.settings.schedule || null,
      po_group_by: c.settings.purchase_orders?.group_by || 'Distributor_ID',
      warnings: metrics.killWarnings(perRun, c.settings.kill_criteria),
    };
  }));

  // ---- Runs ----
  app.post('/api/runs', wrap(async (req) => {
    const p = startRun('manual', req.body?.run_date);
    if (req.body?.wait) return { run_id: await p };
    p.catch(() => {});
    return { started: true };
  }));

  app.get('/api/runs', wrap(() => db.all('SELECT * FROM runs ORDER BY id DESC LIMIT 200').map(r => ({ ...runRow(r), counts: runCounts(r.id) }))));

  app.get('/api/runs/:id', wrap((req) => {
    const r = db.get('SELECT * FROM runs WHERE id = ?', req.params.id);
    if (!r) throw new review.UserError('Run not found.', 404);
    let rules = null;
    try { rules = r.rules_snapshot ? YAML.parse(r.rules_snapshot) : null; } catch { /* old or broken snapshot */ }
    return { ...runRow(r), rules, counts: runCounts(r.id), gate: review.gateStatus(db, r.id) };
  }));

  app.get('/api/runs/:id/recommendations', wrap((req) => {
    const rows = db.all(`SELECT r.*, m.sku_json, m.avg_12w, m.avg_4w, m.latest_week, m.latest_week_units, m.swing_vs_4w, m.ratio_4w_12w, m.stock_on_hand,
        m.inventory_as_of, m.avg_weekly_sales, m.demand_for_cover, m.weeks_of_cover, m.weeks_of_cover_no_uplift, m.weeks_of_history, m.history_json
      FROM recommendations r JOIN sku_metrics m ON m.run_id = r.run_id AND m.sku_id = r.sku_id WHERE r.run_id = ? ORDER BY r.sku_id`, req.params.id);
    const lastDecision = db.all('SELECT * FROM decisions WHERE run_id = ? ORDER BY id', req.params.id);
    const byRec = new Map();
    for (const d of lastDecision) if (d.recommendation_id) byRec.set(d.recommendation_id, d);
    return rows.map(r => ({
      ...r,
      sku: j(r.sku_json), sku_json: undefined,
      history: j(r.history_json), history_json: undefined,
      rule_flags: j(r.rule_flags), rule_alternatives: j(r.rule_alternatives), rule_forecast: j(r.rule_forecast),
      llm_flags: j(r.llm_flags), llm_alternatives: j(r.llm_alternatives), llm_forecast: j(r.llm_forecast), llm_exception: j(r.llm_exception),
      flags: j(r.flags), alternatives: j(r.alternatives), forecast: j(r.forecast),
      last_decision: byRec.get(r.id) || null,
    }));
  }));

  app.get('/api/runs/:id/exceptions', wrap((req) => db.all('SELECT * FROM exceptions WHERE run_id = ? ORDER BY id', req.params.id)
    .map(e => ({ ...e, types: j(e.types), details: j(e.details) }))));

  app.get('/api/runs/:id/cleaning', wrap((req) => db.all('SELECT * FROM cleaning_log WHERE run_id = ? ORDER BY id', req.params.id)));

  // ---- Decisions ----
  app.post('/api/recommendations/:id/decision', wrap((req) => review.decideRecommendation(db, Number(req.params.id), req.body)));
  app.post('/api/runs/:id/approve-all', wrap((req) => ({ approved: review.approveAll(db, Number(req.params.id)) })));
  app.post('/api/exceptions/:id/decision', wrap((req) => {
    const e = review.decideException(db, Number(req.params.id), req.body);
    return { ...e, types: j(e.types), details: j(e.details) };
  }));

  // ---- Review time ----
  app.post('/api/runs/:id/review/start', wrap((req) => ({ session_id: review.startReview(db, Number(req.params.id)) })));
  app.post('/api/review-sessions/:id/ping', wrap((req) => review.pingReview(db, Number(req.params.id))));

  // ---- Draft POs ----
  app.post('/api/runs/:id/draft-pos', wrap((req) => review.createDraftPOs(db, freshConfig(cfg), Number(req.params.id))));
  app.get('/api/runs/:id/draft-pos', wrap((req) => db.all('SELECT * FROM draft_pos WHERE run_id = ? ORDER BY po_number, sku_id', req.params.id)));
  app.get('/api/draft-pos', wrap(() => db.all(`SELECT run_id, po_number, party_id, party_name, po_date, file_name, created_at, COUNT(*) lines, SUM(quantity) units
      FROM draft_pos GROUP BY run_id, po_number ORDER BY run_id DESC, po_number`)));
  app.get('/api/runs/:id/draft-pos.csv', (req, res) => {
    const row = db.get('SELECT file_name FROM draft_pos WHERE run_id = ? LIMIT 1', req.params.id);
    const file = row && path.join(cfg.exportFolder, row.file_name);
    if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'No draft PO file for this run yet.' });
    res.download(file, row.file_name);
  });

  // ---- Metrics ----
  app.get('/api/metrics', wrap(() => metrics.metricsPayload(db, freshConfig(cfg).settings)));
  app.post('/api/business-results', wrap((req) => ({ saved: metrics.saveBusinessResults(db, req.body || {}) })));
  app.get('/api/business-results/template.csv', (req, res) => {
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="business_results_template.csv"');
    res.send('Month,Stockout_Lost_Sales,Writeoffs\r\n2026-10,650000,350000\r\n');
  });

  // ---- Rules ----
  app.get('/api/rules', wrap(() => {
    const text = fs.readFileSync(cfg.rulesPath, 'utf8');
    const toConfirm = text.split(/\r?\n/).map((l, i) => ({ line: i + 1, text: l })).filter(l => /TO CONFIRM/.test(l.text));
    let parsed = null; let problems = [];
    try { parsed = YAML.parse(text); problems = validateRules(parsed); } catch (e) { problems = ['The file is not valid YAML: ' + e.message]; }
    return { text, parsed, problems, to_confirm: toConfirm, path: path.basename(cfg.rulesPath) };
  }));
  app.put('/api/rules', wrap((req) => {
    const text = String(req.body?.text || '');
    let parsed;
    try { parsed = YAML.parse(text); } catch (e) { throw new review.UserError('The rules could not be saved because the text is not valid YAML: ' + e.message.split('\n')[0]); }
    const problems = validateRules(parsed);
    if (problems.length) throw new review.UserError('The rules could not be saved: ' + problems.join(' '));
    fs.copyFileSync(cfg.rulesPath, cfg.rulesPath + '.bak');
    fs.writeFileSync(cfg.rulesPath, text);
    return { saved: true };
  }));

  return app;
}

function startScheduler(app, cfg) {
  const state = app.locals.state;
  const plan = () => { state.nextRun = nextScheduled(freshConfig(cfg).settings.schedule); };
  plan();
  setInterval(() => {
    if (state.nextRun && new Date() >= state.nextRun) {
      plan();
      if (!state.running) app.locals.startRun('schedule').catch(e => console.error('Scheduled run failed:', e.message));
    }
  }, 30000).unref();
}

function openBrowser(url) {
  const { exec } = require('child_process');
  const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

function main() {
  const cfg = loadConfig();
  const db = openDb(cfg.dbPath);
  const app = createApp({ cfg, db });
  const url = `http://localhost:${cfg.port}`;
  const server = app.listen(cfg.port, '127.0.0.1', () => {
    console.log('');
    console.log('  Freshroots Demand Planner is running.');
    console.log(`  Open ${url} in your browser (it should open by itself).`);
    console.log('  Keep this window open while you use the app. Close it to stop the app.');
    console.log('');
    startScheduler(app, cfg);
    if (!process.env.NO_BROWSER) openBrowser(url);
  });
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.log(`The app already seems to be running. Opening ${url} ...`);
      if (!process.env.NO_BROWSER) openBrowser(url);
      setTimeout(() => process.exit(0), 1500);
    } else throw e;
  });
}

if (require.main === module) main();

module.exports = { createApp, nextScheduled, freshConfig };
