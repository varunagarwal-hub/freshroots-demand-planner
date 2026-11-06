// Draws the demand planning components map (who does what, in which column) as an SVG.
//   node scripts/make-components-map.js            -> docs/components-map.svg
// A PNG copy is made with Edge in headless mode (see the README, section 13).
const fs = require('fs');
const path = require('path');

const COLS = ['Trigger', 'Input', 'Context', 'Processing', 'AI', 'Output'];
const ROWS = [
  ['Scheduler', 'Vercel Cron'],
  ['SAP', 'ERP export'],
  ['Rules', "Raghav's logic"],
  ['Data checks', 'Code'],
  ['Gemini', 'Fixes, forecast'],
  ['Rule checker', 'Code, checks AI'],
  ['Raghav', 'Planner'],
  ['Database', 'Neon Postgres'],
  ['Performance', 'Web app'],
  ['PO system', 'Zoho CSV / HubSpot'],
  ['Procurement', 'Places orders'],
];
// kind: ai | data (rules, data, APIs, code) | person (person, channel, storage) | gate (human decision)
const BOXES = [
  { row: 0, col: 0, kind: 'person', lines: ['Runs Mon + Thu', '07:00 IST,', 'or Run now'] },
  { row: 1, col: 1, kind: 'data', lines: ['Exports sales,', 'stock + masters', '(5 CSV files)'] },
  { row: 2, col: 2, kind: 'data', lines: ['5 rules, festival,', 'perishables +', 'exception rules'] },
  { row: 3, col: 3, kind: 'data', lines: ['Finds data', 'problems, flags', 'old data'] },
  { row: 4, col: 3, kind: 'ai', lines: ['Proposes', 'cleaning fixes'] },
  { row: 4, col: 4, kind: 'ai', lines: ['Forecast +', 'options +', 'exceptions'] },
  { row: 5, col: 3, kind: 'data', lines: ['Applies rules', 'exactly, flags', 'mismatches'] },
  { row: 6, col: 5, kind: 'gate', lines: ['Approves, edits,', 'rejects, decides', 'exceptions'] },
  { row: 7, col: 5, kind: 'person', lines: ['Logs runs,', 'fixes, decisions', '+ reasons'] },
  { row: 8, col: 5, kind: 'person', lines: ['Metrics +', 'kill-criteria', 'warnings'] },
  { row: 9, col: 5, kind: 'data', lines: ['Draft PO: CSV', 'for Zoho or', 'HubSpot deal'] },
  { row: 10, col: 5, kind: 'person', lines: ['Places', 'the order'] },
];

const W = 1360; const ACTOR_W = 200; const COL_W = 192; const HEAD_Y = 60; const HEAD_H = 56; const ROW_H = 144;
const TOP = HEAD_Y + HEAD_H;
const H = TOP + ROWS.length * ROW_H + 70;
const colX = c => ACTOR_W + c * COL_W;
const cx = c => colX(c) + COL_W / 2;
const rowY = r => TOP + r * ROW_H;
const cy = r => rowY(r) + ROW_H / 2;
const BOX = { w: 172, h: 112 };
const box = (r, c) => ({ x: colX(c) + 10, y: rowY(r) + 16, w: BOX.w, h: BOX.h });

const STYLE = {
  ai: { fill: '#efedff', stroke: '#5b4bc4' },
  data: { fill: '#e3f4ee', stroke: '#1f7a5a' },
  person: { fill: '#f3f4f6', stroke: '#9ca3af' },
  gate: { fill: '#fbecd9', stroke: '#c07a1a', dash: '6 4' },
};
const FONT = "'Segoe UI', 'DejaVu Sans', Arial, sans-serif";
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Dashed connector through the given points, ending in an arrowhead.
const arrow = pts => `<polyline points="${pts.map(p => p.join(',')).join(' ')}" fill="none" stroke="#6b7280" stroke-width="1.6" stroke-dasharray="6 4" marker-end="url(#arrow)"/>`;
const b = (r, c) => box(r, c);
const ARROWS = [
  // Scheduler -> SAP export
  [[b(0, 0).x + BOX.w, cy(0)], [cx(1), cy(0)], [cx(1), b(1, 1).y - 8]],
  // SAP export -> data checks
  [[cx(1), b(1, 1).y + BOX.h], [cx(1), cy(3)], [b(3, 3).x - 8, cy(3)]],
  // data checks -> Gemini cleaning fixes
  [[cx(3), b(3, 3).y + BOX.h], [cx(3), b(4, 3).y - 8]],
  // cleaning -> forecast
  [[b(4, 3).x + BOX.w, cy(4)], [b(4, 4).x - 8, cy(4)]],
  // rules -> Gemini forecast
  [[b(2, 2).x + BOX.w, cy(2)], [cx(4), cy(2)], [cx(4), b(4, 4).y - 8]],
  // rules -> rule checker
  [[cx(2), b(2, 2).y + BOX.h], [cx(2), cy(5)], [b(5, 3).x - 8, cy(5)]],
  // Gemini forecast -> Raghav
  [[b(4, 4).x + BOX.w, cy(4)], [cx(5), cy(4)], [cx(5), b(6, 5).y - 8]],
  // rule checker -> Raghav (joins the line above)
  [[b(5, 3).x + BOX.w, cy(5)], [cx(5), cy(5)], [cx(5), b(6, 5).y - 8]],
  // Raghav -> database -> performance
  [[cx(5), b(6, 5).y + BOX.h], [cx(5), b(7, 5).y - 8]],
  [[cx(5), b(7, 5).y + BOX.h], [cx(5), b(8, 5).y - 8]],
  // Raghav -> draft PO (only approved lines)
  [[b(6, 5).x, cy(6) + 8], [colX(5) - 40, cy(6) + 8], [colX(5) - 40, cy(9)], [b(9, 5).x - 8, cy(9)]],
  // draft PO -> procurement
  [[cx(5), b(9, 5).y + BOX.h], [cx(5), b(10, 5).y - 8]],
];
const LABELS = [
  { x: (b(5, 3).x + BOX.w + cx(5)) / 2, y: cy(5) - 10, text: 'cross-checks Gemini' },
  { x: colX(5) - 46, y: (cy(6) + cy(9)) / 2, text: 'approved lines only', vertical: true },
];

const out = [];
out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">`);
out.push(`<defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#6b7280"/></marker></defs>`);
out.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`);
out.push(`<text x="8" y="34" font-size="27" font-weight="700" fill="#1f2937">Freshroots: Demand Planning Components Map</text>`);
// header
out.push(`<rect x="8" y="${HEAD_Y}" width="${W - 16}" height="${HEAD_H}" rx="8" fill="#1f2937"/>`);
out.push(`<text x="${ACTOR_W / 2 + 4}" y="${HEAD_Y + 36}" text-anchor="middle" font-size="22" font-weight="700" fill="#fff">Actor</text>`);
COLS.forEach((c, i) => out.push(`<text x="${cx(i)}" y="${HEAD_Y + 36}" text-anchor="middle" font-size="22" font-weight="700" fill="#fff">${c}</text>`));
// rows, grid
ROWS.forEach(([name, sub], r) => {
  if (r % 2) out.push(`<rect x="8" y="${rowY(r)}" width="${W - 16}" height="${ROW_H}" fill="#f8f9fa"/>`);
  out.push(`<line x1="8" y1="${rowY(r) + ROW_H}" x2="${W - 8}" y2="${rowY(r) + ROW_H}" stroke="#e5e7eb"/>`);
  out.push(`<text x="20" y="${cy(r) - 4}" font-size="24" font-weight="700" fill="#1f2937">${esc(name)}</text>`);
  out.push(`<text x="20" y="${cy(r) + 26}" font-size="18" fill="#6b7280">${esc(sub)}</text>`);
});
for (let c = 0; c <= COLS.length - 1; c++) out.push(`<line x1="${colX(c)}" y1="${TOP}" x2="${colX(c)}" y2="${TOP + ROWS.length * ROW_H}" stroke="#e5e7eb"/>`);
// arrows under boxes
ARROWS.forEach(p => out.push(arrow(p)));
// boxes
for (const bx of BOXES) {
  const { x, y, w, h } = box(bx.row, bx.col);
  const s = STYLE[bx.kind];
  out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="9" fill="${s.fill}" stroke="${s.stroke}" stroke-width="1.8"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`);
  const lh = 29; const y0 = y + h / 2 - ((bx.lines.length - 1) * lh) / 2 + 7;
  bx.lines.forEach((t, i) => out.push(`<text x="${x + w / 2}" y="${y0 + i * lh}" text-anchor="middle" font-size="19" fill="#1f2937">${esc(t)}</text>`));
}
for (const l of LABELS) {
  out.push(l.vertical
    ? `<text transform="translate(${l.x} ${l.y}) rotate(-90)" text-anchor="middle" font-size="14" font-style="italic" fill="#6b7280">${esc(l.text)}</text>`
    : `<text x="${l.x}" y="${l.y}" text-anchor="middle" font-size="14" font-style="italic" fill="#6b7280">${esc(l.text)}</text>`);
}
// legend
const LY = TOP + ROWS.length * ROW_H + 34;
let lx = 12;
for (const [kind, label] of [['ai', 'AI'], ['data', 'Rules, data, code, APIs'], ['person', 'Person, channel, storage'], ['gate', 'Human decision gate']]) {
  const s = STYLE[kind];
  out.push(`<rect x="${lx}" y="${LY - 16}" width="22" height="22" rx="5" fill="${s.fill}" stroke="${s.stroke}" stroke-width="1.6"${s.dash ? ' stroke-dasharray="4 3"' : ''}/>`);
  out.push(`<text x="${lx + 32}" y="${LY + 1}" font-size="19" fill="#1f2937">${label}</text>`);
  lx += 32 + label.length * 9.4 + 36;
}
out.push('</svg>');

const dir = path.join(__dirname, '..', 'docs');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'components-map.svg'), out.join('\n'));
console.log(`docs/components-map.svg written (${W}x${H})`);
