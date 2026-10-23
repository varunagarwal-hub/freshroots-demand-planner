// Sends the draft purchase orders of a run to Zoho Inventory, where they arrive as drafts
// for procurement to check and issue. Nothing is sent to a distributor from here.
//
// Connection settings (kept secret, in .env or in Vercel): ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET,
// ZOHO_REFRESH_TOKEN, ZOHO_ORG_ID and ZOHO_REGION (in, com, eu, com.au or jp; India is "in").
// Run "node scripts/setup-zoho.js" once to create them.
const { nowIso } = require('./db');

const REGIONS = {
  in: ['https://accounts.zoho.in', 'https://www.zohoapis.in'],
  com: ['https://accounts.zoho.com', 'https://www.zohoapis.com'],
  eu: ['https://accounts.zoho.eu', 'https://www.zohoapis.eu'],
  'com.au': ['https://accounts.zoho.com.au', 'https://www.zohoapis.com.au'],
  jp: ['https://accounts.zoho.jp', 'https://www.zohoapis.jp'],
};

// The scopes the connection needs: read vendors, items and organisations; create purchase orders.
const SCOPES = 'ZohoInventory.purchaseorders.CREATE,ZohoInventory.purchaseorders.READ,ZohoInventory.contacts.READ,ZohoInventory.items.READ,ZohoInventory.settings.READ';

function zohoConfig(env = process.env) {
  const region = String(env.ZOHO_REGION || 'in').trim().toLowerCase();
  const [accountsUrl, apiUrl] = REGIONS[region] || REGIONS.in;
  return {
    clientId: String(env.ZOHO_CLIENT_ID || '').trim(),
    clientSecret: String(env.ZOHO_CLIENT_SECRET || '').trim(),
    refreshToken: String(env.ZOHO_REFRESH_TOKEN || '').trim(),
    orgId: String(env.ZOHO_ORG_ID || '').trim(),
    region,
    accountsUrl: String(env.ZOHO_ACCOUNTS_URL || accountsUrl).replace(/\/$/, ''),
    apiUrl: String(env.ZOHO_API_URL || apiUrl).replace(/\/$/, ''),
  };
}
const isConfigured = z => !!(z && z.clientId && z.clientSecret && z.refreshToken && z.orgId);

class ZohoError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

// Access tokens last an hour; keep one per connection so Zoho is not asked for a new one each time
// (Zoho limits how often it hands them out). Requests made at the same moment share one request.
const tokens = new Map();

function accessToken(z) {
  const key = `${z.accountsUrl}|${z.clientId}|${z.refreshToken}`;
  const cached = tokens.get(key);
  if (cached && (cached.pending || cached.until > Date.now())) return cached.pending || Promise.resolve(cached.token);
  const pending = newAccessToken(z).then(
    (t) => { tokens.set(key, t); return t.token; },
    (e) => { tokens.delete(key); throw e; },
  );
  tokens.set(key, { pending });
  return pending;
}

async function newAccessToken(z) {
  const body = new URLSearchParams({ grant_type: 'refresh_token', client_id: z.clientId, client_secret: z.clientSecret, refresh_token: z.refreshToken });
  let res; let data = {};
  try {
    res = await fetch(`${z.accountsUrl}/oauth/v2/token`, { method: 'POST', body });
    data = await res.json().catch(() => ({}));
  } catch {
    throw new ZohoError('Zoho could not be reached. Check the internet connection and try again.');
  }
  if (!res.ok || !data.access_token) {
    throw new ZohoError(`Zoho did not accept the saved connection (${data.error || res.status}). Run "node scripts/setup-zoho.js" again to reconnect.`);
  }
  return { token: data.access_token, until: Date.now() + Math.max(60, (Number(data.expires_in) || 3600) - 120) * 1000 };
}

async function call(z, method, path, { query = {}, json } = {}) {
  const qs = new URLSearchParams({ organization_id: z.orgId, ...query });
  const url = `${z.apiUrl}/inventory/v1/${path}?${qs}`;
  for (let attempt = 0; ; attempt++) {
    const token = await accessToken(z);
    let res; let data = {};
    try {
      res = await fetch(url, {
        method,
        headers: { Authorization: `Zoho-oauthtoken ${token}`, ...(json ? { 'Content-Type': 'application/json' } : {}) },
        body: json ? JSON.stringify(json) : undefined,
      });
      data = await res.json().catch(() => ({}));
    } catch {
      throw new ZohoError('Zoho could not be reached. Check the internet connection and try again.');
    }
    if (res.status === 401 && attempt === 0) { tokens.clear(); continue; } // token expired early: get a new one once
    if (res.status === 429 && attempt < 2) { await new Promise(r => setTimeout(r, 2000 * (attempt + 1))); continue; }
    if (!res.ok || (data.code !== undefined && data.code !== 0)) {
      throw new ZohoError(`Zoho refused the request: ${data.message || `error ${res.status}`}`);
    }
    return data;
  }
}

// Every page of a Zoho list (200 per page).
async function listAll(z, path, key, query = {}) {
  const out = [];
  for (let page = 1; page <= 50; page++) {
    const data = await call(z, 'GET', path, { query: { ...query, page, per_page: 200 } });
    out.push(...(data[key] || []));
    if (!data.page_context?.has_more_page) break;
  }
  return out;
}

const norm = s => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

// Finds the Zoho vendor for each distributor and the Zoho item for each SKU in these PO lines.
// settings.yaml (zoho: vendors / items) can name the Zoho record by hand when names differ.
async function matchRecords(z, lines, settings = {}) {
  const manualVendors = Object.fromEntries(Object.entries(settings.vendors || {}).map(([k, v]) => [norm(k), norm(v)]));
  const manualItems = Object.fromEntries(Object.entries(settings.items || {}).map(([k, v]) => [norm(k), norm(v)]));
  const [vendors, items] = await Promise.all([
    listAll(z, 'contacts', 'contacts', { contact_type: 'vendor' }),
    listAll(z, 'items', 'items'),
  ]);
  const problems = [];
  const vendorFor = new Map();
  const itemFor = new Map();

  for (const [partyId, partyName] of new Map(lines.map(l => [l.party_id, l.party_name]))) {
    const wanted = manualVendors[norm(partyId)] ? [manualVendors[norm(partyId)]] : [norm(partyName), norm(partyId)];
    const names = v => [v.contact_name, v.company_name, v.vendor_name, v.contact_id].map(norm);
    let found = [];
    for (const w of wanted) { found = vendors.filter(v => names(v).includes(w)); if (found.length) break; }
    if (found.length === 1) vendorFor.set(partyId, found[0]);
    else if (!found.length) problems.push(`No vendor in Zoho matches distributor ${partyId} (${partyName}). Add the vendor in Zoho with that name, or name it under "zoho: vendors" in settings.yaml.`);
    else problems.push(`${found.length} vendors in Zoho match distributor ${partyId} (${partyName}). Name the right one under "zoho: vendors" in settings.yaml.`);
  }
  for (const [skuId, itemName] of new Map(lines.map(l => [l.sku_id, l.item_name]))) {
    const wanted = manualItems[norm(skuId)] || norm(skuId);
    const found = items.filter(i => norm(i.sku) === wanted || norm(i.item_id) === wanted);
    if (found.length === 1) itemFor.set(skuId, found[0]);
    else if (!found.length) problems.push(`No item in Zoho has the SKU ${manualItems[norm(skuId)] || skuId} (${itemName}). Set that SKU on the item in Zoho, or name it under "zoho: items" in settings.yaml.`);
    else problems.push(`${found.length} items in Zoho have the SKU ${wanted} (${itemName}). Each SKU must be on one item only.`);
  }
  return { problems, vendorFor, itemFor };
}

// Sends every not-yet-sent PO of the run. Checks all matches first: if anything is missing,
// nothing is sent. A PO already in Zoho (same reference number) is linked, never created twice.
async function sendRun(db, z, runId, settings = {}) {
  if (!isConfigured(z)) throw new ZohoError('Zoho is not connected yet. Run "node scripts/setup-zoho.js" once to connect it (see the README).', 400);
  const lines = await db.all('SELECT * FROM draft_pos WHERE run_id = ? ORDER BY po_number, sku_id', runId);
  if (!lines.length) throw new ZohoError('Create the purchase orders for this run first.', 409);
  const pending = lines.filter(l => !l.zoho_po_id);
  if (!pending.length) return { sent: [], already: countPos(lines), problems: [] };

  const { problems, vendorFor, itemFor } = await matchRecords(z, pending, settings);
  if (problems.length) return { sent: [], already: countPos(lines) - countPos(pending), problems };

  const byPo = new Map();
  for (const l of pending) { if (!byPo.has(l.po_number)) byPo.set(l.po_number, []); byPo.get(l.po_number).push(l); }
  const sent = [];
  for (const [poNumber, poLines] of byPo) {
    const first = poLines[0];
    const vendor = vendorFor.get(first.party_id);
    // Claim the PO so a second click (or a second person) cannot send it at the same time.
    // While zoho_po_id is empty, zoho_sent_at is the time the send started; a claim older than 5 minutes has failed.
    const started = nowIso();
    const claim = await db.run('UPDATE draft_pos SET zoho_sent_at = ? WHERE run_id = ? AND po_number = ? AND zoho_po_id IS NULL AND (zoho_sent_at IS NULL OR zoho_sent_at < ?)',
      started, runId, poNumber, new Date(Date.now() - 5 * 60000).toISOString());
    if (!claim.changes) continue;
    let po; let created = false;
    try {
      // Already in Zoho from an earlier attempt? Link it instead of making a second one.
      const existing = (await call(z, 'GET', 'purchaseorders', { query: { search_text: poNumber } })).purchaseorders || [];
      po = existing.find(p => p.reference_number === poNumber && String(p.vendor_id) === String(vendor.contact_id));
      if (!po) {
        const data = await call(z, 'POST', 'purchaseorders', {
          json: {
            vendor_id: vendor.contact_id,
            reference_number: poNumber,
            date: first.po_date,
            notes: `Draft from the Freshroots demand planner, run ${runId}.`,
            line_items: poLines.map(l => {
              const item = itemFor.get(l.sku_id);
              const line = { item_id: item.item_id, quantity: Number(l.quantity) };
              if (item.purchase_rate !== undefined && item.purchase_rate !== null && item.purchase_rate !== '') line.rate = Number(item.purchase_rate);
              return line;
            }),
          },
        });
        po = data.purchaseorder;
        created = true;
      }
    } catch (e) {
      await db.run('UPDATE draft_pos SET zoho_sent_at = NULL WHERE run_id = ? AND po_number = ? AND zoho_po_id IS NULL', runId, poNumber);
      e.message += sent.length ? ` (${sent.length} purchase order(s) were sent before this; click Send to Zoho again to send the rest.)` : '';
      throw e;
    }
    await db.run('UPDATE draft_pos SET zoho_po_id = ?, zoho_po_number = ?, zoho_sent_at = ? WHERE run_id = ? AND po_number = ?',
      String(po.purchaseorder_id), po.purchaseorder_number || null, nowIso(), runId, poNumber);
    sent.push({ po_number: poNumber, zoho_po_number: po.purchaseorder_number, vendor: vendor.contact_name, created });
  }
  return { sent, already: countPos(lines) - countPos(pending), problems: [] };
}

const countPos = lines => new Set(lines.map(l => l.po_number)).size;

module.exports = { REGIONS, SCOPES, zohoConfig, isConfigured, sendRun, matchRecords, ZohoError, accessToken, call, _tokens: tokens };
