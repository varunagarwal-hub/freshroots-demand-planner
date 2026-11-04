// Acceptance test 5: a deliberately wrong (mocked) Gemini answer creates an LLM_RULE_MISMATCH exception.
// Also: batching, retry on broken JSON, and never asking twice for the same data.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

async function ruleAnswers() {
  const base = (await h.setup());
  return (await h.recsBySku(base.db, await h.run(base)));
}

test('Gemini agreeing with the rules: no exceptions, Gemini reasons shown', async () => {
  const answers = await ruleAnswers();
  const ctx = (await h.setup());
  const llm = h.fakeGemini(answers);
  const runId = await h.run(ctx, llm);
  const run = (await ctx.db.get('SELECT * FROM runs WHERE id = ?', runId));
  assert.equal(run.ai_status, 'ok');
  assert.equal((await h.exceptions(ctx.db, runId)).length, 0);
  const recs = (await h.recsBySku(ctx.db, runId));
  assert.equal(recs.SKU001.source, 'gemini');
  assert.equal(recs.SKU001.reason, 'Rule check applied (fake Gemini).');
  assert.equal(recs.SKU001.rule_reason.includes('Rule 1'), true, 'rule checker reason kept alongside');
});

test('a wrong Gemini answer becomes an LLM_RULE_MISMATCH exception showing both answers', async () => {
  const answers = await ruleAnswers();
  const ctx = (await h.setup());
  const llm = h.fakeGemini(answers, {
    overrides: {
      SKU003: { flags: [], action: 'NO_ACTION', quantity: 0 },          // wrong: should be stockout risk
      SKU006: { flags: ['OVERSTOCK_RISK'], action: 'PAUSE', quantity: 100 }, // wrong quantity
    },
  });
  const runId = await h.run(ctx, llm);
  const exc = Object.fromEntries((await h.exceptions(ctx.db, runId)).map(e => [e.sku_id, e]));
  assert.deepEqual(Object.keys(exc).sort(), ['SKU003', 'SKU006']);
  assert.ok(exc.SKU003.types.includes('LLM_RULE_MISMATCH'));
  assert.match(exc.SKU003.details[0].text, /Gemini: none; rules: STOCKOUT_RISK/);
  assert.match(exc.SKU006.details[0].text, /quantity \(Gemini: 100; rules: 0\)/);
  const recs = (await h.recsBySku(ctx.db, runId));
  assert.equal(recs.SKU003.llm_action, 'NO_ACTION');
  assert.equal(recs.SKU003.rule_action, 'REORDER_IMMEDIATE');
  assert.equal(recs.SKU003.status, 'exception_open');
});

test('SKUs are sent in batches of the configured size', async () => {
  const answers = await ruleAnswers();
  const ctx = (await h.setup({ settingsEdit: s => s.replace('batch_size: 25', 'batch_size: 4') }));
  const llm = h.fakeGemini(answers);
  await h.run(ctx, llm);
  assert.equal(llm.calls, 4, '15 SKUs in batches of 4 = 4 requests');
});

test('the same unchanged data is never sent to Gemini twice', async () => {
  const answers = await ruleAnswers();
  const ctx = (await h.setup({ dataFolder: h.DIRTY }));
  const llm = h.fakeGemini(answers);
  await h.run(ctx, llm);
  const first = llm.calls;
  assert.equal(first, 2, 'one cleaning request + one forecast batch');
  await h.run(ctx, llm);
  assert.equal(llm.calls, first, 'second run used the saved answers');
});

test('broken JSON is retried once; a second broken answer falls back to the rule checker', async () => {
  const answers = await ruleAnswers();
  // Retry succeeds
  let ctx = (await h.setup());
  let llm = h.fakeGemini(answers, { script: ['this is not json'] });
  let runId = await h.run(ctx, llm);
  assert.equal(llm.calls, 2);
  assert.equal((await ctx.db.get('SELECT ai_status FROM runs WHERE id = ?', runId)).ai_status, 'ok');

  // Both attempts broken -> rules for that batch
  ctx = (await h.setup());
  llm = h.fakeGemini(answers, { script: ['{"skus": "nope"}', '{bad'] });
  runId = await h.run(ctx, llm);
  assert.equal(llm.calls, 2);
  const run = (await ctx.db.get('SELECT * FROM runs WHERE id = ?', runId));
  assert.equal(run.status, 'ready');
  assert.equal(run.ai_status, 'rules_only');
  assert.ok(Object.values((await h.recsBySku(ctx.db, runId))).every(r => r.source === 'rules'));
});

test('Gemini answering "exception" where the checks also send the SKU to Raghav is not counted as a disagreement', async () => {
  const folder = require('path').join(h.ROOT, 'data', 'sap_export_with_tests');
  const base = await h.setup({ dataFolder: folder });
  const answers = await h.recsBySku(base.db, await h.run(base));
  const ctx = await h.setup({ dataFolder: folder });
  const llm = h.fakeGemini(answers, { overrides: {
    SKU016: { action: 'EXCEPTION', quantity: 0, exception: { is_exception: true, type: 'NEW_LAUNCH' } }, // new launch: the checks agree
    SKU017: { action: 'EXCEPTION', quantity: 0, exception: { is_exception: true, type: 'SUDDEN_SWING' } }, // sudden swing: the checks agree
    SKU002: { action: 'EXCEPTION', quantity: 0, exception: { is_exception: true, type: 'SUDDEN_SWING' } }, // a normal SKU: a real disagreement
  } });
  const runId = await h.run(ctx, llm);
  const byExc = Object.fromEntries((await h.exceptions(ctx.db, runId)).map(e => [e.sku_id, e]));
  assert.deepEqual(byExc.SKU016.types, ['NEW_LAUNCH']);
  assert.deepEqual(byExc.SKU017.types, ['SUDDEN_SWING']);
  assert.ok(byExc.SKU002.types.includes('LLM_RULE_MISMATCH'));
  assert.deepEqual(byExc.SKU018.types, ['UNUSUAL_DISTRIBUTOR']);
  assert.deepEqual(byExc.SKU020.types, ['CONFLICTING_FLAGS']);
  assert.equal((await h.recsBySku(ctx.db, runId)).SKU019.action, 'PAUSE', 'perishable over 4 weeks of stock is paused');
});
