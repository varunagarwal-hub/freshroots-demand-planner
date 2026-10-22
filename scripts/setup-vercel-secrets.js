// One-time setup of the Vercel version's secret settings. Run it yourself with:
//   node scripts/setup-vercel-secrets.js
// It reads your Gemini key from .env and the database address from .env.vercel, asks you to
// choose the app password, makes a random secret for the schedule, and saves all of them in
// your Vercel project (Settings > Environment Variables). Nothing is printed or uploaded elsewhere.
const fs = require('fs');
const path = require('path');
const util = require('util');
const crypto = require('crypto');
const readline = require('readline');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const readEnv = f => (fs.existsSync(path.join(root, f)) ? util.parseEnv(fs.readFileSync(path.join(root, f), 'utf8')) : {});

function askHidden(question) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    // Show the question as it is, and every typed character as "*" (readline sometimes
    // redraws the question and the typed text together, so mask only what follows it).
    const mask = t => t.replace(/[^\r\n]/g, '*');
    rl._writeToOutput = (s) => {
      const at = s.indexOf(question);
      rl.output.write(at === -1 ? mask(s) : s.slice(0, at + question.length) + mask(s.slice(at + question.length)));
    };
    rl.question(question, a => { rl.close(); process.stdout.write('\n'); resolve(a); });
  });
}

function vercel(args, input) {
  return spawnSync('npx', ['--yes', 'vercel@latest', ...args], { cwd: root, input, encoding: 'utf8', shell: process.platform === 'win32' });
}

function setVar(name, value) {
  vercel(['env', 'rm', name, 'production', '--yes']); // ignore "not found"
  const r = vercel(['env', 'add', name, 'production'], value);
  if (r.status !== 0) { console.log(`  ✖ ${name}: ${(r.stderr || r.stdout || '').trim().split('\n').pop()}`); return false; }
  console.log(`  ✔ ${name} saved`);
  return true;
}

(async () => {
  console.log('\nFreshroots Demand Planner – Vercel secret settings\n');
  if (!fs.existsSync(path.join(root, '.vercel', 'project.json'))) {
    console.log('This folder is not linked to a Vercel project yet. Ask for "vercel link" to be run first.');
    process.exit(1);
  }
  const env = readEnv('.env');
  const cloud = readEnv('.env.vercel');
  if (!cloud.DATABASE_URL) { console.log('The database address (DATABASE_URL in .env.vercel) is missing.'); process.exit(1); }
  if (!env.GEMINI_API_KEY) console.log('Note: no Gemini key in .env, so the online app will run on the rule checker only.\n');

  let pw = '';
  for (;;) {
    pw = await askHidden('Choose the app password (at least 10 characters): ');
    if (pw.length < 10) { console.log('  Too short, please try again.'); continue; }
    const again = await askHidden('Type it again: ');
    if (again !== pw) { console.log('  The two did not match, please try again.'); continue; }
    break;
  }

  console.log('\nSaving to Vercel (this takes about a minute)...');
  let ok = true;
  ok = setVar('DATABASE_URL', cloud.DATABASE_URL) && ok;
  ok = setVar('APP_PASSWORD', pw) && ok;
  ok = setVar('CRON_SECRET', crypto.randomBytes(24).toString('hex')) && ok;
  if (env.GEMINI_API_KEY) ok = setVar('GEMINI_API_KEY', env.GEMINI_API_KEY) && ok;
  ok = setVar('GEMINI_MODEL', env.GEMINI_MODEL || 'gemini-flash-latest') && ok;
  console.log(ok
    ? '\nDone. The settings take effect at the next deployment. Share the password with Raghav in person or by phone, not by email.'
    : '\nSome settings could not be saved (see above). Check that you are logged in to Vercel, then run this again.');
})();
