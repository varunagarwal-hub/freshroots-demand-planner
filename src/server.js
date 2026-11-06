// The web app: serves the pages and the data they need, and runs the schedule.
// The same app runs on your own computer (start.bat) and on Vercel (api/index.js).
const fs = require('fs');
const path = require('path');
const util = require('util');
const crypto = require('crypto');
const express = require('express');
const YAML = require('yaml');
const { loadConfig, loadRules, validateRules, readYaml, rulesText } = require('./config');
const { openDb, nowIso } = require('./db');
const { createRun, stepRun } = require('./pipeline');
const { makeClient } = require('./ai');
const { checkUpload, FILES, OPTIONAL_FILES } = require('./loader');
const review = require('./review');
const metrics = require('./metrics');
const hubspot = require('./hubspot');
const { todayStr, parseDate, parseCsv } = require('./util');

const j = s => (s === null || s === undefined ? null : JSON.parse(s));

// On Vercel one server call may last at most 5 minutes. No new Gemini request is started after
// this much time; the run then carries on in a fresh call.
const CLOUD_STEP_BUDGET_MS = 170 * 1000;

// Re-reads .env and settings.yaml so edits apply from the next run without a restart.
function freshConfig(cfg) {
  const envPath = path.join(cfg.root, '.env');
  let env = {};
  if (!cfg.fixed && !cfg.cloud && fs.existsSync(envPath)) {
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
    hubspot: cfg.fixed || cfg.cloud ? cfg.hubspot : hubspot.hubspotConfig({ ...process.env, ...env }),
  };
}

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
// Next scheduled run. utcOffsetMinutes: the time zone the schedule's time is written in
// (null = this computer's own time zone).
function nextScheduled(schedule, from = new Date(), utcOffsetMinutes = null) {
  if (!schedule || schedule.enabled === false) return null;
  const days = (schedule.days || []).map(d => DAYS.indexOf(String(d).slice(0, 3).toLowerCase())).filter(d => d >= 0);
  const [hh, mm] = String(schedule.time || '07:00').split(':').map(Number);
  if (!days.length) return null;
  for (let i = 0; i < 8; i++) {
    let d;
    if (utcOffsetMinutes === null) {
      d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, hh || 0, mm || 0, 0, 0);
      if (days.includes(d.getDay()) && d > from) return d;
    } else {
      const local = new Date(from.getTime() + utcOffsetMinutes * 60000); // wall clock in that zone, read with UTC getters
      const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + i, hh || 0, mm || 0));
      d = new Date(day.getTime() - utcOffsetMinutes * 60000);
      if (days.includes(day.getUTCDay()) && d > from) return d;
    }
  }
  return null;
}

function offsetMinutes(text) {
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(String(text || '').trim());
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : null;
}

// ---- Login (shared password) ----------------------------------------------
const COOKIE = 'fr_auth';
const SESSION_DAYS = 30;
const authKey = pw => crypto.createHash('sha256').update('freshroots-login:' + pw).digest();
function makeToken(pw) {
  const exp = Date.now() + SESSION_DAYS * 86400000;
  return `${exp}.${crypto.createHmac('sha256', authKey(pw)).update(String(exp)).digest('hex')}`;
}
function tokenOk(pw, token) {
  const [exp, sig] = String(token || '').split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const want = crypto.createHmac('sha256', authKey(pw)).update(exp).digest('hex');
  return sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want));
}
function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}
const sameSecret = (a, b) => {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
};

function createApp({ cfg, db, llmFactory = makeClient }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4mb' }));
  // no-cache: the browser always checks for a newer page after an update
  app.use(express.static(path.join(cfg.root, 'static'), { extensions: ['html'], setHeaders: res => res.setHeader('Cache-Control', 'no-cache') }));

  const state = { running: null, nextRun: null };
  app.locals.state = state;

  const wrap = fn => async (req, res) => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.json(out);
    } catch (e) {
      if (e instanceof review.UserError) res.status(e.status).json({ error: e.message });
      else { console.error(e); res.status(500).json({ error: 'Something went wrong on the server: ' + e.message }); }
    }
  };

  // ---- Login ----
  const attempts = new Map(); // ip -> { n, until }
  const passwordRequired = () => cfg.cloud || !!cfg.appPassword;
  app.get('/api/auth', (req, res) => res.json({
    required: passwordRequired(),
    configured: !!cfg.appPassword,
    signed_in: !passwordRequired() || (!!cfg.appPassword && tokenOk(cfg.appPassword, readCookie(req, COOKIE))),
    // Demo accounts only: the sign-in page offers the password to visitors.
    ...(cfg.demoShowPassword && cfg.appPassword ? { demo_password: cfg.appPassword } : {}),
  }));
  app.post('/api/login', (req, res) => {
    if (!cfg.appPassword) return res.status(503).json({ error: 'The app password has not been set up yet. Ask the person who set up the app to add APP_PASSWORD in Vercel.' });
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const a = attempts.get(ip) || { n: 0, until: 0 };
    if (a.until > Date.now()) return res.status(429).json({ error: 'Too many wrong attempts. Please wait 15 minutes and try again.' });
    if (!sameSecret(req.body?.password, cfg.appPassword)) {
      a.n++; if (a.n >= 10) { a.until = Date.now() + 15 * 60000; a.n = 0; }
      attempts.set(ip, a);
      return res.status(401).json({ error: 'That password is not right.' });
    }
    attempts.delete(ip);
    res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(makeToken(cfg.appPassword))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${cfg.cloud ? '; Secure' : ''}`);
    res.json({ ok: true });
  });
  app.post('/api/logout', (req, res) => {
    res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${cfg.cloud ? '; Secure' : ''}`);
    res.json({ ok: true });
  });

  // ---- Background steps on Vercel (Cron, and carrying a run on) ----
  const internalOk = req => !!cfg.cronSecret && (
    sameSecret(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''), cfg.cronSecret) ||
    sameSecret(req.headers['x-internal-secret'], cfg.cronSecret));
  const baseUrl = req => `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers['x-forwarded-host'] || req.headers.host}`;

  // Starts the next step of a run in a separate server call (each call has its own 5 minutes).
  async function kick(req, runId) {
    try {
      await fetch(`${baseUrl(req)}/api/internal/continue/${runId}`, { method: 'POST', headers: { 'x-internal-secret': cfg.cronSecret } });
    } catch (e) { console.error('Could not continue the run:', e.message); }
  }

  // Does one step now; if the run is not finished, asks for another step.
  async function stepAndChain(req, runId) {
    const c = freshConfig(cfg);
    const r = await stepRun({ cfg: c, db, llm: llmFactory(c), runId, budgetMs: CLOUD_STEP_BUDGET_MS });
    if (!r.done && r.leased) await kick(req, runId);
  }

  function inBackground(promise) {
    if (cfg.cloud) {
      const { waitUntil } = require('@vercel/functions');
      waitUntil(promise.catch(e => console.error(e)));
    } else promise.catch(e => console.error(e));
  }

  const runningRun = () => db.get("SELECT * FROM runs WHERE status = 'running' ORDER BY id DESC LIMIT 1");

  async function startRun(trigger, runDateOverride, req) {
    if (await runningRun()) throw new review.UserError('A run is already in progress. Please wait for it to finish.', 409);
    const c = freshConfig(cfg);
    const runDate = runDateOverride || c.runDate || String(c.settings.data?.plan_as_of || '').trim() || todayStr();
    if (!parseDate(runDate)) throw new review.UserError('RUN_DATE must look like 2026-10-22.');
    const runId = await createRun(db, { runDate, trigger });
    if (cfg.cloud) {
      inBackground(stepAndChain(req, runId));
      return { runId, promise: null };
    }
    const p = stepRun({ cfg: c, db, llm: llmFactory(c), runId }).then(() => runId);
    state.running = p;
    p.finally(() => { state.running = null; });
    return { runId, promise: p };
  }
  app.locals.startRun = startRun;

  app.post('/api/internal/continue/:id', (req, res) => {
    if (!internalOk(req)) return res.status(401).json({ error: 'Not allowed.' });
    inBackground(stepAndChain(req, Number(req.params.id)));
    res.status(202).json({ ok: true });
  });

  // Vercel Cron calls this on the scheduled days (see vercel.json).
  app.get('/api/cron/run', wrap(async (req, res) => {
    if (!internalOk(req)) { res.status(401).json({ error: 'Not allowed.' }); return; }
    const running = await runningRun();
    if (running) { inBackground(stepAndChain(req, running.id)); return { continued: running.id }; }
    const { runId } = await startRun('schedule', null, req);
    return { started: runId };
  }));

  // ---- Everything below needs the password (when one is required) ----
  app.use('/api', (req, res, next) => {
    if (!passwordRequired()) return next();
    if (!cfg.appPassword) return res.status(503).json({ error: 'The app password has not been set up yet (APP_PASSWORD).', login: true });
    if (tokenOk(cfg.appPassword, readCookie(req, COOKIE))) return next();
    res.status(401).json({ error: 'Please sign in.', login: true });
  });

  const runRow = r => r && ({ ...r, cleaning_summary: j(r.cleaning_summary), data_checks: j(r.data_checks), data_ack: j(r.data_ack), rules_snapshot: undefined, lease_until: undefined });
  const distributors = async (c) => {
    let active = ['Active'];
    try { active = (await loadRules(c, db)).rules.exceptions?.active_distributor_statuses || active; } catch { /* keep the default */ }
    return review.distributorList(db, c, active.map(x => String(x).toUpperCase()));
  };

  async function runCounts(runId) {
    const c = await db.get(`SELECT COUNT(*) AS skus,
        SUM(CASE WHEN status IN ('approved','edited','rejected','alternative') THEN 1 ELSE 0 END) AS decided,
        SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved_unchanged,
        SUM(CASE WHEN status IN ('edited','rejected','alternative') THEN 1 ELSE 0 END) AS overrides,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending
      FROM recommendations WHERE run_id = ?`, runId);
    const e = await db.get("SELECT COUNT(*) AS total, SUM(CASE WHEN status='open' THEN 1 ELSE 0 END) AS open_count FROM exceptions WHERE run_id = ?", runId);
    return { ...c, exceptions: e.total, open_exceptions: e.open_count || 0 };
  }

  // ---- State shown in the header ----
  app.get('/api/state', wrap(async (req) => {
    const c = freshConfig(cfg);
    const latest = await db.get("SELECT * FROM runs WHERE status IN ('ready','po_created') ORDER BY id DESC LIMIT 1");
    const lastAny = await db.get('SELECT * FROM runs ORDER BY id DESC LIMIT 1');
    const running = await runningRun();
    // On Vercel: if a run stalled (its server call ended without passing it on), carry it on.
    if (cfg.cloud && running && (!running.lease_until || running.lease_until < nowIso())) inBackground(kick(req, running.id));
    const perRun = await metrics.runMetrics(db);
    // On Vercel the schedule is a Vercel Cron job; its time is written in the schedule's utc_offset (India: +05:30).
    const next = cfg.cloud ? nextScheduled(c.settings.schedule, new Date(), offsetMinutes(c.settings.schedule?.utc_offset) ?? 330) : state.nextRun;
    return {
      latest_run: runRow(latest),
      last_attempt: runRow(lastAny),
      running: !!running,
      running_progress: running ? running.progress : null,
      ai_configured: !!c.geminiApiKey,
      model: c.geminiModel,
      run_date_setting: c.runDate || String(c.settings.data?.plan_as_of || '').trim() || null,
      today: todayStr(),
      inventory_max_age_days: c.settings.data?.inventory_max_age_days ?? 7,
      next_scheduled: next ? next.toISOString() : null,
      schedule: c.settings.schedule || null,
      po_group_by: c.settings.purchase_orders?.group_by || 'Distributor_ID',
      hubspot_connected: hubspot.isConfigured(c.hubspot),
      hubspot_deal_url: c.hubspot.portalId ? `https://${c.hubspot.uiDomain}/contacts/${c.hubspot.portalId}/record/0-3/` : null,
      cloud: cfg.cloud,
      login: passwordRequired(),
      warnings: metrics.killWarnings(perRun, c.settings.kill_criteria),
    };
  }));

  // ---- Runs ----
  app.post('/api/runs', wrap(async (req) => {
    const { runId, promise } = await startRun('manual', req.body?.run_date, req);
    if (req.body?.wait && promise) await promise;
    else if (promise) promise.catch(() => {});
    return { started: true, run_id: runId };
  }));

  app.get('/api/runs', wrap(async () => {
    const runs = await db.all('SELECT * FROM runs ORDER BY id DESC LIMIT 200');
    const out = [];
    for (const r of runs) out.push({ ...runRow(r), counts: await runCounts(r.id) });
    return out;
  }));

  app.get('/api/runs/:id', wrap(async (req) => {
    const r = await db.get('SELECT * FROM runs WHERE id = ?', req.params.id);
    if (!r) throw new review.UserError('Run not found.', 404);
    let rules = null;
    try { rules = r.rules_snapshot ? YAML.parse(r.rules_snapshot) : null; } catch { /* old or broken snapshot */ }
    const prev = await db.get("SELECT id, run_date FROM runs WHERE id < ? AND status IN ('ready','po_created') ORDER BY id DESC LIMIT 1", r.id);
    return { ...runRow(r), rules, counts: await runCounts(r.id), gate: await review.gateStatus(db, r.id), previous_run: prev || null };
  }));

  app.get('/api/runs/:id/recommendations', wrap(async (req) => {
    const rows = await db.all(`SELECT r.*, m.sku_json, m.avg_12w, m.avg_4w, m.latest_week, m.latest_week_units, m.swing_vs_4w, m.ratio_4w_12w, m.stock_on_hand,
        m.inventory_as_of, m.avg_weekly_sales, m.demand_for_cover, m.weeks_of_cover, m.weeks_of_cover_no_uplift, m.weeks_of_history, m.history_json
      FROM recommendations r JOIN sku_metrics m ON m.run_id = r.run_id AND m.sku_id = r.sku_id WHERE r.run_id = ? ORDER BY r.sku_id`, req.params.id);
    const decisions = await db.all('SELECT * FROM decisions WHERE run_id = ? ORDER BY id', req.params.id);
    const byRec = new Map();
    for (const d of decisions) if (d.recommendation_id) byRec.set(d.recommendation_id, d);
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

  app.get('/api/runs/:id/exceptions', wrap(async (req) => (await db.all('SELECT * FROM exceptions WHERE run_id = ? ORDER BY id', req.params.id))
    .map(e => ({ ...e, types: j(e.types), details: j(e.details) }))));

  app.get('/api/runs/:id/cleaning', wrap((req) => db.all('SELECT * FROM cleaning_log WHERE run_id = ? ORDER BY id', req.params.id)));

  // ---- Decisions ----
  app.post('/api/recommendations/:id/decision', wrap((req) => review.decideRecommendation(db, Number(req.params.id), req.body)));
  app.post('/api/runs/:id/approve-all', wrap(async (req) => ({ approved: await review.approveAll(db, Number(req.params.id)) })));
  app.post('/api/exceptions/:id/decision', wrap(async (req) => {
    const e = await review.decideException(db, Number(req.params.id), req.body, { distributors: await distributors(freshConfig(cfg)) });
    return { ...e, types: j(e.types), details: j(e.details) };
  }));

  // One decision for many: the rule checker's answer on every open exception that has one.
  app.post('/api/runs/:id/exceptions/accept-rules', wrap((req) => review.acceptRuleAnswers(db, Number(req.params.id), req.body?.note)));
  // One decision on the run-wide data warnings (old stock file, sales stopped arriving).
  app.post('/api/runs/:id/data-checks/accept', wrap((req) => review.acceptDataChecks(db, Number(req.params.id), req.body?.note)));
  app.get('/api/distributors', wrap(() => distributors(freshConfig(cfg))));

  // ---- Review time ----
  app.post('/api/runs/:id/review/start', wrap(async (req) => ({ session_id: await review.startReview(db, Number(req.params.id)) })));
  app.post('/api/review-sessions/:id/ping', wrap((req) => review.pingReview(db, Number(req.params.id))));

  // ---- Draft POs ----
  app.post('/api/runs/:id/draft-pos', wrap((req) => review.createDraftPOs(db, freshConfig(cfg), Number(req.params.id))));
  app.get('/api/runs/:id/draft-pos', wrap((req) => db.all('SELECT * FROM draft_pos WHERE run_id = ? ORDER BY po_number, sku_id', req.params.id)));
  app.get('/api/draft-pos', wrap(() => db.all(`SELECT run_id, po_number, MIN(party_id) AS party_id, MIN(party_name) AS party_name, MIN(po_date) AS po_date,
      MIN(file_name) AS file_name, MIN(created_at) AS created_at, COUNT(*) AS lines, SUM(quantity) AS units, MIN(hubspot_deal_id) AS hubspot_deal_id
      FROM draft_pos GROUP BY run_id, po_number ORDER BY run_id DESC, po_number`)));
  // Creates the run's draft POs in HubSpot as deals. Returns any matching problems instead of sending.
  app.post('/api/runs/:id/hubspot', wrap(async (req) => {
    const c = freshConfig(cfg);
    try {
      return await hubspot.sendRun(db, c.hubspot, Number(req.params.id), c.settings.hubspot || {});
    } catch (e) {
      if (e instanceof hubspot.HubSpotError) throw new review.UserError(e.message, e.status);
      throw e;
    }
  }));
  app.get('/api/runs/:id/draft-pos.csv', wrap(async (req, res) => {
    const out = await review.poCsv(db, Number(req.params.id));
    if (!out) { res.status(404).json({ error: 'No draft PO file for this run yet.' }); return; }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${out.fileName}"`);
    res.send(out.csv);
  }));

  // ---- SAP export files (upload) ----
  const ALL_FILES = [...Object.values(FILES), ...Object.values(OPTIONAL_FILES)];
  app.get('/api/data-files', wrap(async () => {
    const up = new Map((await db.all('SELECT name, rows_count, uploaded_at FROM data_files')).map(r => [r.name, r]));
    return ALL_FILES.map(spec => {
      const u = up.get(spec.file);
      const optional = Object.values(OPTIONAL_FILES).includes(spec);
      if (u) return { name: spec.file, source: 'uploaded', rows: u.rows_count, uploaded_at: u.uploaded_at, optional, columns: spec.columns };
      const p = path.join(cfg.dataFolder, spec.file);
      if (fs.existsSync(p)) return { name: spec.file, source: cfg.cloud ? 'sample' : 'folder', rows: parseCsv(fs.readFileSync(p, 'utf8')).rows.length, optional, columns: spec.columns };
      return { name: spec.file, source: 'missing', optional, columns: spec.columns };
    });
  }));
  app.post('/api/data-files', wrap(async (req) => {
    const files = Array.isArray(req.body?.files) ? req.body.files : [];
    if (!files.length) throw new review.UserError('No files were received.');
    const saved = [];
    for (const f of files) {
      const name = String(f.name || '').trim().toLowerCase();
      const problem = checkUpload(name, String(f.content || ''));
      if (problem) throw new review.UserError(problem);
      const rows = parseCsv(String(f.content)).rows.length;
      await db.run(`INSERT INTO data_files (name, content, rows_count, uploaded_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (name) DO UPDATE SET content = excluded.content, rows_count = excluded.rows_count, uploaded_at = excluded.uploaded_at`,
      name, String(f.content), rows, nowIso());
      saved.push({ name, rows });
    }
    return { saved };
  }));
  app.delete('/api/data-files/:name', wrap(async (req) => ({ removed: (await db.run('DELETE FROM data_files WHERE name = ?', req.params.name)).changes })));

  // ---- Metrics ----
  app.get('/api/metrics', wrap(() => metrics.metricsPayload(db, freshConfig(cfg).settings)));
  app.post('/api/business-results', wrap(async (req) => ({ saved: await metrics.saveBusinessResults(db, req.body || {}) })));
  app.get('/api/business-results/template.csv', (req, res) => {
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="business_results_template.csv"');
    res.send('Month,Stockout_Lost_Sales,Writeoffs\r\n2026-10,650000,350000\r\n');
  });

  // ---- Rules ----
  app.get('/api/rules', wrap(async () => {
    const { text, source } = await rulesText(cfg, db);
    let parsed = null; let problems = [];
    try { parsed = YAML.parse(text); problems = validateRules(parsed); } catch (e) { problems = ['The file is not valid YAML: ' + e.message]; }
    return { text, parsed, problems, source, path: path.basename(cfg.rulesPath) };
  }));
  app.put('/api/rules', wrap(async (req) => {
    const text = String(req.body?.text || '');
    let parsed;
    try { parsed = YAML.parse(text); } catch (e) { throw new review.UserError('The rules could not be saved because the text is not valid YAML: ' + e.message.split('\n')[0]); }
    const problems = validateRules(parsed);
    if (problems.length) throw new review.UserError('The rules could not be saved: ' + problems.join(' '));
    if (cfg.cloud) {
      // Files can't be changed on Vercel, so online edits are kept in the database.
      await db.run(`INSERT INTO config_files (name, content, updated_at) VALUES ('rules.yaml', ?, ?)
        ON CONFLICT (name) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at`, text, nowIso());
    } else {
      fs.copyFileSync(cfg.rulesPath, cfg.rulesPath + '.bak');
      fs.writeFileSync(cfg.rulesPath, text);
      await db.run("DELETE FROM config_files WHERE name = 'rules.yaml'");
    }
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

// Used by Vercel (api/index.js): one app per server instance.
let appPromise = null;
function getApp() {
  if (!appPromise) {
    appPromise = (async () => {
      const cfg = loadConfig();
      if (cfg.cloud && !process.env.DATABASE_URL) {
        throw new Error('the online database is not set up yet (DATABASE_URL is missing in the Vercel settings). Run scripts/setup-vercel-secrets.js, then deploy again.');
      }
      const db = await openDb(cfg.dbPath);
      return createApp({ cfg, db });
    })().catch(e => { appPromise = null; throw e; });
  }
  return appPromise;
}

async function main() {
  const cfg = loadConfig();
  const db = await openDb(cfg.dbPath);
  // A run that was in progress when the app was last closed can't finish any more.
  await db.run("UPDATE runs SET status = 'failed', error = 'The app was closed before this run finished. Click Run now to run again.', lease_until = NULL WHERE status = 'running'");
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

module.exports = { createApp, getApp, nextScheduled, freshConfig, makeToken, tokenOk };
