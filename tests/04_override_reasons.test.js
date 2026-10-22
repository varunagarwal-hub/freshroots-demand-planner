// Acceptance test 4: an override without a reason cannot be saved.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

test('changing a quantity, rejecting or choosing an alternative needs a reason', async () => {
  const ctx = (await h.setup());
  const srv = await h.startServer(ctx);
  try {
    const runId = (await srv.call('POST', '/api/runs', { wait: true })).data.run_id;
    const recs = (await srv.call('GET', `/api/runs/${runId}/recommendations`)).data;
    const sku1 = recs.find(r => r.sku_id === 'SKU001');
    const url = `/api/recommendations/${sku1.id}/decision`;

    for (const body of [
      { decision: 'edit', quantity: 600 },
      { decision: 'edit', quantity: 600, reason: '   ' },
      { decision: 'reject' },
      { decision: 'alternative', alternativeIndex: 0 },
    ]) {
      const res = await srv.call('POST', url, body);
      assert.equal(res.status, 400, `should refuse ${JSON.stringify(body)}`);
      assert.match(res.data.error, /reason/i);
    }
    assert.equal((await ctx.db.get('SELECT COUNT(*) n FROM decisions')).n, 0, 'nothing was saved');

    // With a reason it is saved and recorded as an override.
    let res = await srv.call('POST', url, { decision: 'edit', quantity: 600, reason: 'Warehouse space is limited this week' });
    assert.equal(res.status, 200);
    const d = (await ctx.db.get('SELECT * FROM decisions ORDER BY id DESC LIMIT 1'));
    assert.equal(d.is_override, 1);
    assert.equal(d.quantity, 600);
    assert.equal(d.recommended_qty, 750);
    assert.equal(d.override_reason, 'Warehouse space is limited this week');

    // Plain approval needs no reason and is not an override.
    const sku3 = recs.find(r => r.sku_id === 'SKU003');
    res = await srv.call('POST', `/api/recommendations/${sku3.id}/decision`, { decision: 'approve' });
    assert.equal(res.status, 200);
    assert.equal((await ctx.db.get('SELECT is_override FROM decisions ORDER BY id DESC LIMIT 1')).is_override, 0);

    // Approving with the same quantity is not an override either.
    const sku4 = recs.find(r => r.sku_id === 'SKU004');
    res = await srv.call('POST', `/api/recommendations/${sku4.id}/decision`, { decision: 'edit', quantity: sku4.quantity });
    assert.equal(res.status, 200);
    assert.equal(res.data.status, 'approved');
  } finally { await srv.close(); }
});

test('an exception decision needs a note', async () => {
  const ctx = (await h.setup({ dataFolder: h.DIRTY }));
  const srv = await h.startServer(ctx);
  try {
    const runId = (await srv.call('POST', '/api/runs', { wait: true })).data.run_id;
    const exc = (await srv.call('GET', `/api/runs/${runId}/exceptions`)).data.find(e => e.recommendation_id);
    let res = await srv.call('POST', `/api/exceptions/${exc.id}/decision`, { choice: 'custom', quantity: 100 });
    assert.equal(res.status, 400);
    assert.match(res.data.error, /note/i);
    res = await srv.call('POST', `/api/exceptions/${exc.id}/decision`, { choice: 'custom', quantity: 100, note: 'Stock count confirmed by phone.' });
    assert.equal(res.status, 200);
    const d = (await ctx.db.get('SELECT * FROM decisions WHERE exception_id = ?', exc.id));
    assert.equal(d.override_reason, 'Stock count confirmed by phone.');
    assert.equal(d.quantity, 100);
  } finally { await srv.close(); }
});
