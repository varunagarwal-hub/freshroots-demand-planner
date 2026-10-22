// Shared test setup: temporary config, database, fake Gemini clients, HTTP server.
// By default every test gets a fresh in-memory SQLite database. With TEST_DATABASE_URL set,
// every test gets a fresh schema in that Postgres database instead (dropped afterwards).
const fs = require('fs');
const crypto = require('crypto');
const { after } = require('node:test');
const os = require('os');
const path = require('path');
const { loadConfig } = require('../src/config');
const { openDb } = require('../src/db');
const { runPlanning } = require('../src/pipeline');
const { createApp } = require('../src/server');
const { AiUnavailableError } = require('../src/ai');

const ROOT = path.resolve(__dirname, '..');
const SEED = path.join(ROOT, 'data', 'sap_export');
const DIRTY = path.join(ROOT, 'data', 'test_dirty');
const RUN_DATE = '2026-10-22';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'freshroots-test-'));
}

// A config pointing at temporary copies of rules.yaml/settings.yaml, an in-memory DB
// and a temporary export folder. `rulesEdit` can change the rules text.
const opened = [];
after(async () => {
  for (const { db, schema } of opened) {
    if (schema) await db.pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
    await db.close();
  }
});

async function setup({ dataFolder = SEED, rulesEdit = null, settingsEdit = null } = {}) {
  const dir = tempDir();
  let rules = fs.readFileSync(path.join(ROOT, 'rules.yaml'), 'utf8');
  if (rulesEdit) rules = rulesEdit(rules);
  fs.writeFileSync(path.join(dir, 'rules.yaml'), rules);
  let settings = fs.readFileSync(path.join(ROOT, 'settings.yaml'), 'utf8');
  settings = settings.replace(/seconds_between_calls: \d+/, 'seconds_between_calls: 0');
  if (settingsEdit) settings = settingsEdit(settings);
  fs.writeFileSync(path.join(dir, 'settings.yaml'), settings);
  const cfg = loadConfig({
    skipEnv: true,
    geminiApiKey: '',
    runDate: RUN_DATE,
    dataFolder,
    rulesPath: path.join(dir, 'rules.yaml'),
    settingsPath: path.join(dir, 'settings.yaml'),
    exportFolder: path.join(dir, 'exports'),
    dbPath: ':memory:',
  });
  cfg.fixed = true; // never read the real .env in tests
  const pgUrl = process.env.TEST_DATABASE_URL;
  const schema = pgUrl ? 'test_' + crypto.randomBytes(6).toString('hex') : null;
  const db = await openDb(':memory:', { url: pgUrl || '', schema });
  opened.push({ db, schema });
  return { cfg, db, dir };
}

async function run(ctx, llm = null, runDate = RUN_DATE) {
  const id = await runPlanning({ cfg: ctx.cfg, db: ctx.db, llm, runDate, trigger: 'test' });
  return id;
}

const parse = (s) => (s === null || s === undefined ? null : JSON.parse(s));
async function recsBySku(db, runId) {
  return Object.fromEntries((await db.all('SELECT * FROM recommendations WHERE run_id = ?', runId)).map(r => [r.sku_id, {
    ...r, flags: parse(r.flags), rule_flags: parse(r.rule_flags), llm_flags: parse(r.llm_flags),
  }]));
}
async function exceptions(db, runId) {
  return (await db.all('SELECT * FROM exceptions WHERE run_id = ?', runId)).map(e => ({ ...e, types: parse(e.types), details: parse(e.details) }));
}

// Fake Gemini that answers exactly like the rule checker (taken from a rules-only run),
// with optional per-SKU overrides to simulate mistakes.
function fakeGemini(ruleAnswers, { overrides = {}, cleaning = null, script = null } = {}) {
  const client = {
    calls: 0,
    prompts: [],
    async generateJson(prompt) {
      client.calls++;
      client.prompts.push(prompt);
      if (script) {
        const next = script.shift();
        if (next instanceof Error) throw next;
        if (typeof next === 'string') return next;
      }
      if (prompt.includes('"fixes"')) {
        const list = JSON.parse(prompt.split('Problems:\n')[1].split('\n\nReply with')[0]);
        return JSON.stringify({ fixes: list.map(p => ({ id: p.id, fix: (cleaning && cleaning(p)) || p.allowed_fixes[0], reason: 'Fake Gemini reason.' })) });
      }
      const ids = [...new Set([...prompt.split('SKUs:\n')[1].matchAll(/"sku_id":"([^"]+)"/g)].map(m => m[1]))].filter(id => ruleAnswers[id]);
      return JSON.stringify({
        skus: ids.map(id => {
          const r = ruleAnswers[id];
          const base = {
            sku_id: id,
            forecast_next_4_weeks: [100, 100, 100, 100],
            flags: r.rule_flags,
            action: r.rule_action === 'EXCEPTION' ? 'EXCEPTION' : r.rule_action,
            quantity: r.rule_qty,
            alternatives: [{ action: 'REORDER', quantity: 50, reason: 'Small top-up.' }],
            reason: 'Rule check applied (fake Gemini).',
            exception: { is_exception: false, type: null },
          };
          return { ...base, ...(overrides[id] || {}) };
        }),
      });
    },
  };
  return client;
}

function failingGemini(message = 'Gemini free-tier limit reached. Try again later.') {
  return { calls: 0, async generateJson() { this.calls++; throw new AiUnavailableError(message); } };
}

// Start the real web app on a random port.
async function startServer(ctx, llmFactory = () => null) {
  const app = createApp({ cfg: ctx.cfg, db: ctx.db, llmFactory });
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, data };
  };
  return { base, server, call, close: () => new Promise(r => server.close(r)) };
}

module.exports = { ROOT, SEED, DIRTY, RUN_DATE, setup, run, recsBySku, exceptions, fakeGemini, failingGemini, startServer, parse };
