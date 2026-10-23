// Shared by the setup scripts: hidden typing, reading the private .env files, and saving
// settings in the linked Vercel project.
const fs = require('fs');
const path = require('path');
const util = require('util');
const readline = require('readline');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const readEnv = f => (fs.existsSync(path.join(root, f)) ? util.parseEnv(fs.readFileSync(path.join(root, f), 'utf8')) : {});
const vercelLinked = () => fs.existsSync(path.join(root, '.vercel', 'project.json'));

function ask(question) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, a => { rl.close(); resolve(a.trim()); });
  });
}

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
    rl.question(question, a => { rl.close(); process.stdout.write('\n'); resolve(a.trim()); });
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

// Sets (or replaces) these keys in the local .env file, keeping every other line as it is.
function writeLocalEnv(values) {
  const file = path.join(root, '.env');
  const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : [];
  const keys = Object.keys(values);
  const kept = lines.filter(l => !keys.some(k => l.startsWith(k + '=')));
  while (kept.length && kept[kept.length - 1] === '') kept.pop();
  fs.writeFileSync(file, [...kept, ...keys.map(k => `${k}=${values[k]}`), ''].join('\n'));
}

module.exports = { root, readEnv, vercelLinked, ask, askHidden, vercel, setVar, writeLocalEnv };
