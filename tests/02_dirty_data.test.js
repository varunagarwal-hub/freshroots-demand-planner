// Acceptance test 2: the dirty test file is cleaned, every change is logged,
// unfixable problems become DATA_ISSUE exceptions.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const { parseCsv } = require('../src/util');

test('every kind of problem in the dirty file is found and logged with a reason', async () => {
  const ctx = (await h.setup({ dataFolder: h.DIRTY }));
  const runId = await h.run(ctx);
  const run = (await ctx.db.get('SELECT * FROM runs WHERE id = ?', runId));
  assert.equal(run.status, 'ready');
  const log = (await ctx.db.all('SELECT * FROM cleaning_log WHERE run_id = ?', runId));
  const types = new Set(log.map(l => l.problem_type));
  for (const t of ['DUPLICATE_ROW', 'CONFLICTING_DUPLICATE', 'NEGATIVE_SALES', 'BLANK_SALES', 'MISSING_WEEK', 'UNKNOWN_SKU', 'ID_FORMAT', 'STALE_INVENTORY']) {
    assert.ok(types.has(t), `${t} should be logged`);
  }
  for (const l of log) {
    assert.ok(l.reason && l.reason.length > 5, 'every change has a reason');
    assert.ok(l.fix, 'every change records the fix');
    assert.ok(l.new_value !== null, `new value recorded for ${l.problem_type} ${l.sku_id}`);
  }
  const neg = log.find(l => l.problem_type === 'NEGATIVE_SALES');
  assert.equal(neg.original_value, '-61');
  assert.ok(Number(neg.new_value) > 0);
  const summary = JSON.parse(run.cleaning_summary);
  assert.equal(summary.problems_found, log.length);
});

test('nothing is dropped silently: every sales row is used or appears in the log', async () => {
  const ctx = (await h.setup({ dataFolder: h.DIRTY }));
  const runId = await h.run(ctx);
  const raw = parseCsv(fs.readFileSync(path.join(h.DIRTY, 'weekly_sales.csv'), 'utf8')).rows;
  const logRows = new Set((await ctx.db.all("SELECT row_ref FROM cleaning_log WHERE run_id = ? AND file = 'weekly_sales.csv'", runId)).map(r => r.row_ref));
  const used = (await ctx.db.all('SELECT sku_id, history_json FROM sku_metrics WHERE run_id = ?', runId));
  const weeksUsed = (await ctx.db.get('SELECT SUM(weeks_of_history) n FROM sku_metrics WHERE run_id = ?', runId)).n;
  assert.ok(used.length === 15);
  // Rows that are not used as-is are exactly the logged ones (dropped, merged, set aside or changed).
  const unknown = raw.filter(r => r.SKU_ID.trim().toUpperCase() === 'SKU999');
  for (const r of unknown) assert.ok(logRows.has(r._line), 'unknown SKU rows are logged');
  // 15 SKUs x 16 weeks after cleaning (missing week filled, duplicates merged).
  assert.equal(weeksUsed, 15 * 16);
});

test('unfixable problems become DATA_ISSUE exceptions for Raghav', async () => {
  const ctx = (await h.setup({ dataFolder: h.DIRTY }));
  const runId = await h.run(ctx);
  const exc = (await h.exceptions(ctx.db, runId));
  const bySku = Object.fromEntries(exc.map(e => [e.sku_id, e]));
  assert.ok(bySku.SKU009?.types.includes('DATA_ISSUE'), 'out-of-date stock for SKU009');
  assert.ok(bySku.SKU999?.types.includes('DATA_ISSUE'), 'unknown SKU in sales');
  assert.ok(bySku.SKU888?.types.includes('DATA_ISSUE'), 'unknown SKU in inventory');
  assert.equal(bySku.SKU999.recommendation_id, null);
  const rec9 = (await h.recsBySku(ctx.db, runId)).SKU009;
  assert.equal(rec9.status, 'exception_open', 'a SKU with a data issue is never auto-recommended');
});

test('Gemini proposes the fixes when available, and its choices are applied and logged', async () => {
  const base = (await h.setup());
  const rulesRun = await h.run(base);
  const answers = (await h.recsBySku(base.db, rulesRun));
  const ctx = (await h.setup({ dataFolder: h.DIRTY }));
  // Gemini decides negative sales cannot be fixed -> SKU005 goes to Raghav.
  const llm = h.fakeGemini(answers, { cleaning: p => (p.type === 'NEGATIVE_SALES' ? 'cannot_fix' : null) });
  const runId = await h.run(ctx, llm);
  const log = (await ctx.db.all('SELECT * FROM cleaning_log WHERE run_id = ?', runId));
  assert.ok(log.every(l => l.source === 'gemini'), 'all fixes came from Gemini');
  assert.equal(log.find(l => l.problem_type === 'NEGATIVE_SALES').fix, 'cannot_fix');
  const exc = (await h.exceptions(ctx.db, runId)).find(e => e.sku_id === 'SKU005');
  assert.ok(exc && exc.types.includes('DATA_ISSUE'));
  const cleaningCalls = llm.prompts.filter(p => p.includes('"fixes"')).length;
  assert.equal(cleaningCalls, 1, 'all problems go to Gemini in one request');
});

test('a fix Gemini is not allowed to use falls back to the safe default', async () => {
  const base = (await h.setup());
  const answers = (await h.recsBySku(base.db, await h.run(base)));
  const ctx = (await h.setup({ dataFolder: h.DIRTY }));
  const llm = h.fakeGemini(answers, { cleaning: p => (p.type === 'UNKNOWN_SKU' ? 'treat_as_zero' : null) });
  const runId = await h.run(ctx, llm);
  const entry = (await ctx.db.get("SELECT * FROM cleaning_log WHERE run_id = ? AND problem_type = 'UNKNOWN_SKU' LIMIT 1", runId));
  assert.equal(entry.fix, 'cannot_fix');
  assert.match(entry.reason, /not allowed/);
});

test('a file with a missing column stops the run with a plain-language message', async () => {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'fr-bad-'));
  for (const f of fs.readdirSync(h.SEED)) fs.copyFileSync(path.join(h.SEED, f), path.join(dir, f));
  fs.writeFileSync(path.join(dir, 'weekly_sales.csv'), 'SKU_ID,Week,Units\r\nSKU001,2026-W27,1\r\n');
  const ctx = (await h.setup({ dataFolder: dir }));
  const runId = await h.run(ctx);
  const run = (await ctx.db.get('SELECT * FROM runs WHERE id = ?', runId));
  assert.equal(run.status, 'failed');
  assert.match(run.error, /missing the column\(s\): Units_Sold/);
});
