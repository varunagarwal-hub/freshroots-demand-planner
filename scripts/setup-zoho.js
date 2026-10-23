// One-time connection to Zoho Inventory. Run it yourself with:
//   node scripts/setup-zoho.js
// It asks for the Client ID, Client Secret and one-time code from the Zoho API Console, turns
// the code into a lasting connection, lets you pick the Zoho organisation, and saves the
// settings in .env (this computer) and, if this folder is linked, in Vercel. Nothing is printed.
const { REGIONS, SCOPES, zohoConfig } = require('../src/zoho');
const { vercelLinked, ask, askHidden, vercel, setVar, writeLocalEnv } = require('./secrets-helpers');

// Exchanges the one-time code from the Zoho API Console for a lasting refresh token.
async function exchangeCode(z, clientId, clientSecret, code) {
  const body = new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, code });
  const res = await fetch(`${z.accountsUrl}/oauth/v2/token`, { method: 'POST', body });
  const data = await res.json().catch(() => ({}));
  if (!data.refresh_token) {
    const why = data.error === 'invalid_code'
      ? 'The code was not accepted. Codes last only a few minutes and work once: generate a new one and run this again.'
      : data.error === 'invalid_client'
        ? 'The Client ID or Client Secret is not right, or they belong to another Zoho region.'
        : `Zoho said: ${data.error || `error ${res.status}`}.`;
    throw new Error(why);
  }
  return data;
}

async function listOrgs(z, accessToken) {
  const res = await fetch(`${z.apiUrl}/inventory/v1/organizations`, { headers: { Authorization: `Zoho-oauthtoken ${accessToken}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.code) throw new Error(`Zoho Inventory did not list your organisations (${data.message || res.status}). Check that the scopes were pasted in full.`);
  return data.organizations || [];
}

async function main() {
  console.log('\nFreshroots Demand Planner – connect Zoho Inventory\n');
  const regionIn = (await ask(`Zoho region (${Object.keys(REGIONS).join(', ')}) [in]: `)).toLowerCase() || 'in';
  if (!REGIONS[regionIn]) { console.log('Unknown region.'); process.exit(1); }
  const z = zohoConfig({ ...process.env, ZOHO_REGION: regionIn });
  const consoleUrl = z.accountsUrl.replace('accounts.', 'api-console.');

  console.log(`
1. Sign in to ${consoleUrl} as a Zoho Inventory admin.
2. Click "Add Client" (or "GET STARTED"), choose "Self Client", then "Create".
3. On the "Client Secret" tab, copy the Client ID and the Client Secret.
4. On the "Generate Code" tab paste this in "Scope":
     ${SCOPES}
   Time duration: 10 minutes. Description: Freshroots planner. Click "Create",
   choose your Zoho Inventory organisation if asked, and copy the code.
`);
  const clientId = await ask('Client ID: ');
  const clientSecret = await askHidden('Client Secret: ');
  const code = await askHidden('One-time code: ');
  if (!clientId || !clientSecret || !code) { console.log('All three are needed.'); process.exit(1); }

  let tokens;
  try { tokens = await exchangeCode(z, clientId, clientSecret, code); } catch (e) { console.log(`\n✖ ${e.message}`); process.exit(1); }
  console.log('✔ Connected to Zoho.');

  const orgs = await listOrgs(z, tokens.access_token);
  if (!orgs.length) { console.log('✖ No Zoho Inventory organisation was found for this account.'); process.exit(1); }
  let org = orgs[0];
  if (orgs.length > 1) {
    orgs.forEach((o, i) => console.log(`  ${i + 1}. ${o.name} (${o.organization_id})`));
    const pick = Number(await ask(`Which organisation? [1-${orgs.length}]: `));
    org = orgs[pick - 1];
    if (!org) { console.log('No organisation chosen.'); process.exit(1); }
  }
  console.log(`✔ Organisation: ${org.name}`);

  const values = {
    ZOHO_REGION: regionIn,
    ZOHO_CLIENT_ID: clientId,
    ZOHO_CLIENT_SECRET: clientSecret,
    ZOHO_REFRESH_TOKEN: tokens.refresh_token,
    ZOHO_ORG_ID: String(org.organization_id),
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
        console.log(r.status === 0 ? '✔ The online version now has Zoho connected.' : '✖ The redeploy did not finish. Run "npx vercel deploy --prod" to try again.');
      } else console.log('Some settings could not be saved (see above). Check that you are logged in to Vercel, then run this again.');
    }
  }
  console.log('\nDone. On the Purchase orders page, "Send to Zoho" now creates the orders in Zoho Inventory as drafts.');
}

if (require.main === module) main();
module.exports = { exchangeCode, listOrgs };
