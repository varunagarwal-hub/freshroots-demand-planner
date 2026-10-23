// "Send to HubSpot": each draft PO becomes a deal for the distributor's company with a line item
// per SKU, never twice, and nothing is sent when a record cannot be matched. Uses a fake HubSpot.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const express = require('express');
const h = require('./helpers');
const hubspot = require('../src/hubspot');
const { describe: describeAccount } = require('../scripts/setup-hubspot');

const TOKEN = 'pat-test-token';

// A small stand-in for HubSpot's CRM API (searches come back 2 results per page).
async function fakeHubSpot() {
  const hs = {
    deals: [], lineItems: [], archived: [], propertyCreated: 0, failCompany: null, throttleNext: 0, searches: 0,
    companies: [
      { id: '101', properties: { name: 'NutriFlow Distributors' } },
      { id: '102', properties: { name: 'GrainPath Logistics' } },
      { id: '103', properties: { name: 'PeakSource Supply' } },
      { id: '104', properties: { name: 'Meridian Trade Co.' } },
    ],
    products: Array.from({ length: 15 }, (_, i) => ({ id: String(500 + i + 1), properties: { name: `Product ${i + 1}`, hs_sku: `SKU${String(i + 1).padStart(3, '0')}`, price: '99', hs_cost_of_goods_sold: i % 2 ? '40' : null } })),
    props: new Set(),
  };
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => (req.headers.authorization === `Bearer ${TOKEN}` ? next() : res.status(401).json({ message: 'Authentication credentials not found.' })));
  const page = (list, req) => {
    const start = Number(req.body.after || 0);
    const results = list.slice(start, start + 2);
    return { total: list.length, results, ...(start + 2 < list.length ? { paging: { next: { after: String(start + 2) } } } : {}) };
  };
  const matches = (obj, filterGroups) => !filterGroups.length || filterGroups.some(g => g.filters.every(f => {
    const v = String(obj.properties?.[f.propertyName] ?? '').toLowerCase();
    if (f.operator === 'EQ') return v === String(f.value).toLowerCase();
    if (f.operator === 'IN') return f.values.map(x => String(x).toLowerCase()).includes(v);
    return false;
  }));
  app.post('/crm/v3/objects/:type/search', (req, res) => {
    hs.searches++;
    if (hs.throttleNext > 0) { hs.throttleNext--; return res.status(429).json({ message: 'You have reached your secondly limit.' }); }
    const list = { companies: hs.companies, products: hs.products, deals: hs.deals }[req.params.type] || [];
    res.json(page(list.filter(o => matches(o, req.body.filterGroups || [])), req));
  });
  app.get('/crm/v3/objects/companies/:id', (req, res) => {
    const c = hs.companies.find(x => x.id === req.params.id);
    return c ? res.json(c) : res.status(404).json({ message: 'Not found' });
  });
  app.get('/crm/v3/properties/deals/:name', (req, res) => (hs.props.has(req.params.name) ? res.json({ name: req.params.name }) : res.status(404).json({ message: 'Not found' })));
  app.post('/crm/v3/properties/deals', (req, res) => { hs.props.add(req.body.name); hs.propertyCreated++; res.status(201).json(req.body); });
  app.get('/crm/v3/pipelines/deals', (req, res) => res.json({ results: [
    { id: 'default', label: 'Sales Pipeline', stages: [{ id: 'appointmentscheduled', label: 'Appointment', displayOrder: 0 }] },
    { id: 'po-pipe', label: 'Purchase orders', stages: [{ id: 'po-sent', label: 'Sent', displayOrder: 1 }, { id: 'po-draft', label: 'Draft', displayOrder: 0 }] },
  ] }));
  app.post('/crm/v3/objects/line_items/batch/create', (req, res) => {
    const results = req.body.inputs.map(inp => { const li = { id: String(9000 + hs.lineItems.length + 1), properties: inp.properties }; hs.lineItems.push(li); return li; });
    res.status(201).json({ status: 'COMPLETE', results });
  });
  app.post('/crm/v3/objects/line_items/batch/archive', (req, res) => { hs.archived.push(...req.body.inputs.map(i => i.id)); res.status(204).end(); });
  app.post('/crm/v3/objects/deals', (req, res) => {
    const company = req.body.associations.find(a => a.types[0].associationTypeId === 5);
    if (company && company.to.id === hs.failCompany) return res.status(400).json({ message: 'Property values were not valid' });
    const deal = { id: String(7000 + hs.deals.length + 1), properties: req.body.properties, associations: req.body.associations };
    hs.deals.push(deal);
    res.status(201).json(deal);
  });
  app.get('/account-info/v3/details', (req, res) => res.json({ portalId: 4455667, uiDomain: 'app-eu1.hubspot.com' }));
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  hs.config = hubspot.hubspotConfig({ HUBSPOT_ACCESS_TOKEN: TOKEN, HUBSPOT_API_URL: `http://127.0.0.1:${server.address().port}`, HUBSPOT_PIPELINE_ID: 'po-pipe', HUBSPOT_STAGE_ID: 'po-draft', HUBSPOT_PORTAL_ID: '4455667' });
  hs.close = () => new Promise(r => server.close(r));
  return hs;
}

// A run with every line approved and its draft POs created.
async function runWithPOs(srv) {
  const runId = (await srv.call('POST', '/api/runs', { wait: true })).data.run_id;
  await srv.call('POST', `/api/runs/${runId}/approve-all`);
  const res = await srv.call('POST', `/api/runs/${runId}/draft-pos`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return runId;
}

test('without a HubSpot connection, Send to HubSpot explains how to connect and the CSV still works', async () => {
  const ctx = await h.setup();
  ctx.cfg.hubspot = hubspot.hubspotConfig({});
  const srv = await h.startServer(ctx);
  try {
    assert.equal((await srv.call('GET', '/api/state')).data.hubspot_connected, false);
    const runId = await runWithPOs(srv);
    const res = await srv.call('POST', `/api/runs/${runId}/hubspot`);
    assert.equal(res.status, 400);
    assert.match(res.data.error, /not connected.*setup-hubspot/);
    assert.equal((await srv.call('GET', `/api/runs/${runId}/draft-pos.csv`)).status, 200);
  } finally { await srv.close(); }
});

test('each PO becomes one deal for the distributor company, with a line item per SKU, and never twice', async () => {
  const fh = await fakeHubSpot();
  const ctx = await h.setup();
  ctx.cfg.hubspot = fh.config;
  const srv = await h.startServer(ctx);
  try {
    const state = (await srv.call('GET', '/api/state')).data;
    assert.equal(state.hubspot_connected, true);
    assert.equal(state.hubspot_deal_url, 'https://app.hubspot.com/contacts/4455667/record/0-3/');
    const runId = await runWithPOs(srv);
    const lines = (await srv.call('GET', `/api/runs/${runId}/draft-pos`)).data;
    const poNumbers = [...new Set(lines.map(l => l.po_number))];

    const res = await srv.call('POST', `/api/runs/${runId}/hubspot`);
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.deepEqual(res.data.problems, []);
    assert.equal(res.data.sent.length, poNumbers.length);
    assert.equal(fh.deals.length, poNumbers.length);
    assert.equal(fh.propertyCreated, 1, 'the PO number property is created once');

    const companyOf = { DIST001: '101', DIST002: '102', DIST003: '103', DIST004: '104' };
    for (const deal of fh.deals) {
      const po = deal.properties[hubspot.PO_PROPERTY];
      const mine = lines.filter(l => l.po_number === po);
      assert.ok(mine.length, `${po} is one of ours`);
      assert.equal(deal.properties.dealname, `${po} · ${mine[0].party_name}`);
      assert.equal(deal.properties.pipeline, 'po-pipe');
      assert.equal(deal.properties.dealstage, 'po-draft');
      const company = deal.associations.filter(a => a.types[0].associationTypeId === 5);
      assert.deepEqual(company.map(a => a.to.id), [companyOf[mine[0].party_id]]);
      const items = deal.associations.filter(a => a.types[0].associationTypeId === 19).map(a => fh.lineItems.find(li => li.id === a.to.id));
      assert.equal(items.length, mine.length);
      assert.deepEqual(items.map(li => [li.properties.hs_product_id, Number(li.properties.quantity)]).sort(),
        mine.map(l => [String(500 + Number(l.sku_id.slice(3))), l.quantity]).sort());
      for (const li of items) {
        const p = fh.products.find(x => x.id === li.properties.hs_product_id);
        assert.equal(li.properties.price, p.properties.hs_cost_of_goods_sold || undefined, 'unit cost used when HubSpot has one');
      }
    }

    // Saved, shown, and not sent again.
    const after = (await srv.call('GET', `/api/runs/${runId}/draft-pos`)).data;
    assert.ok(after.every(l => /^\d+$/.test(l.hubspot_deal_id)));
    const again = await srv.call('POST', `/api/runs/${runId}/hubspot`);
    assert.deepEqual(again.data.sent, []);
    assert.equal(again.data.already, poNumbers.length);
    assert.equal(fh.deals.length, poNumbers.length);

    // If our record of a send was lost, the deal HubSpot has for that PO number is linked, not duplicated.
    await ctx.db.run('UPDATE draft_pos SET hubspot_deal_id = NULL, hubspot_sent_at = NULL WHERE run_id = ?', runId);
    const relink = await srv.call('POST', `/api/runs/${runId}/hubspot`);
    assert.equal(relink.data.sent.length, poNumbers.length);
    assert.ok(relink.data.sent.every(s => s.created === false));
    assert.equal(fh.deals.length, poNumbers.length);
  } finally { await srv.close(); await fh.close(); }
});

test('nothing is sent when a company or product has no match; settings.yaml can name them or give an ID', async () => {
  const fh = await fakeHubSpot();
  fh.companies[0].properties.name = 'NutriFlow Distributors Pvt Ltd'; // differs from distributor_master.csv
  fh.products[10].properties.hs_sku = 'FR-BREAD-400'; // SKU011 has another code in HubSpot
  const ctx = await h.setup();
  ctx.cfg.hubspot = fh.config;
  const srv = await h.startServer(ctx);
  try {
    const runId = await runWithPOs(srv);
    const res = await srv.call('POST', `/api/runs/${runId}/hubspot`);
    assert.equal(res.status, 200);
    assert.equal(res.data.problems.length, 2, JSON.stringify(res.data.problems));
    assert.match(res.data.problems.join(' '), /DIST001 \(NutriFlow Distributors\)/);
    assert.match(res.data.problems.join(' '), /SKU SKU011/);
    assert.equal(fh.deals.length + fh.lineItems.length, 0, 'nothing created');
    assert.equal((await ctx.db.get('SELECT COUNT(*) AS n FROM draft_pos WHERE hubspot_deal_id IS NOT NULL')).n, 0);

    // Give DIST001 by its HubSpot ID and SKU011 by its code, then it goes through.
    const text = fs.readFileSync(ctx.cfg.settingsPath, 'utf8')
      .replace('  companies: {}', '  companies:\n    DIST001: 101')
      .replace('  products: {}', '  products:\n    SKU011: "FR-BREAD-400"');
    fs.writeFileSync(ctx.cfg.settingsPath, text);
    const ok = await srv.call('POST', `/api/runs/${runId}/hubspot`);
    assert.deepEqual(ok.data.problems, []);
    assert.ok(fh.deals.some(d => d.associations.some(a => a.to.id === '101')));
    assert.ok(fh.lineItems.some(li => li.properties.hs_product_id === '511'));
  } finally { await srv.close(); await fh.close(); }
});

test('a HubSpot refusal part-way leaves no half-made deal and lets the rest be sent again; rate limits are waited out', async () => {
  const fh = await fakeHubSpot();
  fh.failCompany = '102';
  const ctx = await h.setup();
  ctx.cfg.hubspot = fh.config;
  const srv = await h.startServer(ctx);
  try {
    const runId = await runWithPOs(srv);
    const total = (await ctx.db.get('SELECT COUNT(DISTINCT po_number) AS n FROM draft_pos WHERE run_id = ?', runId)).n;
    const res = await srv.call('POST', `/api/runs/${runId}/hubspot`);
    assert.equal(res.status, 502);
    assert.match(res.data.error, /HubSpot refused the request: Property values were not valid/);
    assert.match(res.data.error, /were sent before this/);
    assert.ok(fh.deals.length >= 1 && fh.deals.length < total);
    assert.ok(fh.archived.length >= 1, 'line items of the failed deal are removed');
    assert.equal((await ctx.db.get('SELECT COUNT(*) AS n FROM draft_pos WHERE hubspot_deal_id IS NULL AND hubspot_sent_at IS NOT NULL')).n, 0, 'failed claim released');

    fh.failCompany = null;
    fh.throttleNext = 1;
    const again = await srv.call('POST', `/api/runs/${runId}/hubspot`);
    assert.equal(again.status, 200, JSON.stringify(again.data));
    assert.equal(fh.deals.length, total);
  } finally { await srv.close(); await fh.close(); }
});

test('the setup script checks the token and lists the pipelines and record counts', async () => {
  const fh = await fakeHubSpot();
  try {
    const info = await describeAccount(fh.config);
    assert.equal(info.account.portalId, 4455667);
    assert.deepEqual(info.pipelines.map(p => p.label), ['Sales Pipeline', 'Purchase orders']);
    assert.equal(info.companies, 4);
    assert.equal(info.products, 15);
    await assert.rejects(describeAccount({ ...fh.config, token: 'wrong' }), /did not accept the saved access key/);
  } finally { await fh.close(); }
});
