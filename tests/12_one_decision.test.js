// One decision instead of many: an old stock file or stalled sales is one run-wide warning;
// routine exceptions can take the rule checker's answer with one note; an exception for an
// inactive distributor can be ordered from another distributor.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const h = require('./helpers');

const WITH_TESTS = path.join(h.ROOT, 'data', 'sap_export_with_tests');

test('an old stock file and stalled sales become one run-wide warning, not one exception per SKU', async () => {
  const ctx = await h.setup();
  const srv = await h.startServer(ctx);
  try {
    // Stock dated 19 Oct and sales up to W42, run on 4 Nov: both out of date.
    const runId = (await srv.call('POST', '/api/runs', { wait: true, run_date: '2026-11-04' })).data.run_id;
    const run = (await srv.call('GET', `/api/runs/${runId}`)).data;
    assert.deepEqual(run.data_checks.map(c => c.type), ['STALE_STOCK', 'STALE_SALES']);
    assert.match(run.data_checks[0].text, /dated 19 Oct 2026, 16 days before this run/);
    assert.match(run.data_checks[1].text, /2026-W42, which ended on 18 Oct 2026/);
    assert.equal((await srv.call('GET', `/api/runs/${runId}/exceptions`)).data.length, 0, 'no exception per SKU');
    assert.equal(run.gate.data_check_open, true);

    // Orders stay locked until the warning is accepted, with a note.
    await srv.call('POST', `/api/runs/${runId}/approve-all`);
    let res = await srv.call('POST', `/api/runs/${runId}/draft-pos`);
    assert.equal(res.status, 409);
    assert.match(res.data.error, /data warnings/);
    assert.equal((await srv.call('POST', `/api/runs/${runId}/data-checks/accept`, { note: '' })).status, 400);
    assert.equal((await srv.call('POST', `/api/runs/${runId}/data-checks/accept`, { note: 'Checked with the warehouse: stock unchanged.' })).status, 200);
    assert.equal((await srv.call('GET', `/api/runs/${runId}`)).data.data_ack.note, 'Checked with the warehouse: stock unchanged.');
    res = await srv.call('POST', `/api/runs/${runId}/draft-pos`);
    assert.equal(res.status, 200, JSON.stringify(res.data));
  } finally { await srv.close(); }
});

test('a stock row that is old for only some SKUs is still an exception for those SKUs', async () => {
  const ctx = await h.setup({ dataFolder: h.DIRTY });
  const runId = await h.run(ctx);
  const run = await ctx.db.get('SELECT data_checks FROM runs WHERE id = ?', runId);
  assert.ok(!run.data_checks || !JSON.parse(run.data_checks).some(c => c.type === 'STALE_STOCK'));
  const excs = await h.exceptions(ctx.db, runId);
  assert.ok(excs.some(e => e.details.some(d => /days old; limit is 7/.test(d.text))));
});

test('one note can accept the rule checker\'s answer for every exception it can answer', async () => {
  const ctx = await h.setup({ dataFolder: WITH_TESTS });
  const srv = await h.startServer(ctx);
  try {
    const runId = (await srv.call('POST', '/api/runs', { wait: true })).data.run_id;
    const open = (await srv.call('GET', `/api/runs/${runId}/exceptions`)).data;
    assert.equal(open.length, 4);
    assert.equal((await srv.call('POST', `/api/runs/${runId}/exceptions/accept-rules`, { note: '' })).status, 400);
    const res = await srv.call('POST', `/api/runs/${runId}/exceptions/accept-rules`, { note: 'Routine this week; following the rules.' });
    assert.deepEqual(res.data, { decided: 3, left_open: 1 });
    const after = (await srv.call('GET', `/api/runs/${runId}/exceptions`)).data;
    const stillOpen = after.filter(e => e.status === 'open');
    assert.deepEqual(stillOpen.map(e => e.sku_id), ['SKU020'], 'conflicting flags have no rule answer, so they stay open');
    assert.ok(after.filter(e => e.status === 'decided').every(e => e.note === 'Routine this week; following the rules.' && e.decision === 'rules'));
  } finally { await srv.close(); }
});

test('an inactive distributor\'s SKU can be ordered from an active distributor instead', async () => {
  const ctx = await h.setup({ dataFolder: WITH_TESTS });
  const srv = await h.startServer(ctx);
  try {
    const dists = (await srv.call('GET', '/api/distributors')).data;
    assert.deepEqual(dists.find(d => d.id === 'DIST005'), { id: 'DIST005', name: 'Konkan Fresh Traders', region: 'Goa', status: 'Inactive', active: false });
    const runId = (await srv.call('POST', '/api/runs', { wait: true })).data.run_id;
    const excs = (await srv.call('GET', `/api/runs/${runId}/exceptions`)).data;
    const kokum = excs.find(e => e.sku_id === 'SKU018');
    assert.equal((await srv.call('POST', `/api/exceptions/${kokum.id}/decision`, { choice: 'other_distributor', distributorId: 'DIST005', quantity: 120, note: 'x x x' })).status, 400, 'an inactive distributor is refused');
    const ok = await srv.call('POST', `/api/exceptions/${kokum.id}/decision`, { choice: 'other_distributor', distributorId: 'DIST001', quantity: 120, note: 'Konkan is closed; NutriFlow can supply.' });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.decision_party, 'DIST001');
    for (const e of excs.filter(x => x.id !== kokum.id)) await srv.call('POST', `/api/exceptions/${e.id}/decision`, { choice: 'no_order', note: 'Not this time.' });
    await srv.call('POST', `/api/runs/${runId}/approve-all`);
    assert.equal((await srv.call('POST', `/api/runs/${runId}/draft-pos`)).status, 200);
    const lines = (await srv.call('GET', `/api/runs/${runId}/draft-pos`)).data;
    const line = lines.find(l => l.sku_id === 'SKU018');
    assert.equal(line.party_id, 'DIST001');
    assert.equal(line.party_name, 'NutriFlow Distributors');
    assert.equal(line.quantity, 120);
    assert.ok(!lines.some(l => l.party_id === 'DIST005'));
  } finally { await srv.close(); }
});

test('each run knows the run before it, for "what changed since the last run"', async () => {
  const ctx = await h.setup();
  const srv = await h.startServer(ctx);
  try {
    const first = (await srv.call('POST', '/api/runs', { wait: true })).data.run_id;
    const second = (await srv.call('POST', '/api/runs', { wait: true })).data.run_id;
    assert.equal((await srv.call('GET', `/api/runs/${first}`)).data.previous_run, null);
    assert.equal((await srv.call('GET', `/api/runs/${second}`)).data.previous_run.id, first);
  } finally { await srv.close(); }
});

test('plan_as_of in settings.yaml plans runs as of the export date, so the sample is not out of date', async () => {
  const ctx = await h.setup({ settingsEdit: s => s.replace(/plan_as_of: "[^"]*"/, 'plan_as_of: "2026-10-22"') });
  ctx.cfg.runDate = ''; // no RUN_DATE: the settings.yaml date applies
  const srv = await h.startServer(ctx);
  try {
    assert.equal((await srv.call('GET', '/api/state')).data.run_date_setting, '2026-10-22');
    const runId = (await srv.call('POST', '/api/runs', { wait: true })).data.run_id;
    const run = (await srv.call('GET', `/api/runs/${runId}`)).data;
    assert.equal(run.run_date, '2026-10-22');
    assert.equal(run.data_checks, null, 'no data warning as of the export date');
    assert.equal(run.festival, 1, 'October is a festival month');
  } finally { await srv.close(); }
  // Empty in real use: today's date.
  const real = await h.setup({ settingsEdit: s => s.replace(/plan_as_of: "[^"]*"/, 'plan_as_of: ""') });
  real.cfg.runDate = '';
  const srv2 = await h.startServer(real);
  try {
    const runId = (await srv2.call('POST', '/api/runs', { wait: true })).data.run_id;
    assert.equal((await srv2.call('GET', `/api/runs/${runId}`)).data.run_date, require('../src/util').todayStr());
  } finally { await srv2.close(); }
});
