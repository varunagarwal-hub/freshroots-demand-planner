// "Send to Zoho": draft POs are created in Zoho Inventory, matched by vendor name and SKU,
// never twice, and nothing is sent when a record cannot be matched. Uses a fake Zoho server.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const h = require('./helpers');
const zoho = require('../src/zoho');
const { exchangeCode } = require('../scripts/setup-zoho');

const ORG = '60012345';
const TOKEN = 'fake-access-token';

// A small stand-in for Zoho's accounts and Inventory APIs (lists come back 2 per page).
async function fakeZoho() {
  const z = {
    tokenCalls: 0, created: [], failVendor: null, expireNext: false,
    vendors: [
      { contact_id: 'v1', contact_name: 'NutriFlow Distributors', contact_type: 'vendor' },
      { contact_id: 'v2', contact_name: 'GrainPath Logistics', contact_type: 'vendor' },
      { contact_id: 'v4', contact_name: 'Meridian Trade', company_name: 'Meridian Trade Co.', contact_type: 'vendor' },
    ],
    items: Array.from({ length: 15 }, (_, i) => ({ item_id: `i${i + 1}`, sku: `SKU${String(i + 1).padStart(3, '0')}`, purchase_rate: 10 + i })),
    pos: [],
  };
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.post('/oauth/v2/token', (req, res) => {
    const b = req.body;
    if (b.grant_type === 'authorization_code') {
      if (b.code !== 'good-code') return res.json({ error: 'invalid_code' });
      return res.json({ access_token: TOKEN, refresh_token: 'fake-refresh', expires_in: 3600 });
    }
    z.tokenCalls++;
    if (b.refresh_token !== 'fake-refresh' || b.client_secret !== 'secret') return res.json({ error: 'invalid_code' });
    res.json({ access_token: TOKEN, expires_in: 3600 });
  });
  app.use('/inventory/v1', (req, res, next) => {
    if (z.expireNext) { z.expireNext = false; return res.status(401).json({ code: 57, message: 'Token expired' }); }
    if (req.headers.authorization !== `Zoho-oauthtoken ${TOKEN}`) return res.status(401).json({ code: 57, message: 'Not authorised' });
    if (req.path !== '/organizations' && req.query.organization_id !== ORG) return res.status(400).json({ code: 6041, message: 'Wrong organisation' });
    next();
  });
  const page = (list, req, key) => {
    const p = Number(req.query.page || 1);
    return { code: 0, [key]: list.slice((p - 1) * 2, p * 2), page_context: { page: p, has_more_page: p * 2 < list.length } };
  };
  app.get('/inventory/v1/organizations', (req, res) => res.json({ code: 0, organizations: [{ organization_id: ORG, name: 'Freshroots Foods' }] }));
  app.get('/inventory/v1/contacts', (req, res) => res.json(page(z.vendors.filter(v => v.contact_type === req.query.contact_type), req, 'contacts')));
  app.get('/inventory/v1/items', (req, res) => res.json(page(z.items, req, 'items')));
  app.get('/inventory/v1/purchaseorders', (req, res) => res.json({ code: 0, purchaseorders: z.pos.filter(p => p.reference_number.includes(req.query.search_text || '')) }));
  app.post('/inventory/v1/purchaseorders', (req, res) => {
    if (req.body.vendor_id === z.failVendor) return res.status(400).json({ code: 1001, message: 'Vendor is inactive' });
    const po = { ...req.body, purchaseorder_id: `po${z.pos.length + 1}`, purchaseorder_number: `PO-${String(z.pos.length + 1).padStart(5, '0')}`, status: 'draft' };
    z.pos.push(po);
    z.created.push(po);
    res.status(201).json({ code: 0, message: 'The purchase order has been created.', purchaseorder: po });
  });
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const url = `http://127.0.0.1:${server.address().port}`;
  z.config = zoho.zohoConfig({ ZOHO_CLIENT_ID: 'id', ZOHO_CLIENT_SECRET: 'secret', ZOHO_REFRESH_TOKEN: 'fake-refresh', ZOHO_ORG_ID: ORG, ZOHO_ACCOUNTS_URL: url, ZOHO_API_URL: url });
  z.close = () => new Promise(r => server.close(r));
  return z;
}

// A run with every line approved and its draft POs created.
async function runWithPOs(ctx, srv) {
  const runId = (await srv.call('POST', '/api/runs', { wait: true })).data.run_id;
  await srv.call('POST', `/api/runs/${runId}/approve-all`);
  const res = await srv.call('POST', `/api/runs/${runId}/draft-pos`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return runId;
}

test('without a Zoho connection, Send to Zoho explains how to connect and the CSV still works', async () => {
  const ctx = await h.setup();
  ctx.cfg.zoho = zoho.zohoConfig({});
  const srv = await h.startServer(ctx);
  try {
    assert.equal((await srv.call('GET', '/api/state')).data.zoho_connected, false);
    const runId = await runWithPOs(ctx, srv);
    const res = await srv.call('POST', `/api/runs/${runId}/zoho`);
    assert.equal(res.status, 400);
    assert.match(res.data.error, /not connected.*setup-zoho/);
    assert.equal((await srv.call('GET', `/api/runs/${runId}/draft-pos.csv`)).status, 200);
  } finally { await srv.close(); }
});

test('POs are created in Zoho as drafts with the right vendor, items and quantities, and never twice', async () => {
  const fz = await fakeZoho();
  zoho._tokens.clear();
  const ctx = await h.setup();
  ctx.cfg.zoho = fz.config;
  const srv = await h.startServer(ctx);
  try {
    assert.equal((await srv.call('GET', '/api/state')).data.zoho_connected, true);
    const runId = await runWithPOs(ctx, srv);
    const lines = (await srv.call('GET', `/api/runs/${runId}/draft-pos`)).data;
    const poNumbers = [...new Set(lines.map(l => l.po_number))];

    const res = await srv.call('POST', `/api/runs/${runId}/zoho`);
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.deepEqual(res.data.problems, []);
    assert.equal(res.data.sent.length, poNumbers.length);
    assert.equal(fz.created.length, poNumbers.length);
    assert.equal(fz.tokenCalls, 1, 'the access token is reused');

    const vendorOf = { DIST001: 'v1', DIST002: 'v2', DIST004: 'v4' }; // DIST004 matched by company name
    for (const po of fz.created) {
      const mine = lines.filter(l => l.po_number === po.reference_number);
      assert.ok(mine.length, `reference ${po.reference_number} is one of ours`);
      assert.equal(po.vendor_id, vendorOf[mine[0].party_id]);
      assert.equal(po.date, mine[0].po_date);
      assert.deepEqual(po.line_items.map(li => [li.item_id, li.quantity]).sort(), mine.map(l => [`i${Number(l.sku_id.slice(3))}`, l.quantity]).sort());
      assert.ok(po.line_items.every(li => typeof li.rate === 'number'));
    }

    // Saved, shown, and not sent again.
    const after = (await srv.call('GET', `/api/runs/${runId}/draft-pos`)).data;
    assert.ok(after.every(l => l.zoho_po_id && /^PO-\d+$/.test(l.zoho_po_number)));
    const again = await srv.call('POST', `/api/runs/${runId}/zoho`);
    assert.deepEqual(again.data.sent, []);
    assert.equal(again.data.already, poNumbers.length);
    assert.equal(fz.created.length, poNumbers.length);

    // If our record of a send was lost, the PO already in Zoho is linked, not created again.
    await ctx.db.run('UPDATE draft_pos SET zoho_po_id = NULL, zoho_po_number = NULL, zoho_sent_at = NULL WHERE run_id = ?', runId);
    const relink = await srv.call('POST', `/api/runs/${runId}/zoho`);
    assert.equal(relink.data.sent.length, poNumbers.length);
    assert.ok(relink.data.sent.every(s => s.created === false));
    assert.equal(fz.created.length, poNumbers.length);
  } finally { await srv.close(); await fz.close(); }
});

test('nothing is sent when a distributor or SKU has no match in Zoho; settings.yaml can name them', async () => {
  const fz = await fakeZoho();
  zoho._tokens.clear();
  fz.vendors[0].contact_name = 'NutriFlow Distributors Pvt Ltd'; // name differs from distributor_master.csv
  fz.items[10].sku = 'FR-BREAD-400'; // SKU011 has another code in Zoho
  const ctx = await h.setup();
  ctx.cfg.zoho = fz.config;
  const srv = await h.startServer(ctx);
  try {
    const runId = await runWithPOs(ctx, srv);
    const res = await srv.call('POST', `/api/runs/${runId}/zoho`);
    assert.equal(res.status, 200);
    assert.equal(res.data.problems.length, 2, JSON.stringify(res.data.problems));
    assert.match(res.data.problems.join(' '), /DIST001 \(NutriFlow Distributors\)/);
    assert.match(res.data.problems.join(' '), /SKU SKU011/);
    assert.equal(fz.created.length, 0, 'nothing sent');
    assert.equal((await ctx.db.get('SELECT COUNT(*) AS n FROM draft_pos WHERE zoho_po_id IS NOT NULL')).n, 0);

    // Name them by hand in settings.yaml, then it goes through.
    const fs = require('fs');
    fs.appendFileSync(ctx.cfg.settingsPath, '');
    const text = fs.readFileSync(ctx.cfg.settingsPath, 'utf8')
      .replace('  vendors: {}', '  vendors:\n    DIST001: "NutriFlow Distributors Pvt Ltd"')
      .replace('  items: {}', '  items:\n    SKU011: "FR-BREAD-400"');
    fs.writeFileSync(ctx.cfg.settingsPath, text);
    const ok = await srv.call('POST', `/api/runs/${runId}/zoho`);
    assert.deepEqual(ok.data.problems, []);
    assert.ok(ok.data.sent.length >= 1);
    assert.ok(fz.created.some(p => p.vendor_id === 'v1'));
  } finally { await srv.close(); await fz.close(); }
});

test('a Zoho refusal part-way keeps what was sent and lets the rest be sent again; expired tokens are renewed', async () => {
  const fz = await fakeZoho();
  zoho._tokens.clear();
  fz.failVendor = 'v2';
  const ctx = await h.setup();
  ctx.cfg.zoho = fz.config;
  const srv = await h.startServer(ctx);
  try {
    const runId = await runWithPOs(ctx, srv);
    const total = (await ctx.db.get('SELECT COUNT(DISTINCT po_number) AS n FROM draft_pos WHERE run_id = ?', runId)).n;
    const res = await srv.call('POST', `/api/runs/${runId}/zoho`);
    assert.equal(res.status, 502);
    assert.match(res.data.error, /Zoho refused the request: Vendor is inactive/);
    assert.match(res.data.error, /were sent before this/);
    const sentBefore = fz.created.length;
    assert.ok(sentBefore >= 1);
    assert.equal((await ctx.db.get("SELECT COUNT(*) AS n FROM draft_pos WHERE zoho_po_id IS NULL AND zoho_sent_at IS NOT NULL")).n, 0, 'failed claim released');

    fz.failVendor = null;
    fz.expireNext = true;
    const again = await srv.call('POST', `/api/runs/${runId}/zoho`);
    assert.equal(again.status, 200, JSON.stringify(again.data));
    assert.equal(fz.created.length, total);
    assert.equal(fz.tokenCalls, 2, 'one renewal after the 401');
  } finally { await srv.close(); await fz.close(); }
});

test('the setup script turns the one-time code into a lasting connection, and explains a bad code', async () => {
  const fz = await fakeZoho();
  try {
    const t = await exchangeCode(fz.config, 'id', 'secret', 'good-code');
    assert.equal(t.refresh_token, 'fake-refresh');
    await assert.rejects(exchangeCode(fz.config, 'id', 'secret', 'old-code'), /Codes last only a few minutes/);
  } finally { await fz.close(); }
});
