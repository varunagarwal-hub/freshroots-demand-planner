// Vercel build step: publishes only the page files (static/) as the website.
// Data, rules and code stay private; they are only used by the server function (api/index.js).
const fs = require('fs');
const path = require('path');
const src = path.join(__dirname, '..', 'static');
const out = path.join(__dirname, '..', 'public');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(out, f));
console.log('Published page files:', fs.readdirSync(out).join(', '));
