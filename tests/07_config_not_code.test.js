// Acceptance test 7: changing a threshold in rules.yaml changes the result without touching code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const h = require('./helpers');

test('lowering the stockout minimum from 6 to 4 weeks removes SKU003\'s flag', async () => {
  const ctx = (await h.setup());
  const r1 = await h.run(ctx);
  assert.deepEqual((await h.recsBySku(ctx.db, r1)).SKU003.rule_flags, ['STOCKOUT_RISK']); // 4.4 weeks < 6

  // Edit the rules file (as Raghav would), then run again: no restart, no code change.
  const text = fs.readFileSync(ctx.cfg.rulesPath, 'utf8').replace(/stockout_risk:\n  enabled: true\n  min_weeks_of_cover: 6/, 'stockout_risk:\n  enabled: true\n  min_weeks_of_cover: 4');
  fs.writeFileSync(ctx.cfg.rulesPath, text);
  const r2 = await h.run(ctx);
  const recs = (await h.recsBySku(ctx.db, r2));
  assert.deepEqual(recs.SKU003.rule_flags, [], '4.4 weeks is no longer below the minimum');
  assert.deepEqual(recs.SKU013.rule_flags, ['STOCKOUT_RISK'], '3.2 weeks is still below 4');
});

test('changing the reorder multiplier changes the quantity', async () => {
  const ctx = (await h.setup({ rulesEdit: t => t.replace(/- flags: \[STOCKOUT_RISK, HIGH_DEMAND\]\n    action: REORDER_IMMEDIATE\n    quantity_multiplier: 1.5/, '- flags: [STOCKOUT_RISK, HIGH_DEMAND]\n    action: REORDER_IMMEDIATE\n    quantity_multiplier: 2') }));
  const runId = await h.run(ctx);
  assert.equal((await h.recsBySku(ctx.db, runId)).SKU001.rule_qty, 1000);
});

test('the sudden-swing threshold is configurable', async () => {
  // SKU001's latest week is within 1% of its 4-week average; a 0.5% threshold flags it.
  const ctx = (await h.setup({ rulesEdit: t => t.replace('sudden_swing_threshold: 0.40', 'sudden_swing_threshold: 0.005') }));
  const runId = await h.run(ctx);
  const exc = (await h.exceptions(ctx.db, runId)).find(e => e.sku_id === 'SKU001');
  assert.ok(exc && exc.types.includes('SUDDEN_SWING'));
});

test('a new launch (fewer than 12 weeks of history) goes to Raghav', async () => {
  const ctx = (await h.setup({ rulesEdit: t => t.replace('new_launch_min_weeks: 12', 'new_launch_min_weeks: 20') }));
  const runId = await h.run(ctx);
  const exc = (await h.exceptions(ctx.db, runId));
  assert.equal(exc.length, 15);
  assert.ok(exc.every(e => e.types.includes('NEW_LAUNCH')));
});

test('saving invalid rules from the Rules page is refused and the file is unchanged', async () => {
  const ctx = (await h.setup());
  const srv = await h.startServer(ctx);
  try {
    const before = fs.readFileSync(ctx.cfg.rulesPath, 'utf8');
    let res = await srv.call('PUT', '/api/rules', { text: before.replace('min_weeks_of_cover: 6', 'min_weeks_of_cover: six') });
    assert.equal(res.status, 400);
    assert.match(res.data.error, /min_weeks_of_cover/);
    res = await srv.call('PUT', '/api/rules', { text: 'this: [is: not valid' });
    assert.equal(res.status, 400);
    assert.equal(fs.readFileSync(ctx.cfg.rulesPath, 'utf8'), before);
    res = await srv.call('PUT', '/api/rules', { text: before.replace('max_weeks_of_cover: 14', 'max_weeks_of_cover: 12') });
    assert.equal(res.status, 200);
    assert.match(fs.readFileSync(ctx.cfg.rulesPath, 'utf8'), /max_weeks_of_cover: 12/);
  } finally { await srv.close(); }
});

test('an inactive distributor makes its SKUs UNUSUAL_DISTRIBUTOR exceptions', async () => {
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'fr-dist-'));
  for (const f of fs.readdirSync(h.SEED)) fs.copyFileSync(path.join(h.SEED, f), path.join(dir, f));
  const p = path.join(dir, 'distributor_master.csv');
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('Meridian Trade Co.,Gujarat,Active', 'Meridian Trade Co.,Gujarat,Inactive'));
  const ctx = (await h.setup({ dataFolder: dir }));
  const runId = await h.run(ctx);
  const skus = (await h.exceptions(ctx.db, runId)).filter(e => e.types.includes('UNUSUAL_DISTRIBUTOR')).map(e => e.sku_id).sort();
  assert.deepEqual(skus, ['SKU010', 'SKU011', 'SKU012']);
});
