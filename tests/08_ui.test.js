// Acceptance test 8 (automated part): the pages follow the design rules.
// Motion is capped at 400ms and switches off with "reduce motion"; keyboard review works.
// (A visual check in a real browser was also done by hand.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');

const read = f => fs.readFileSync(path.join(h.ROOT, 'static', f), 'utf8');

test('uses only the allowed free libraries from a CDN, with no build step', () => {
  const html = read('index.html');
  assert.match(html, /cdnjs\.cloudflare\.com\/ajax\/libs\/gsap\/3\.12\.5\/gsap\.min\.js/);
  assert.match(html, /cdn\.jsdelivr\.net\/npm\/chart\.js@4\.4\.1/);
  // Free Google Fonts: Geist for text, Geist Mono for figures, Instrument Serif for headings.
  assert.match(html, /fonts\.googleapis\.com\/css2\?family=Geist:[^"]*family=Geist\+Mono[^"]*family=Instrument\+Serif/);
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(scripts.filter(s => !s.startsWith('https://')), ['app.js']);
});

test('every GSAP animation lasts 0.4s or less; no bounce, spin or looping', () => {
  const js = read('app.js');
  const durations = [...js.matchAll(/duration:\s*([\d.]+)/g)].map(m => Number(m[1]));
  assert.ok(durations.length >= 6);
  // Chart.js uses milliseconds (400); GSAP uses seconds.
  for (const d of durations) assert.ok(d <= 0.4 || d === 400, `duration ${d} too long`);
  assert.match(js, /const MAX = 0\.4/);
  assert.doesNotMatch(js, /bounce|elastic|rotation|repeat:\s*-1|yoyo/i);
  // Stagger is computed so the whole table finishes within MAX.
  assert.match(js, /stagger = Math\.min\(0\.025, \(MAX - dur\)/);
});

test('CSS transitions are short and everything is switched off for "reduce motion"', () => {
  const css = read('styles.css');
  const times = [...css.matchAll(/transition:[^;]*/g)].flatMap(m => [...m[0].matchAll(/([\d.]+)(m?s)/g)].map(x => (x[2] === 'ms' ? Number(x[1]) / 1000 : Number(x[1]))));
  for (const t of times) assert.ok(t <= 0.4, `transition ${t}s too long`);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*transition: none !important/);
  const js = read('app.js');
  assert.match(js, /matchMedia\('\(prefers-reduced-motion: reduce\)'\)/);
  assert.match(js, /const motionOn = \(\) => !reduceMotion\.matches/);
  assert.match(js, /Chart\.defaults\.animation = motionOn\(\) \?/);
});

test('status colours match the brief and are always paired with text', () => {
  const css = read('styles.css');
  for (const v of ['--red', '--amber', '--blue', '--violet', '--green', '--accent']) assert.match(css, new RegExp(v + ':'));
  assert.doesNotMatch(css, /gradient\((?![^)]*#eceeef)/, 'no decorative gradients (only the skeleton shimmer)');
  const js = read('app.js');
  assert.match(js, /STOCKOUT_RISK: 'Stockout risk'/);
  // Every flag is a coloured marker followed by its name, never colour alone.
  assert.match(js, /flag flag-\$\{f\}"><span class="marker"><\/span>\$\{FLAG_TEXT\[f\]/);
});

test('keyboard shortcuts exist for approve, reject, change quantity, next and previous row', () => {
  const js = read('app.js');
  for (const k of ["k === 'a'", "k === 'r'", "k === 'e'", "k === 'j' || ev.key === 'ArrowDown'", "k === 'k' || ev.key === 'ArrowUp'", "ev.key === 'Escape'"]) assert.ok(js.includes(k), k);
});

test('money uses Indian format and weeks of cover one decimal place', () => {
  const js = read('app.js');
  const fmtSrc = js.slice(js.indexOf('const fmt = {'), js.indexOf('const ACTION_TEXT'));
  // eslint-disable-next-line no-new-func
  const fmt = new Function(fmtSrc + '; return fmt;')();
  assert.equal(fmt.inr(1850000), '₹18.5L');
  assert.equal(fmt.inr(2200000), '₹22L');
  assert.equal(fmt.inr(45000), '₹45,000');
  assert.equal(fmt.inr(12500000), '₹1.25Cr');
  assert.equal(fmt.dec1(3.3456), '3.3');
});

test('the app serves every page and the APIs the pages use', async () => {
  const ctx = (await h.setup());
  const srv = await h.startServer(ctx);
  try {
    const html = await fetch(srv.base + '/').then(r => r.text());
    assert.match(html, /Freshroots Demand Planner/);
    for (const f of ['/app.js', '/styles.css']) assert.equal((await fetch(srv.base + f)).status, 200);
    const runId = (await srv.call('POST', '/api/runs', { wait: true })).data.run_id;
    for (const u of ['/api/state', '/api/runs', `/api/runs/${runId}`, `/api/runs/${runId}/recommendations`, `/api/runs/${runId}/exceptions`, `/api/runs/${runId}/cleaning`, '/api/metrics', '/api/rules', '/api/draft-pos']) {
      const r = await srv.call('GET', u);
      assert.equal(r.status, 200, u);
    }
    // Review time is recorded.
    const sid = (await srv.call('POST', `/api/runs/${runId}/review/start`)).data.session_id;
    await ctx.db.run('UPDATE review_sessions SET last_seen_at = ? WHERE id = ?', new Date(Date.now() - 60000).toISOString(), sid);
    const s = (await srv.call('POST', `/api/review-sessions/${sid}/ping`)).data;
    assert.ok(s.seconds >= 59 && s.seconds < 120);
  } finally { await srv.close(); }
});
