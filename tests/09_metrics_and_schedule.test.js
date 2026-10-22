// Metrics, business results, kill-criteria warnings, and the twice-weekly schedule.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const review = require('../src/review');
const metrics = require('../src/metrics');
const { nextScheduled } = require('../src/server');

test('metrics: approval rate, override rate, reasons, exceptions by type', async () => {
  const ctx = (await h.setup({ dataFolder: h.DIRTY }));
  const runId = await h.run(ctx);
  const recs = (await ctx.db.all("SELECT * FROM recommendations WHERE run_id = ? AND is_exception = 0 ORDER BY sku_id", runId));
  await review.decideRecommendation(ctx.db, recs[0].id, { decision: 'reject', reason: 'Promotion cancelled' });
  await review.decideRecommendation(ctx.db, recs[1].id, { decision: 'edit', quantity: 10, reason: 'Promotion cancelled' });
  for (const r of recs.slice(2)) await review.decideRecommendation(ctx.db, r.id, { decision: 'approve' });
  const m = (await metrics.metricsPayload(ctx.db, ctx.cfg.settings));
  const row = m.runs.find(r => r.run_id === runId);
  assert.equal(row.decided, recs.length);
  assert.equal(row.override_rate, Math.round((2 / recs.length) * 10000) / 10000);
  assert.equal(row.exceptions_by_type.DATA_ISSUE, 3);
  assert.equal(m.top_override_reasons[0].reason, 'Promotion cancelled');
  assert.equal(m.top_override_reasons[0].count, 2);
  assert.ok(row.data_age_days >= 0);
});

test('kill-criteria warning appears when a limit is crossed for N runs in a row', () => {
  const perRun = [{ override_rate: 0.5 }, { override_rate: 0.6 }, { override_rate: 0.7 }];
  const crit = [{ metric: 'override_rate', above: 0.4, runs_in_a_row: 3, message: 'Too many overrides' }];
  assert.equal(metrics.killWarnings(perRun, crit).length, 1);
  assert.equal(metrics.killWarnings([{ override_rate: 0.1 }, ...perRun.slice(1)], crit).length, 0);
});

test('business results upload by CSV, grouped into quarters', async () => {
  const ctx = (await h.setup());
  const n = (await metrics.saveBusinessResults(ctx.db, { csv: 'Month,Stockout_Lost_Sales,Writeoffs\r\n2026-10,600000,300000\r\n2026-11,500000,250000\r\n' }));
  assert.equal(n, 2);
  const b = (await metrics.businessResults(ctx.db));
  assert.deepEqual(b.quarters.map(q => [q.quarter, q.stockout_lost_sales, q.writeoffs]), [['2026-Q4', 1100000, 550000]]);
  await assert.rejects(() => metrics.saveBusinessResults(ctx.db, { csv: 'Month,Lost\r\n2026-10,1\r\n' }), /needs these columns/);
  await assert.rejects(() => metrics.saveBusinessResults(ctx.db, { rows: [{ month: 'Oct', stockout_lost_sales: 1, writeoffs: 1 }] }), /month must look like/);
});

test('schedule: next run is the next Monday or Thursday at the set time', () => {
  const sched = { enabled: true, days: ['mon', 'thu'], time: '07:00' };
  const wedNoon = new Date(2026, 9, 21, 12, 0); // Wed 21 Oct 2026
  const next = nextScheduled(sched, wedNoon);
  assert.equal(next.getDay(), 4);
  assert.equal(next.getDate(), 22);
  assert.equal(next.getHours(), 7);
  const thuLate = new Date(2026, 9, 22, 8, 0);
  assert.equal(nextScheduled(sched, thuLate).getDay(), 1, 'after Thursday 7:00 the next one is Monday');
  assert.equal(nextScheduled({ ...sched, enabled: false }, wedNoon), null);
});
