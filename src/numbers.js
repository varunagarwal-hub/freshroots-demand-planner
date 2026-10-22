// Exact per-SKU numbers, calculated in code (never by Gemini).
const { mean, round, addWeeks, weekToYearMonth } = require('./util');

function festivalForMonth(calendar, yearMonth) {
  return calendar.has(yearMonth) ? calendar.get(yearMonth) : false;
}

// clean: output of cleaning.processData; rules: parsed rules.yaml
function computeMetrics(clean, rules, runDate) {
  const runMonth = runDate.slice(0, 7);
  const festival = festivalForMonth(clean.calendar, runMonth);
  const upliftOn = festival && rules.festival_uplift?.enabled !== false;
  const uplift = upliftOn ? rules.festival_uplift.multiplier : 1;

  // Next 4 weeks after the latest week of data, with their month and festival status.
  const nextWeeks = clean.anchorWeek
    ? [1, 2, 3, 4].map(i => {
      const week = addWeeks(clean.anchorWeek, i);
      const ym = weekToYearMonth(week);
      return { week, month: ym, festival: festivalForMonth(clean.calendar, ym) };
    })
    : [];

  const metrics = [];
  for (const [skuId, sku] of clean.skus) {
    const pts = clean.series.get(skuId) || [];
    const units = pts.map(p => p.units);
    const last12 = units.slice(-12);
    const last4 = units.slice(-4);
    const avg12 = mean(last12);
    const avg4 = mean(last4);
    const latest = units.length ? units[units.length - 1] : null;
    const inv = clean.inventory.get(skuId);
    const stock = inv ? inv.units : null;
    const avgWeekly = rules.average_weekly_sales === 'avg_4w' ? avg4 : avg12;
    const demandForCover = avgWeekly * uplift;
    const cover = stock === null ? null : demandForCover > 0 ? stock / demandForCover : (stock > 0 ? Infinity : null);
    const coverRaw = stock === null ? null : avgWeekly > 0 ? stock / avgWeekly : (stock > 0 ? Infinity : null);
    metrics.push({
      sku_id: skuId,
      sku,
      avg_12w: round(avg12, 2),
      avg_4w: round(avg4, 2),
      latest_week: pts.length ? pts[pts.length - 1].week : null,
      latest_week_units: latest,
      swing_vs_4w: latest !== null && avg4 > 0 ? round((latest - avg4) / avg4, 4) : null,
      ratio_4w_12w: avg12 > 0 ? round(avg4 / avg12, 4) : null,
      stock_on_hand: stock,
      stock_usable: inv ? inv.usable : false,
      inventory_as_of: inv ? inv.asOf : null,
      avg_weekly_sales: round(avgWeekly, 2),
      demand_for_cover: round(demandForCover, 2),
      weeks_of_cover: cover === Infinity ? 999 : round(cover, 2),
      weeks_of_cover_no_uplift: coverRaw === Infinity ? 999 : round(coverRaw, 2),
      weeks_of_history: pts.length,
      history: pts.slice(-12),
    });
  }
  return { metrics, festival, upliftOn, uplift, nextWeeks, runMonth };
}

module.exports = { computeMetrics };
