// One-time connection to HubSpot. Run it yourself with:
//   node scripts/setup-hubspot.js
// It asks for a HubSpot service key (older accounts: a private app's access token), checks it,
// lets you choose the deal pipeline and stage for new purchase orders, and saves the settings
// in .env (this computer) and, if this folder is linked, in Vercel. The key is never printed.
const { SCOPES, hubspotConfig, ensurePoProperty, call } = require('../src/hubspot');
const { vercelLinked, ask, askHidden, vercel, setVar, writeLocalEnv } = require('./secrets-helpers');

// Checks the key and returns what the connection can see: account, pipelines, record counts.
async function describe(hs) {
  const account = await call(hs, 'GET', '/account-info/v3/details').catch(() => null);
  const pipelines = (await call(hs, 'GET', '/crm/v3/pipelines/deals'))?.results || [];
  const total = async type => (await call(hs, 'POST', `/crm/v3/objects/${type}/search`, { filterGroups: [], limit: 1 })).total ?? 0;
  return { account, pipelines, companies: await total('companies'), products: await total('products') };
}

// Pressing Enter picks the item whose name mentions "purchase order", else the first.
async function choose(label, items, show) {
  if (items.length === 1) return items[0];
  const suggested = Math.max(0, items.findIndex(x => /purchase order/i.test(show(x)))) + 1;
  items.forEach((x, i) => console.log(`  ${i + 1}. ${show(x)}${i + 1 === suggested ? '   <- suggested' : ''}`));
  const pick = Number(await ask(`${label} [1-${items.length}, Enter for ${suggested}]: `) || suggested);
  return items[pick - 1] || items[suggested - 1];
}

async function main() {
  console.log(`
Freshroots Demand Planner – connect HubSpot

1. In HubSpot (as a super admin) go to Development > Keys > Service Keys and create a key
   called "Freshroots planner" (older accounts: Settings > Integrations > Private Apps).
2. Give it these scopes:
     ${SCOPES.join('\n     ')}
3. Create it, then open "Freshroots planner" on the Service Keys page and copy the key.
`);
  const token = await askHidden('Service key: ');
  if (!token) { console.log('No key entered.'); process.exit(1); }
  const hs = hubspotConfig({ ...process.env, HUBSPOT_ACCESS_TOKEN: token });

  let info;
  try { info = await describe(hs); } catch (e) { console.log(`\n✖ ${e.message}`); process.exit(1); }
  console.log(`✔ Connected${info.account ? ` to HubSpot account ${info.account.portalId}` : ''}: ${info.companies} companies, ${info.products} products.`);
  if (!info.products) console.log('  Note: no products found. Add your SKUs as Products (with the SKU field set) before sending orders.');
  if (!info.pipelines.length) { console.log('✖ No deal pipeline found in HubSpot.'); process.exit(1); }

  console.log('\nWhich deal pipeline should the purchase orders go into?');
  const pipeline = await choose('Pipeline', info.pipelines, p => p.label);
  const stages = [...(pipeline.stages || [])].sort((a, b) => a.displayOrder - b.displayOrder);
  console.log(`\nWhich stage of "${pipeline.label}" should new purchase orders start in?`);
  const stage = await choose('Stage', stages, s => s.label);
  console.log(`✔ New purchase orders go to ${pipeline.label} > ${stage.label}.`);

  try { await ensurePoProperty(hs); console.log('✔ Deal property "Freshroots PO number" is ready.'); } catch (e) { console.log(`✖ ${e.message}`); process.exit(1); }

  const values = {
    HUBSPOT_ACCESS_TOKEN: token,
    HUBSPOT_PIPELINE_ID: pipeline.id,
    HUBSPOT_STAGE_ID: stage.id,
    ...(info.account ? { HUBSPOT_PORTAL_ID: String(info.account.portalId), HUBSPOT_UI_DOMAIN: info.account.uiDomain || 'app.hubspot.com' } : {}),
  };
  writeLocalEnv(values);
  console.log('✔ Saved for the version on this computer (.env).');

  if (vercelLinked()) {
    const yes = (await ask('Also save for the online version and redeploy it? [Y/n]: ')).toLowerCase() !== 'n';
    if (yes) {
      console.log('Saving to Vercel (about a minute)...');
      let ok = true;
      for (const [k, v] of Object.entries(values)) ok = setVar(k, v) && ok;
      if (ok) {
        console.log('Redeploying...');
        const r = vercel(['deploy', '--prod', '--yes']);
        console.log(r.status === 0 ? '✔ The online version now has HubSpot connected.' : '✖ The redeploy did not finish. Run "npx vercel deploy --prod" to try again.');
      } else console.log('Some settings could not be saved (see above). Check that you are logged in to Vercel, then run this again.');
    }
  }
  console.log('\nDone. On the Purchase orders page, "Send to HubSpot" now creates a deal per purchase order.');
}

if (require.main === module) main();
module.exports = { describe };
