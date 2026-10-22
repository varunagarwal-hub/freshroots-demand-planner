// Acceptance test 6: with no Gemini key, or Gemini failing, a run still completes with the
// rule checker and is marked "AI unavailable – rules only".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const { GeminiClient, AiUnavailableError } = require('../src/ai');

test('no API key: run completes using the rule checker', async () => {
  const ctx = (await h.setup());
  const srv = await h.startServer(ctx, () => null);
  try {
    const runId = (await srv.call('POST', '/api/runs', { wait: true })).data.run_id;
    const state = (await srv.call('GET', '/api/state')).data;
    assert.equal(state.latest_run.id, runId);
    assert.equal(state.latest_run.status, 'ready');
    assert.equal(state.latest_run.ai_status, 'rules_only');
    assert.match(state.latest_run.ai_note, /No Gemini API key/);
    const recs = (await h.recsBySku(ctx.db, runId));
    assert.equal(recs.SKU001.source, 'rules');
    assert.match(recs.SKU001.reason, /Rule 1/);
  } finally { await srv.close(); }
});

test('Gemini failing (e.g. over the free-tier limit): run completes with rules only', async () => {
  const ctx = (await h.setup({ dataFolder: h.DIRTY }));
  const llm = h.failingGemini();
  const runId = await h.run(ctx, llm);
  const run = (await ctx.db.get('SELECT * FROM runs WHERE id = ?', runId));
  assert.equal(run.status, 'ready');
  assert.equal(run.ai_status, 'rules_only');
  assert.match(run.ai_note, /limit/);
  assert.equal(llm.calls, 1, 'stops calling Gemini once it is unavailable');
  assert.ok((await ctx.db.get('SELECT COUNT(*) n FROM cleaning_log WHERE run_id = ? AND source = ?', runId, 'default')).n > 0, 'cleaning used the default fixes');
});

test('the review page shows the "AI unavailable – rules only" badge', () => {
  const js = fs.readFileSync(path.join(h.ROOT, 'static', 'app.js'), 'utf8');
  assert.match(js, /ai_status === 'rules_only'[\s\S]{0,200}AI unavailable – rules only/);
});

test('rate limits: the client waits and retries, then gives up as "unavailable"', async () => {
  const c = new GeminiClient({ apiKey: 'test', model: 'm', secondsBetweenCalls: 0, rateLimitRetries: 2 });
  let calls = 0;
  c.ai = { models: { generateContent: async () => { calls++; const e = new Error('RESOURCE_EXHAUSTED retryDelay":"0s"'); e.status = 429; throw e; } } };
  await assert.rejects(() => c.generateJson('hi'), AiUnavailableError);
  assert.equal(calls, 3, 'first try + 2 retries');

  let n = 0;
  c.ai = { models: { generateContent: async () => { n++; if (n === 1) { const e = new Error('retryDelay":"0s"'); e.status = 429; throw e; } return { text: '{"ok":true}' }; } } };
  assert.equal(await c.generateJson('hi'), '{"ok":true}');

  c.ai = { models: { generateContent: async () => { const e = new Error('API key not valid'); e.status = 400; throw e; } } };
  await assert.rejects(() => c.generateJson('hi'), /API key/);
});
