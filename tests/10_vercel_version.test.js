// The Vercel (online) version: runs that carry on across server calls, the shared password,
// SAP file upload, rules saved online, and the scheduled (cron) entry point.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const { createRun, stepRun } = require('../src/pipeline');

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function ruleAnswers() {
  const base = await h.setup();
  return h.recsBySku(base.db, await h.run(base));
}

// A fake Gemini that takes a little time per request.
function slowGemini(answers, ms) {
  const inner = h.fakeGemini(answers);
  return { get calls() { return inner.calls; }, async generateJson(p) { await sleep(ms); return inner.generateJson(p); } };
}

function cloudSetup(ctx) {
  ctx.cfg.cloud = true;
  ctx.cfg.appPassword = 'correct horse';
  ctx.cfg.cronSecret = 'cron-secret-for-tests';
  return ctx;
}

test('a run that runs out of time carries on in the next step, without asking Gemini again', async () => {
  const answers = await ruleAnswers();
  const ctx = await h.setup({ settingsEdit: s => s.replace('batch_size: 25', 'batch_size: 4') }); // 4 Gemini requests
  const llm = slowGemini(answers, 60);
  const runId = await createRun(ctx.db, { runDate: h.RUN_DATE, trigger: 'test' });

  // Step 1: only enough time for about 2 requests.
  let r = await stepRun({ cfg: ctx.cfg, db: ctx.db, llm, runId, budgetMs: 100 });
  assert.deepEqual(r, { done: false, leased: true });
  let run = await ctx.db.get('SELECT * FROM runs WHERE id = ?', runId);
  assert.equal(run.status, 'running');
  assert.equal(run.lease_until, null, 'lease released for the next step');
  assert.match(run.progress, /Gemini forecast, batch \d of 4/);
  const afterFirst = llm.calls;
  assert.ok(afterFirst >= 1 && afterFirst < 4, `made ${afterFirst} requests in step 1`);
  assert.equal((await ctx.db.get('SELECT COUNT(*) AS n FROM recommendations WHERE run_id = ?', runId)).n, 0, 'nothing saved yet');

  // Step 2: enough time to finish.
  r = await stepRun({ cfg: ctx.cfg, db: ctx.db, llm, runId, budgetMs: 60000 });
  assert.deepEqual(r, { done: true, leased: true });
  run = await ctx.db.get('SELECT * FROM runs WHERE id = ?', runId);
  assert.equal(run.status, 'ready');
  assert.equal(run.ai_status, 'ok');
  assert.equal(llm.calls, 4, 'each batch was sent to Gemini exactly once across both steps');
  const recs = await h.recsBySku(ctx.db, runId);
  assert.deepEqual(recs.SKU001.flags, ['STOCKOUT_RISK', 'HIGH_DEMAND']);
  assert.equal(recs.SKU001.source, 'gemini');
});

test('two servers never work on the same run at once', async () => {
  const answers = await ruleAnswers();
  const ctx = await h.setup();
  const runId = await createRun(ctx.db, { runDate: h.RUN_DATE, trigger: 'test' });
  const first = stepRun({ cfg: ctx.cfg, db: ctx.db, llm: slowGemini(answers, 300), runId, budgetMs: 60000 });
  await sleep(50);
  const second = await stepRun({ cfg: ctx.cfg, db: ctx.db, llm: slowGemini(answers, 0), runId, budgetMs: 60000 });
  assert.deepEqual(second, { done: false, leased: false });
  assert.deepEqual(await first, { done: true, leased: true });
});

test('online, every page needs the shared password', async () => {
  const ctx = cloudSetup(await h.setup());
  const srv = await h.startServer(ctx);
  try {
    let res = await srv.call('GET', '/api/state');
    assert.equal(res.status, 401);
    assert.equal(res.data.login, true);
    res = await srv.call('GET', '/api/auth');
    assert.deepEqual(res.data, { required: true, configured: true, signed_in: false });

    res = await srv.call('POST', '/api/login', { password: 'wrong' });
    assert.equal(res.status, 401);

    const login = await fetch(srv.base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'correct horse' }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie');
    assert.match(cookie, /fr_auth=.+; Path=\/; HttpOnly; SameSite=Lax; .*Secure/);
    const state = await fetch(srv.base + '/api/state', { headers: { cookie: cookie.split(';')[0] } });
    assert.equal(state.status, 200);
    assert.equal((await state.json()).cloud, true);

    // A forged cookie does not work.
    const forged = await fetch(srv.base + '/api/state', { headers: { cookie: 'fr_auth=99999999999999.abc' } });
    assert.equal(forged.status, 401);
  } finally { await srv.close(); }
});

test('demo accounts can show the password on the sign-in page; otherwise it is never sent', async () => {
  const ctx = cloudSetup(await h.setup());
  const srv = await h.startServer(ctx);
  try {
    assert.equal((await srv.call('GET', '/api/auth')).data.demo_password, undefined);
    const html = await (await fetch(srv.base + '/login.html')).text();
    assert.ok(!html.includes('correct horse'), 'the password is never written into the page itself');
    assert.match(html, /id="demo" hidden/);
  } finally { await srv.close(); }

  ctx.cfg.demoShowPassword = true;
  const demo = await h.startServer(ctx);
  try {
    const auth = (await demo.call('GET', '/api/auth')).data;
    assert.equal(auth.demo_password, 'correct horse');
    assert.equal((await demo.call('POST', '/api/login', { password: auth.demo_password })).status, 200);
  } finally { await demo.close(); }
});

test('online, without APP_PASSWORD set, nothing is open', async () => {
  const ctx = cloudSetup(await h.setup());
  ctx.cfg.appPassword = '';
  const srv = await h.startServer(ctx);
  try {
    assert.equal((await srv.call('GET', '/api/state')).status, 503);
    assert.equal((await srv.call('POST', '/api/login', { password: '' })).status, 503);
  } finally { await srv.close(); }
});

test('the scheduled (cron) call needs the secret, then starts a run', async () => {
  const ctx = cloudSetup(await h.setup());
  const srv = await h.startServer(ctx);
  try {
    assert.equal((await fetch(srv.base + '/api/cron/run')).status, 401);
    assert.equal((await fetch(srv.base + '/api/cron/run', { headers: { authorization: 'Bearer nope' } })).status, 401);
    const res = await fetch(srv.base + '/api/cron/run', { headers: { authorization: 'Bearer cron-secret-for-tests' } });
    assert.equal(res.status, 200);
    const { started } = await res.json();
    let run;
    for (let i = 0; i < 100; i++) { run = await ctx.db.get('SELECT * FROM runs WHERE id = ?', started); if (run.status !== 'running') break; await sleep(100); }
    assert.equal(run.status, 'ready');
    assert.equal(run.trigger, 'schedule');
  } finally { await srv.close(); }
});

test('uploaded SAP files are used instead of the built-in ones, and bad files are refused', async () => {
  const ctx = await h.setup();
  const srv = await h.startServer(ctx);
  try {
    let res = await srv.call('POST', '/api/data-files', { files: [{ name: 'weekly_sales.csv', content: 'SKU_ID,Week,Units\r\nSKU001,2026-W27,1\r\n' }] });
    assert.equal(res.status, 400);
    assert.match(res.data.error, /missing the column\(s\): Units_Sold/);
    res = await srv.call('POST', '/api/data-files', { files: [{ name: 'random.csv', content: 'a,b\r\n1,2\r\n' }] });
    assert.equal(res.status, 400);

    const dirtySales = fs.readFileSync(path.join(h.DIRTY, 'weekly_sales.csv'), 'utf8');
    res = await srv.call('POST', '/api/data-files', { files: [{ name: 'weekly_sales.csv', content: dirtySales }] });
    assert.equal(res.status, 200);
    const list = (await srv.call('GET', '/api/data-files')).data;
    assert.equal(list.find(f => f.name === 'weekly_sales.csv').source, 'uploaded');
    assert.equal(list.find(f => f.name === 'sku_master.csv').source, 'folder');

    const runId = (await srv.call('POST', '/api/runs', { wait: true })).data.run_id;
    const types = (await ctx.db.all('SELECT DISTINCT problem_type FROM cleaning_log WHERE run_id = ?', runId)).map(r => r.problem_type);
    assert.ok(types.includes('NEGATIVE_SALES') && types.includes('UNKNOWN_SKU'), 'the uploaded (dirty) file was used');

    assert.equal((await srv.call('DELETE', '/api/data-files/weekly_sales.csv')).data.removed, 1);
    assert.equal((await srv.call('GET', '/api/data-files')).data.find(f => f.name === 'weekly_sales.csv').source, 'folder');
  } finally { await srv.close(); }
});

test('online, rule edits are saved in the database (the file is left alone) and used by the next run', async () => {
  const ctx = await h.setup();
  const { createApp } = require('../src/server');
  const app = createApp({ cfg: { ...ctx.cfg, cloud: true, appPassword: 'pw' }, db: ctx.db });
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const login = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const call = (method, url, body) => fetch(base + url, { method, headers: { cookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async r => ({ status: r.status, data: await r.json() }));
    const before = fs.readFileSync(ctx.cfg.rulesPath, 'utf8');
    const res = await call('PUT', '/api/rules', { text: before.replace(/stockout_risk:\n  enabled: true\n  min_weeks_of_cover: 6/, 'stockout_risk:\n  enabled: true\n  min_weeks_of_cover: 4') });
    assert.equal(res.status, 200);
    assert.equal(fs.readFileSync(ctx.cfg.rulesPath, 'utf8'), before, 'file unchanged');
    assert.equal((await call('GET', '/api/rules')).data.source, 'database');
    const runId = await h.run(ctx);
    assert.deepEqual((await h.recsBySku(ctx.db, runId)).SKU003.rule_flags, [], 'the online rules were used');
  } finally { await new Promise(r => server.close(r)); }
});

test('draft PO file downloads from the database', async () => {
  const ctx = await h.setup();
  const runId = await h.run(ctx);
  const review = require('../src/review');
  for (const r of await ctx.db.all('SELECT id FROM recommendations WHERE run_id = ?', runId)) await review.decideRecommendation(ctx.db, r.id, { decision: 'approve' });
  await review.createDraftPOs(ctx.db, { ...ctx.cfg, cloud: true }, runId);
  assert.equal(fs.existsSync(ctx.cfg.exportFolder), false, 'online, no file is written to disk');
  const srv = await h.startServer(ctx);
  try {
    const res = await fetch(`${srv.base}/api/runs/${runId}/draft-pos.csv`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /draft_po_run\d+_2026-10-22\.csv/);
    const text = await res.text();
    assert.match(text, /^Purchase Order Number,Purchase Order Date,Vendor Name/);
    assert.equal(text.trim().split('\r\n').length, 6, 'header + 5 lines');
  } finally { await srv.close(); }
});
