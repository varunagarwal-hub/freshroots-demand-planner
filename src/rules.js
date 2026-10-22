// The rule checker: applies rules.yaml to the numbers. Used to check Gemini's
// answers, and on its own when Gemini is not available.

const FLAG_ORDER = ['STOCKOUT_RISK', 'HIGH_DEMAND', 'OVERSTOCK_RISK'];
const ACTIONS = ['REORDER_IMMEDIATE', 'REORDER', 'PAUSE', 'NO_ACTION', 'EXCEPTION'];
const ACTION_TEXT = {
  REORDER_IMMEDIATE: 'Reorder immediately',
  REORDER: 'Reorder',
  PAUSE: 'Pause next order',
  NO_ACTION: 'No action',
  EXCEPTION: 'Needs Raghav',
};

function sortFlags(flags) {
  return [...new Set(flags)].sort((a, b) => FLAG_ORDER.indexOf(a) - FLAG_ORDER.indexOf(b));
}

function sameFlags(a, b) {
  const x = sortFlags(a || []);
  const y = sortFlags(b || []);
  return x.length === y.length && x.every((f, i) => f === y[i]);
}

function isPerishable(sku, rules) {
  return rules.perishables?.enabled !== false &&
    String(sku.Perishability || '').trim().toUpperCase() === String(rules.perishables.perishability_value || 'High').toUpperCase();
}

function coverLimits(sku, rules) {
  return isPerishable(sku, rules)
    ? { min: rules.perishables.min_weeks_of_cover, max: rules.perishables.max_weeks_of_cover, perishable: true }
    : { min: rules.stockout_risk.min_weeks_of_cover, max: rules.overstock_risk.max_weeks_of_cover, perishable: false };
}

const fmt1 = x => (x === null || x === undefined ? '–' : x >= 999 ? 'unlimited' : Number(x).toFixed(1));

// m: one entry from numbers.computeMetrics; ctx: { festival, upliftOn, uplift, nextWeeks }
function checkSku(m, rules, ctx) {
  const sku = m.sku;
  const std = sku.Standard_Reorder_Qty;
  const lim = coverLimits(sku, rules);
  const flags = [];
  const notes = [];

  const hd = rules.high_demand;
  if (hd?.enabled !== false && m.avg_12w > 0) {
    const recent = hd.apply_festival_uplift && ctx.upliftOn ? m.avg_4w * ctx.uplift : m.avg_4w;
    const ratio = recent / m.avg_12w;
    if (ratio > 1 + hd.above_12w_average_by) {
      flags.push('HIGH_DEMAND');
      notes.push(`Rule 1 (high demand): the 4-week average (${fmt1(m.avg_4w)}) is ${Math.round((ratio - 1) * 100)}% above the 12-week average (${fmt1(m.avg_12w)}), more than the ${Math.round(hd.above_12w_average_by * 100)}% limit.`);
    }
  }
  const cover = m.weeks_of_cover;
  const limitsName = lim.perishable ? 'Rule 5 (perishable limits)' : null;
  const upliftNote = ctx.upliftOn ? ` after the ${Math.round((ctx.uplift - 1) * 100)}% festival uplift (Rule 4)` : '';
  if (cover !== null && m.stock_on_hand !== null) {
    if (rules.stockout_risk?.enabled !== false && cover < lim.min) {
      flags.push('STOCKOUT_RISK');
      notes.push(`Rule 2 (stockout risk)${limitsName ? ' with ' + limitsName : ''}: stock of ${m.stock_on_hand} covers ${fmt1(cover)} weeks${upliftNote}, below the ${lim.min}-week minimum.`);
    }
    if (rules.overstock_risk?.enabled !== false && cover > lim.max) {
      flags.push('OVERSTOCK_RISK');
      notes.push(`Rule 3 (overstock risk)${limitsName ? ' with ' + limitsName : ''}: stock of ${m.stock_on_hand} covers ${fmt1(cover)} weeks${upliftNote}, above the ${lim.max}-week maximum.`);
    }
  }

  const sorted = sortFlags(flags);
  const combo = (rules.flag_combinations || []).find(c => sameFlags(c.flags, sorted));
  let action;
  let multiplier;
  let conflicting = false;
  if (combo) { action = combo.action; multiplier = combo.quantity_multiplier; } else { action = 'EXCEPTION'; multiplier = 0; }
  if (action === 'EXCEPTION') conflicting = true;
  const quantity = std === null || std === undefined ? 0 : Math.round(std * multiplier);

  let reason;
  if (!sorted.length) {
    reason = `No rule was triggered: stock covers ${fmt1(cover)} weeks${upliftNote}, inside the ${lim.min}–${lim.max} week range${lim.perishable ? ' for perishables (Rule 5)' : ''}, and recent sales are not more than ${Math.round((hd?.above_12w_average_by ?? 0) * 100)}% above normal.`;
  } else {
    reason = notes.join(' ');
    if (action === 'EXCEPTION') reason += ' These flags point in different directions, so Raghav must decide.';
    else if (quantity > 0) reason += ` Action: ${ACTION_TEXT[action].toLowerCase()} ${quantity} units (${multiplier}× the standard ${std}).`;
    else reason += ` Action: ${ACTION_TEXT[action].toLowerCase()}.`;
  }

  // Alternatives
  const alternatives = [];
  const target = (lim.min + lim.max) / 2;
  const toTarget = m.stock_on_hand === null ? null : Math.max(0, Math.ceil(target * m.demand_for_cover - m.stock_on_hand));
  const addAlt = (a) => { if (!alternatives.some(x => x.quantity === a.quantity) && a.quantity !== quantity) alternatives.push(a); };
  if (std) {
    if (['REORDER_IMMEDIATE', 'REORDER'].includes(action)) {
      if (toTarget !== null) addAlt({ action, quantity: toTarget, reason: `Order just enough to reach ${fmt1(target)} weeks of cover (middle of the ${lim.min}–${lim.max} week range).` });
      if (multiplier !== 1) addAlt({ action, quantity: Math.round(std), reason: 'Order the standard quantity only.' });
    } else if (action === 'PAUSE') {
      addAlt({ action: 'REORDER', quantity: Math.round(std), reason: 'Order the standard quantity anyway, for example if a promotion is planned.' });
    } else if (action === 'NO_ACTION') {
      addAlt({ action: 'REORDER', quantity: Math.round(std), reason: 'Order the standard quantity to keep a buffer.' });
    } else if (action === 'EXCEPTION') {
      addAlt({ action: 'PAUSE', quantity: 0, reason: 'Hold the order because stock is already high.' });
      addAlt({ action: 'REORDER', quantity: Math.round(std * (hd?.reorder_multiplier ?? 1.5)), reason: 'Reorder for the demand spike despite the high stock.' });
    }
  }

  // Simple forecast: recent run-rate (4-week average), with the festival uplift in festival weeks.
  const forecast = (ctx.nextWeeks || []).map(w => Math.round(m.avg_4w * (w.festival && rules.festival_uplift?.enabled !== false ? rules.festival_uplift.multiplier : 1)));

  return {
    flags: sorted,
    action,
    quantity,
    multiplier,
    reason,
    alternatives: alternatives.slice(0, 2),
    forecast,
    conflicting,
    limits: lim,
  };
}

module.exports = { checkSku, sortFlags, sameFlags, coverLimits, ACTIONS, ACTION_TEXT, FLAG_ORDER };
