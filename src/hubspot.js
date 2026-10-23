// Sends the draft purchase orders of a run to HubSpot: one Deal per distributor (linked to the
// distributor's Company) with one line item per SKU (linked to the HubSpot Product with that SKU).
// Procurement then moves the deals through their pipeline in HubSpot. Nothing goes to a distributor.
//
// Connection settings (kept secret, in .env or in Vercel): HUBSPOT_ACCESS_TOKEN (a HubSpot service
// key; older accounts: a private app token), and optionally HUBSPOT_PIPELINE_ID and
// HUBSPOT_STAGE_ID for where new deals go.
// Run "node scripts/setup-hubspot.js" once to create them.
const { nowIso } = require('./db');

// The deal property that carries the planner's PO number, so a PO is never created twice.
const PO_PROPERTY = 'freshroots_po_number';

// The permissions (scopes) the service key needs.
const SCOPES = [
  'crm.objects.companies.read', 'crm.objects.deals.read', 'crm.objects.deals.write',
  'crm.objects.line_items.read', 'crm.objects.line_items.write', 'crm.objects.products.read',
  'crm.schemas.deals.read', 'crm.schemas.deals.write',
];

// HubSpot's own association type IDs.
const DEAL_TO_COMPANY_PRIMARY = 5;
const DEAL_TO_LINE_ITEM = 19;

function hubspotConfig(env = process.env) {
  return {
    token: String(env.HUBSPOT_ACCESS_TOKEN || '').trim(),
    pipelineId: String(env.HUBSPOT_PIPELINE_ID || '').trim(),
    stageId: String(env.HUBSPOT_STAGE_ID || '').trim(),
    apiUrl: String(env.HUBSPOT_API_URL || 'https://api.hubapi.com').replace(/\/$/, ''),
    // For links from the planner to the deal in HubSpot.
    portalId: String(env.HUBSPOT_PORTAL_ID || '').trim(),
    uiDomain: String(env.HUBSPOT_UI_DOMAIN || 'app.hubspot.com').trim(),
  };
}
const isConfigured = hs => !!(hs && hs.token);

class HubSpotError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

async function call(hs, method, path, json) {
  for (let attempt = 0; ; attempt++) {
    let res; let data = {};
    try {
      res = await fetch(`${hs.apiUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${hs.token}`, ...(json ? { 'Content-Type': 'application/json' } : {}) },
        body: json ? JSON.stringify(json) : undefined,
      });
      data = await res.json().catch(() => ({}));
    } catch {
      throw new HubSpotError('HubSpot could not be reached. Check the internet connection and try again.');
    }
    // HubSpot allows only a few search requests a second; wait and try again.
    if (res.status === 429 && attempt < 4) { await new Promise(r => setTimeout(r, 1100 * (attempt + 1))); continue; }
    if (res.status === 401) throw new HubSpotError('HubSpot did not accept the saved access key. Run "node scripts/setup-hubspot.js" again to reconnect.');
    if (res.status === 403) throw new HubSpotError(`The HubSpot service key is missing a permission (${data.message || 'forbidden'}). Add the permissions listed in the README and try again.`);
    if (res.status === 404 && method === 'GET') return null;
    if (!res.ok) throw new HubSpotError(`HubSpot refused the request: ${data.message || `error ${res.status}`}`);
    return data;
  }
}

// Every result of a CRM search (HubSpot returns up to 200 per page).
async function searchAll(hs, objectType, filterGroups, properties) {
  const out = [];
  let after;
  for (let page = 0; page < 50; page++) {
    const data = await call(hs, 'POST', `/crm/v3/objects/${objectType}/search`, { filterGroups, properties, limit: 200, ...(after ? { after } : {}) });
    out.push(...(data.results || []));
    after = data.paging?.next?.after;
    if (!after) break;
  }
  return out;
}

const norm = s => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

// Finds the HubSpot Company for each distributor and the Product for each SKU in these PO lines.
// settings.yaml (hubspot: companies / products) can name the record, or give its HubSpot ID.
async function matchRecords(hs, lines, settings = {}) {
  const manualCompanies = Object.fromEntries(Object.entries(settings.companies || {}).map(([k, v]) => [norm(k), String(v).trim()]));
  const manualProducts = Object.fromEntries(Object.entries(settings.products || {}).map(([k, v]) => [norm(k), String(v).trim()]));
  const problems = [];
  const companyFor = new Map();
  const productFor = new Map();

  for (const [partyId, partyName] of new Map(lines.map(l => [l.party_id, l.party_name]))) {
    const manual = manualCompanies[norm(partyId)];
    let found;
    if (manual && /^\d+$/.test(manual)) {
      const c = await call(hs, 'GET', `/crm/v3/objects/companies/${manual}?properties=name`);
      found = c ? [c] : [];
    } else {
      const names = manual ? [manual] : [partyName, partyId];
      found = [];
      for (const name of names) {
        const hits = await searchAll(hs, 'companies', [{ filters: [{ propertyName: 'name', operator: 'EQ', value: name }] }], ['name']);
        found = hits.filter(c => norm(c.properties?.name) === norm(name));
        if (found.length) break;
      }
    }
    if (found.length === 1) companyFor.set(partyId, found[0]);
    else if (!found.length) problems.push(`No company in HubSpot matches distributor ${partyId} (${partyName}). Add the company in HubSpot with that name, or name it under "hubspot: companies" in settings.yaml.`);
    else problems.push(`${found.length} companies in HubSpot are called "${found[0].properties?.name}" (distributor ${partyId}). Put the right company's HubSpot ID under "hubspot: companies" in settings.yaml.`);
  }

  const skus = [...new Map(lines.map(l => [l.sku_id, l.item_name]))];
  const wantedSku = skuId => manualProducts[norm(skuId)] || skuId;
  const products = [];
  for (const group of chunks(skus.map(([id]) => wantedSku(id)), 100)) {
    products.push(...await searchAll(hs, 'products', [{ filters: [{ propertyName: 'hs_sku', operator: 'IN', values: group }] }], ['name', 'hs_sku', 'price', 'hs_cost_of_goods_sold']));
  }
  for (const [skuId, itemName] of skus) {
    const found = products.filter(p => norm(p.properties?.hs_sku) === norm(wantedSku(skuId)));
    if (found.length === 1) productFor.set(skuId, found[0]);
    else if (!found.length) problems.push(`No product in HubSpot has the SKU ${wantedSku(skuId)} (${itemName}). Set that SKU on the product in HubSpot, or name it under "hubspot: products" in settings.yaml.`);
    else problems.push(`${found.length} products in HubSpot have the SKU ${wantedSku(skuId)} (${itemName}). Each SKU must be on one product only.`);
  }
  return { problems, companyFor, productFor };
}

// Makes sure deals have the property that holds the planner's PO number (created once).
async function ensurePoProperty(hs) {
  if (await call(hs, 'GET', `/crm/v3/properties/deals/${PO_PROPERTY}`)) return;
  await call(hs, 'POST', '/crm/v3/properties/deals', {
    name: PO_PROPERTY, label: 'Freshroots PO number', type: 'string', fieldType: 'text', groupName: 'dealinformation',
    description: 'Draft purchase order number from the Freshroots demand planner. Used so a PO is never sent twice.',
  });
}

// Where new deals go: the configured pipeline and stage, or else the default pipeline's first stage.
async function dealPlacement(hs) {
  if (hs.pipelineId && hs.stageId) return { pipeline: hs.pipelineId, dealstage: hs.stageId };
  const data = await call(hs, 'GET', '/crm/v3/pipelines/deals');
  const pipelines = data?.results || [];
  const p = pipelines.find(x => x.id === hs.pipelineId) || pipelines.find(x => x.id === 'default') || pipelines[0];
  if (!p) throw new HubSpotError('HubSpot has no deal pipeline to put the purchase orders in.');
  const stages = [...(p.stages || [])].sort((a, b) => a.displayOrder - b.displayOrder);
  return { pipeline: p.id, dealstage: hs.stageId || stages[0]?.id };
}

// Sends every not-yet-sent PO of the run. Checks all matches first: if anything is missing,
// nothing is sent. A PO already in HubSpot (same PO number) is linked, never created twice.
async function sendRun(db, hs, runId, settings = {}) {
  if (!isConfigured(hs)) throw new HubSpotError('HubSpot is not connected yet. Run "node scripts/setup-hubspot.js" once to connect it (see the README).', 400);
  const lines = await db.all('SELECT * FROM draft_pos WHERE run_id = ? ORDER BY po_number, sku_id', runId);
  if (!lines.length) throw new HubSpotError('Create the purchase orders for this run first.', 409);
  const pending = lines.filter(l => !l.hubspot_deal_id);
  const countPos = ls => new Set(ls.map(l => l.po_number)).size;
  if (!pending.length) return { sent: [], already: countPos(lines), problems: [] };

  const { problems, companyFor, productFor } = await matchRecords(hs, pending, settings);
  if (problems.length) return { sent: [], already: countPos(lines) - countPos(pending), problems };
  await ensurePoProperty(hs);
  const placement = await dealPlacement(hs);

  const byPo = new Map();
  for (const l of pending) { if (!byPo.has(l.po_number)) byPo.set(l.po_number, []); byPo.get(l.po_number).push(l); }
  const sent = [];
  for (const [poNumber, poLines] of byPo) {
    const first = poLines[0];
    const company = companyFor.get(first.party_id);
    // Claim the PO so a second click (or a second person) cannot send it at the same time.
    // While hubspot_deal_id is empty, hubspot_sent_at is the time the send started; a claim older than 5 minutes has failed.
    const claim = await db.run('UPDATE draft_pos SET hubspot_sent_at = ? WHERE run_id = ? AND po_number = ? AND hubspot_deal_id IS NULL AND (hubspot_sent_at IS NULL OR hubspot_sent_at < ?)',
      nowIso(), runId, poNumber, new Date(Date.now() - 5 * 60000).toISOString());
    if (!claim.changes) continue;
    let deal; let created = false;
    try {
      // Already in HubSpot from an earlier attempt? Link it instead of making a second one.
      [deal] = await searchAll(hs, 'deals', [{ filters: [{ propertyName: PO_PROPERTY, operator: 'EQ', value: poNumber }] }], ['dealname']);
      if (!deal) {
        // Line items first, then the deal with its company and line items attached in one step,
        // so a deal never appears in HubSpot without its lines.
        const items = await call(hs, 'POST', '/crm/v3/objects/line_items/batch/create', {
          inputs: poLines.map(l => {
            const p = productFor.get(l.sku_id);
            const props = { hs_product_id: p.id, quantity: String(l.quantity), name: p.properties?.name || l.item_name };
            // A purchase order is at cost: use the product's cost when HubSpot has one.
            if (p.properties?.hs_cost_of_goods_sold) props.price = p.properties.hs_cost_of_goods_sold;
            return { properties: props };
          }),
        });
        const itemIds = (items.results || []).map(r => r.id);
        try {
          deal = await call(hs, 'POST', '/crm/v3/objects/deals', {
            properties: {
              dealname: `${poNumber} · ${first.party_name}`,
              [PO_PROPERTY]: poNumber,
              ...placement,
              closedate: new Date(`${first.po_date}T00:00:00Z`).toISOString(),
              description: `Draft purchase order from the Freshroots demand planner, run ${runId}.`,
            },
            associations: [
              { to: { id: company.id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: DEAL_TO_COMPANY_PRIMARY }] },
              ...itemIds.map(id => ({ to: { id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: DEAL_TO_LINE_ITEM }] })),
            ],
          });
        } catch (e) {
          // Tidy up the unattached line items; they are invisible in HubSpot anyway.
          await call(hs, 'POST', '/crm/v3/objects/line_items/batch/archive', { inputs: itemIds.map(id => ({ id })) }).catch(() => {});
          throw e;
        }
        created = true;
      }
    } catch (e) {
      await db.run('UPDATE draft_pos SET hubspot_sent_at = NULL WHERE run_id = ? AND po_number = ? AND hubspot_deal_id IS NULL', runId, poNumber);
      e.message += sent.length ? ` (${sent.length} purchase order(s) were sent before this; click Send to HubSpot again to send the rest.)` : '';
      throw e;
    }
    await db.run('UPDATE draft_pos SET hubspot_deal_id = ?, hubspot_sent_at = ? WHERE run_id = ? AND po_number = ?', String(deal.id), nowIso(), runId, poNumber);
    sent.push({ po_number: poNumber, deal_id: String(deal.id), company: company.properties?.name, created });
  }
  return { sent, already: countPos(lines) - countPos(pending), problems: [] };
}

module.exports = { SCOPES, PO_PROPERTY, hubspotConfig, isConfigured, sendRun, matchRecords, ensurePoProperty, HubSpotError, call };
