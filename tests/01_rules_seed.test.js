// Acceptance test 1: rule outcomes on the seed data (run date 2026-10-22, festival month).
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

const EXPECTED = {
  SKU001: ['STOCKOUT_RISK', 'HIGH_DEMAND'],
  SKU003: ['STOCKOUT_RISK'],
  SKU004: ['STOCKOUT_RISK'],
  SKU006: ['OVERSTOCK_RISK'],
  SKU007: ['OVERSTOCK_RISK'],
  SKU011: ['STOCKOUT_RISK'],
  SKU013: ['STOCKOUT_RISK'],
};

test('rule checker produces the expected flags for every seed SKU', async () => {
  const ctx = (await h.setup());
  const runId = await h.run(ctx);
  const run = (await ctx.db.get('SELECT * FROM runs WHERE id = ?', runId));
  assert.equal(run.status, 'ready');
  assert.equal(run.festival, 1, 'October is a festival month');
  const recs = (await h.recsBySku(ctx.db, runId));
  assert.equal(Object.keys(recs).length, 15);
  for (const [sku, r] of Object.entries(recs)) {
    assert.deepEqual([...r.rule_flags].sort(), [...(EXPECTED[sku] || [])].sort(), `flags for ${sku}`);
  }
});

test('numbers behind the flags match the case', async () => {
  const ctx = (await h.setup());
  const runId = await h.run(ctx);
  const m = Object.fromEntries((await ctx.db.all('SELECT * FROM sku_metrics WHERE run_id = ?', runId)).map(x => [x.sku_id, x]));
  const near = (a, b, tol, label) => assert.ok(Math.abs(a - b) <= tol, `${label}: ${a} is not close to ${b}`);
  near(m.SKU001.ratio_4w_12w, 1.21, 0.01, 'SKU001 4w/12w ratio');
  near(m.SKU001.weeks_of_cover, 3.4, 0.1, 'SKU001 cover');
  near(m.SKU003.weeks_of_cover, 4.4, 0.1, 'SKU003 cover');
  near(m.SKU004.weeks_of_cover, 1.8, 0.1, 'SKU004 cover');
  near(m.SKU006.weeks_of_cover, 22, 0.5, 'SKU006 cover');
  near(m.SKU007.weeks_of_cover, 4.1, 0.1, 'SKU007 cover');
  near(m.SKU011.weeks_of_cover, 1.8, 0.1, 'SKU011 cover');
  near(m.SKU013.weeks_of_cover, 3.2, 0.1, 'SKU013 cover');
});

test('SKU002 is the festival-uplift test: 14.3 weeks without uplift, 11.5 with it, no flag', async () => {
  const ctx = (await h.setup());
  const runId = await h.run(ctx);
  const m = (await ctx.db.get("SELECT * FROM sku_metrics WHERE run_id = ? AND sku_id = 'SKU002'", runId));
  assert.ok(Math.abs(m.weeks_of_cover_no_uplift - 14.3) < 0.05);
  assert.ok(Math.abs(m.weeks_of_cover - 11.5) < 0.05);
  assert.deepEqual((await h.recsBySku(ctx.db, runId)).SKU002.rule_flags, []);

  // Without the festival uplift the same data is flagged overstock.
  const ctx2 = (await h.setup({ rulesEdit: t => t.replace(/festival_uplift:\n  enabled: true/, 'festival_uplift:\n  enabled: false') }));
  const run2 = await h.run(ctx2);
  assert.deepEqual((await h.recsBySku(ctx2.db, run2)).SKU002.rule_flags, ['OVERSTOCK_RISK']);
});

test('flag combinations give the right actions and quantities', async () => {
  const ctx = (await h.setup());
  const runId = await h.run(ctx);
  const recs = (await h.recsBySku(ctx.db, runId));
  assert.equal(recs.SKU001.rule_action, 'REORDER_IMMEDIATE');
  assert.equal(recs.SKU001.rule_qty, 750); // 1.5 x 500
  assert.equal(recs.SKU003.rule_action, 'REORDER_IMMEDIATE');
  assert.equal(recs.SKU003.rule_qty, 300); // 1 x 300
  assert.equal(recs.SKU006.rule_action, 'PAUSE');
  assert.equal(recs.SKU006.rule_qty, 0);
  assert.equal(recs.SKU005.rule_action, 'NO_ACTION');
  assert.equal((await h.exceptions(ctx.db, runId)).length, 0, 'the clean sample has no exceptions');
});

test('overstock + high demand together becomes a CONFLICTING_FLAGS exception', async () => {
  // Make SKU006 (overstocked) also high demand by lowering the high-demand threshold.
  const ctx = (await h.setup({ rulesEdit: t => t.replace('above_12w_average_by: 0.20', 'above_12w_average_by: 0.00') }));
  const runId = await h.run(ctx);
  const recs = (await h.recsBySku(ctx.db, runId));
  assert.deepEqual(recs.SKU006.rule_flags, ['HIGH_DEMAND', 'OVERSTOCK_RISK']);
  assert.equal(recs.SKU006.rule_action, 'EXCEPTION');
  const exc = (await h.exceptions(ctx.db, runId)).find(e => e.sku_id === 'SKU006');
  assert.ok(exc && exc.types.includes('CONFLICTING_FLAGS'));
  assert.equal(recs.SKU006.status, 'exception_open', 'never auto-recommended');
});
