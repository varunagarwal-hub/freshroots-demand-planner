// Acceptance test 3: no draft PO for an unapproved line, or while any exception is undecided.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const { parseCsv } = require('../src/util');

test('draft POs are blocked while exceptions are open, and include approved lines only', async () => {
  const ctx = (await h.setup({ dataFolder: h.DIRTY }));
  const srv = await h.startServer(ctx);
  try {
    const { data: started } = await srv.call('POST', '/api/runs', { wait: true });
    const runId = started.run_id;
    const recs = (await srv.call('GET', `/api/runs/${runId}/recommendations`)).data;
    const bySku = Object.fromEntries(recs.map(r => [r.sku_id, r]));

    // Approve one line only (SKU001). SKU003 also wants an order but stays undecided.
    assert.equal((await srv.call('POST', `/api/recommendations/${bySku.SKU001.id}/decision`, { decision: 'approve' })).status, 200);

    // Gate: exceptions are still open -> refused.
    let res = await srv.call('POST', `/api/runs/${runId}/draft-pos`);
    assert.equal(res.status, 409);
    assert.match(res.data.error, /exception\(s\) still need a decision/);
    assert.equal((await ctx.db.get('SELECT COUNT(*) n FROM draft_pos')).n, 0);

    // Decide every exception except one -> still refused.
    const excs = (await srv.call('GET', `/api/runs/${runId}/exceptions`)).data;
    assert.ok(excs.length >= 3);
    for (const e of excs.slice(0, -1)) {
      const r = await srv.call('POST', `/api/exceptions/${e.id}/decision`, { choice: e.recommendation_id ? 'no_order' : 'acknowledge', note: 'Checked with the warehouse.' });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    }
    res = await srv.call('POST', `/api/runs/${runId}/draft-pos`);
    assert.equal(res.status, 409);

    // Decide the last one -> allowed.
    const last = excs[excs.length - 1];
    await srv.call('POST', `/api/exceptions/${last.id}/decision`, { choice: last.recommendation_id ? 'no_order' : 'acknowledge', note: 'Checked.' });
    res = await srv.call('POST', `/api/runs/${runId}/draft-pos`);
    assert.equal(res.status, 200, JSON.stringify(res.data));

    const lines = (await ctx.db.all('SELECT * FROM draft_pos WHERE run_id = ?', runId));
    assert.deepEqual(lines.map(l => l.sku_id), ['SKU001'], 'only the approved line is on a PO');
    assert.equal(lines[0].quantity, 750);
    assert.equal(lines[0].party_id, 'DIST001');
    assert.equal(lines[0].status, 'draft');

    // CSV for Zoho
    const csv = parseCsv(fs.readFileSync(path.join(ctx.cfg.exportFolder, lines[0].file_name), 'utf8'));
    assert.deepEqual(csv.header, ['Purchase Order Number', 'Purchase Order Date', 'Vendor Name', 'Vendor ID', 'SKU', 'Item Name', 'Quantity', 'Unit', 'Status']);
    assert.equal(csv.rows.length, 1);
    assert.equal(csv.rows[0]['Vendor Name'], 'NutriFlow Distributors');
    assert.equal(csv.rows[0].Status, 'draft');

    // After POs the run is locked.
    res = await srv.call('POST', `/api/recommendations/${bySku.SKU003.id}/decision`, { decision: 'approve' });
    assert.equal(res.status, 409);
  } finally { await srv.close(); }
});

test('POs are grouped by distributor (configurable), and exception decisions with a quantity are included', async () => {
  const ctx = (await h.setup());
  const runId = await h.run(ctx);
  const review = require('../src/review');
  for (const r of (await ctx.db.all('SELECT id FROM recommendations WHERE run_id = ?', runId))) await review.decideRecommendation(ctx.db, r.id, { decision: 'approve' });
  const out = (await review.createDraftPOs(ctx.db, ctx.cfg, runId));
  const lines = (await ctx.db.all('SELECT * FROM draft_pos WHERE run_id = ? ORDER BY sku_id', runId));
  // Orders: SKU001 750 (DIST001), SKU003 300 + SKU004 150 (DIST002), SKU011 500 (DIST004), SKU013 120 (DIST001)
  assert.deepEqual(lines.map(l => `${l.sku_id}:${l.quantity}:${l.party_id}`), ['SKU001:750:DIST001', 'SKU003:300:DIST002', 'SKU004:150:DIST002', 'SKU011:500:DIST004', 'SKU013:120:DIST001']);
  assert.equal(out.poCount, 3);
  assert.equal(new Set(lines.filter(l => l.party_id === 'DIST001').map(l => l.po_number)).size, 1);

  // Group by Category instead, set in settings.yaml
  const ctx2 = (await h.setup({ settingsEdit: s => s.replace('group_by: Distributor_ID', 'group_by: Category') }));
  const run2 = await h.run(ctx2);
  for (const r of (await ctx2.db.all('SELECT id FROM recommendations WHERE run_id = ?', run2))) await review.decideRecommendation(ctx2.db, r.id, { decision: 'approve' });
  ctx2.cfg.settings = require('../src/config').readYaml(ctx2.cfg.settingsPath);
  await review.createDraftPOs(ctx2.db, ctx2.cfg, run2);
  const parties = new Set((await ctx2.db.all('SELECT party_id FROM draft_pos WHERE run_id = ?', run2)).map(l => l.party_id));
  assert.deepEqual([...parties].sort(), ['Beverage', 'Condiment', 'Dairy Alt', 'Staple']);
});

test('nothing to order means no PO is created', async () => {
  const ctx = (await h.setup());
  const runId = await h.run(ctx);
  const review = require('../src/review');
  await assert.rejects(() => review.createDraftPOs(ctx.db, ctx.cfg, runId), /no approved lines/);
  assert.equal((await ctx.db.get('SELECT COUNT(*) n FROM draft_pos')).n, 0);
});
