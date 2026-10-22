// Data cleaning.
//
// processData() walks through the export, finds every problem and asks a `decide`
// callback what to do about each one. It is run twice:
//   1. with the default fixes, to collect the list of problems;
//   2. with Gemini's proposed fixes (when available), to produce the clean data.
// Every applied fix is logged. Anything marked "cannot_fix" becomes an issue for Raghav.

const crypto = require('crypto');
const {
  cleanId, parseNumber, parseBool, parseDate, fmtDate, daysBetween, normaliseWeek, weekMonday,
  weekRange, DAY,
} = require('./util');

const FIXES = {
  normalize_id: 'Tidy the ID',
  drop_row: 'Drop the row',
  keep_first: 'Keep the first row',
  merge_duplicates: 'Merge duplicates (average)',
  treat_as_zero: 'Treat as zero',
  fill_from_neighbours: 'Fill from nearby weeks',
  use_as_is: 'Use as it is',
  cannot_fix: 'Cannot fix – send to Raghav',
};

// For each kind of problem: the fixes allowed and the default when Gemini is not available.
const PROBLEM_TYPES = {
  ID_FORMAT: { allowed: ['normalize_id', 'cannot_fix'], default: 'normalize_id' },
  BAD_WEEK: { allowed: ['drop_row', 'cannot_fix'], default: 'cannot_fix' },
  FUTURE_WEEK: { allowed: ['drop_row', 'cannot_fix'], default: 'drop_row' },
  UNKNOWN_SKU: { allowed: ['drop_row', 'cannot_fix'], default: 'cannot_fix' },
  BLANK_SALES: { allowed: ['fill_from_neighbours', 'treat_as_zero', 'drop_row', 'cannot_fix'], default: 'fill_from_neighbours' },
  NEGATIVE_SALES: { allowed: ['fill_from_neighbours', 'treat_as_zero', 'drop_row', 'cannot_fix'], default: 'fill_from_neighbours' },
  DUPLICATE_ROW: { allowed: ['drop_row', 'cannot_fix'], default: 'drop_row' },
  CONFLICTING_DUPLICATE: { allowed: ['merge_duplicates', 'keep_first', 'cannot_fix'], default: 'merge_duplicates' },
  MISSING_WEEK: { allowed: ['fill_from_neighbours', 'treat_as_zero', 'cannot_fix'], default: 'fill_from_neighbours' },
  BAD_INVENTORY: { allowed: ['treat_as_zero', 'drop_row', 'cannot_fix'], default: 'cannot_fix' },
  STALE_INVENTORY: { allowed: ['cannot_fix', 'use_as_is'], default: 'cannot_fix' },
  MISSING_INVENTORY: { allowed: ['cannot_fix'], default: 'cannot_fix' },
  DUPLICATE_MASTER: { allowed: ['keep_first', 'cannot_fix'], default: 'keep_first' },
  BAD_MASTER_VALUE: { allowed: ['cannot_fix'], default: 'cannot_fix' },
  UNKNOWN_DISTRIBUTOR: { allowed: ['cannot_fix'], default: 'cannot_fix' },
  BAD_CALENDAR: { allowed: ['drop_row', 'cannot_fix'], default: 'drop_row' },
};

const DEFAULT_REASONS = {
  normalize_id: 'Removed extra spaces and used capital letters so the ID matches the master list.',
  drop_row: 'The row cannot be used as it is, so it was left out of the calculations.',
  keep_first: 'The same record appears more than once; the first one was kept.',
  merge_duplicates: 'The same SKU and week appear more than once with different numbers; the average was used.',
  treat_as_zero: 'The value was treated as zero.',
  fill_from_neighbours: 'The value was missing or not valid, so the average of the nearest weeks was used.',
  use_as_is: 'The value was used as it is.',
  cannot_fix: 'This cannot be fixed safely without a person checking it.',
};

function problemKey(p) {
  const raw = [p.type, p.file, p.line ?? '', p.field ?? '', p.sku_id ?? '', p.week ?? '', p.location ?? ''].join('|');
  return crypto.createHash('sha1').update(raw).digest('hex').slice(0, 12);
}

function defaultDecision(p) {
  const fix = PROBLEM_TYPES[p.type].default;
  return { fix, reason: DEFAULT_REASONS[fix], source: 'default' };
}

function processData(data, opts, decide = defaultDecision) {
  const runDate = parseDate(opts.runDate);
  const maxAgeDays = opts.inventoryMaxAgeDays ?? 7;
  const problems = [];
  const log = [];
  const issues = []; // unresolved: { sku_id, known, type, text }

  // Ask what to do about a problem, record it, and return the chosen fix.
  const handle = (p) => {
    p.key = problemKey(p);
    p.allowed = PROBLEM_TYPES[p.type].allowed;
    let d = decide(p) || defaultDecision(p);
    if (!p.allowed.includes(d.fix)) {
      d = { ...defaultDecision(p), reason: `Suggested fix "${d.fix}" is not allowed for this problem, so the default was used. ` + DEFAULT_REASONS[PROBLEM_TYPES[p.type].default] };
    }
    p.fix = d.fix; p.reason = d.reason; p.source = d.source;
    problems.push(p);
    const entry = {
      file: p.file, row_ref: p.line ?? null, sku_id: p.sku_id ?? null, week: p.week ?? null,
      problem_type: p.type, field: p.field ?? null, original_value: p.original ?? null,
      new_value: null, fix: d.fix, reason: d.reason, source: d.source, details: p.details,
    };
    log.push(entry);
    p.logEntry = entry;
    if (d.fix === 'cannot_fix') {
      issues.push({ sku_id: p.sku_id ?? null, type: p.type, text: `${p.details} (${p.file}${p.line ? ', row ' + p.line : ''})` });
      entry.new_value = '(unchanged – sent to Raghav)';
    }
    return d.fix;
  };

  // ---- Distributor master ----
  const distributors = new Map();
  for (const r of data.distributors || []) {
    const id = cleanId(r.Distributor_ID);
    if (id !== r.Distributor_ID) {
      const fix = handle({ type: 'ID_FORMAT', file: 'distributor_master.csv', line: r._line, field: 'Distributor_ID', original: r.Distributor_ID, details: `Distributor ID "${r.Distributor_ID}" has extra spaces or lower-case letters.` });
      if (fix === 'cannot_fix') continue;
      log[log.length - 1].new_value = id;
    }
    if (!id) continue;
    if (distributors.has(id)) {
      const fix = handle({ type: 'DUPLICATE_MASTER', file: 'distributor_master.csv', line: r._line, field: 'Distributor_ID', original: id, details: `Distributor ${id} is listed more than once.` });
      if (fix === 'keep_first') log[log.length - 1].new_value = '(row dropped, first kept)';
      continue;
    }
    distributors.set(id, { Distributor_ID: id, Distributor_Name: String(r.Distributor_Name || '').trim(), Region: String(r.Region || '').trim(), Status: String(r.Status || '').trim() });
  }

  // ---- SKU master ----
  const skus = new Map();
  for (const r of data.skus || []) {
    const id = cleanId(r.SKU_ID);
    if (id !== r.SKU_ID) {
      const fix = handle({ type: 'ID_FORMAT', file: 'sku_master.csv', line: r._line, sku_id: id, field: 'SKU_ID', original: r.SKU_ID, details: `SKU ID "${r.SKU_ID}" has extra spaces or lower-case letters.` });
      if (fix === 'cannot_fix') continue;
      log[log.length - 1].new_value = id;
    }
    if (!id) continue;
    if (skus.has(id)) {
      const fix = handle({ type: 'DUPLICATE_MASTER', file: 'sku_master.csv', line: r._line, sku_id: id, field: 'SKU_ID', original: id, details: `SKU ${id} is listed more than once in the SKU master.` });
      if (fix === 'keep_first') log[log.length - 1].new_value = '(row dropped, first kept)';
      continue;
    }
    const sku = { ...r, SKU_ID: id };
    delete sku._line;
    for (const k of Object.keys(sku)) if (typeof sku[k] === 'string') sku[k] = sku[k].trim();
    const dist = cleanId(r.Distributor_ID);
    if (dist !== r.Distributor_ID) {
      const fix = handle({ type: 'ID_FORMAT', file: 'sku_master.csv', line: r._line, sku_id: id, field: 'Distributor_ID', original: r.Distributor_ID, details: `Distributor ID "${r.Distributor_ID}" for ${id} has extra spaces or lower-case letters.` });
      if (fix !== 'cannot_fix') log[log.length - 1].new_value = dist;
    }
    sku.Distributor_ID = dist;
    const q = parseNumber(r.Standard_Reorder_Qty);
    if (q.value === null || q.value < 0) {
      handle({ type: 'BAD_MASTER_VALUE', file: 'sku_master.csv', line: r._line, sku_id: id, field: 'Standard_Reorder_Qty', original: r.Standard_Reorder_Qty, details: `Standard reorder quantity for ${id} is "${r.Standard_Reorder_Qty}", which is not a usable number.` });
      sku.Standard_Reorder_Qty = null;
    } else sku.Standard_Reorder_Qty = q.value;
    if (!['HIGH', 'LOW'].includes(String(r.Perishability).trim().toUpperCase())) {
      handle({ type: 'BAD_MASTER_VALUE', file: 'sku_master.csv', line: r._line, sku_id: id, field: 'Perishability', original: r.Perishability, details: `Perishability for ${id} is "${r.Perishability}" (expected High or Low).` });
    }
    if (dist && !distributors.has(dist)) {
      handle({ type: 'UNKNOWN_DISTRIBUTOR', file: 'sku_master.csv', line: r._line, sku_id: id, field: 'Distributor_ID', original: dist, details: `${id} is linked to distributor ${dist}, which is not in the distributor master.` });
    }
    skus.set(id, sku);
  }

  // ---- Calendar ----
  const calendar = new Map();
  for (const r of data.calendar || []) {
    const ym = String(r.Year_Month || '').trim();
    if (!/^\d{4}-\d{2}$/.test(ym)) {
      handle({ type: 'BAD_CALENDAR', file: 'calendar.csv', line: r._line, field: 'Year_Month', original: r.Year_Month, details: `Calendar row has an unreadable month "${r.Year_Month}".` });
      continue;
    }
    calendar.set(ym, parseBool(r.Is_Festival_Month));
  }

  // ---- Weekly sales: row-level checks ----
  const groups = new Map(); // "SKU|WEEK" -> [{ line, value, fill, entry }]
  const lastCompleteMonday = runDate ? new Date(runDate.getTime() - 6 * DAY) : null; // week must have ended by run date
  for (const r of data.sales || []) {
    let id = cleanId(r.SKU_ID);
    if (id !== r.SKU_ID) {
      const fix = handle({ type: 'ID_FORMAT', file: 'weekly_sales.csv', line: r._line, sku_id: skus.has(id) ? id : null, week: normaliseWeek(r.Week), field: 'SKU_ID', original: r.SKU_ID, details: `SKU ID "${r.SKU_ID}" has extra spaces or lower-case letters.` });
      if (fix === 'cannot_fix') continue;
      log[log.length - 1].new_value = id;
    }
    const week = normaliseWeek(r.Week);
    if (!week) {
      const fix = handle({ type: 'BAD_WEEK', file: 'weekly_sales.csv', line: r._line, sku_id: skus.has(id) ? id : null, field: 'Week', original: r.Week, details: `Week "${r.Week}" for ${id || '(no SKU)'} is not a valid ISO week like 2026-W27.` });
      if (fix === 'drop_row') log[log.length - 1].new_value = '(row dropped)';
      continue;
    }
    if (week !== r.Week) {
      const fix = handle({ type: 'ID_FORMAT', file: 'weekly_sales.csv', line: r._line, sku_id: skus.has(id) ? id : null, week, field: 'Week', original: r.Week, details: `Week "${r.Week}" has extra spaces or lower-case letters.` });
      if (fix === 'cannot_fix') continue;
      log[log.length - 1].new_value = week;
    }
    if (!skus.has(id)) {
      const fix = handle({ type: 'UNKNOWN_SKU', file: 'weekly_sales.csv', line: r._line, sku_id: id || '(blank)', week, field: 'SKU_ID', original: r.SKU_ID, details: `Sales row for SKU "${id || '(blank)'}", which is not in the SKU master.` });
      if (fix === 'drop_row') log[log.length - 1].new_value = '(row dropped)';
      continue;
    }
    if (lastCompleteMonday && weekMonday(week) > lastCompleteMonday) {
      const fix = handle({ type: 'FUTURE_WEEK', file: 'weekly_sales.csv', line: r._line, sku_id: id, week, field: 'Week', original: week, details: `${id} has sales for ${week}, which had not finished by the run date ${opts.runDate}.` });
      if (fix === 'drop_row') log[log.length - 1].new_value = '(row dropped)';
      continue;
    }
    const n = parseNumber(r.Units_Sold);
    let value = n.value;
    let entry = null;
    if (n.value === null || n.value < 0) {
      const type = n.value !== null && n.value < 0 ? 'NEGATIVE_SALES' : 'BLANK_SALES';
      const fix = handle({ type, file: 'weekly_sales.csv', line: r._line, sku_id: id, week, field: 'Units_Sold', original: r.Units_Sold, details: type === 'NEGATIVE_SALES' ? `${id} shows negative sales (${r.Units_Sold}) in ${week}.` : `${id} has blank or unreadable sales ("${r.Units_Sold}") in ${week}.` });
      entry = log[log.length - 1];
      if (fix === 'drop_row') { entry.new_value = '(row dropped)'; continue; }
      if (fix === 'treat_as_zero') { value = 0; entry.new_value = 0; entry = null; }
      else value = null; // fill later (also used provisionally when it cannot be fixed)
    }
    const k = `${id}|${week}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({ line: r._line, value, entry });
  }

  // ---- Duplicates ----
  const values = new Map(); // "SKU|WEEK" -> { value|null, entries: [] }
  for (const [k, rows] of groups) {
    const [sku, week] = k.split('|');
    if (rows.length === 1) { values.set(k, { value: rows[0].value, entries: rows[0].entry ? [rows[0].entry] : [] }); continue; }
    const distinct = new Set(rows.map(x => String(x.value)));
    const lines = rows.map(x => x.line).join(', ');
    const nums = rows.map(x => x.value).filter(v => v !== null);
    const pending = rows.map(x => x.entry).filter(Boolean);
    if (distinct.size === 1) {
      const fix = handle({ type: 'DUPLICATE_ROW', file: 'weekly_sales.csv', line: rows[1].line, sku_id: sku, week, field: 'Units_Sold', original: `${rows.length} identical rows (rows ${lines})`, details: `${sku} ${week} appears ${rows.length} times with the same value.` });
      log[log.length - 1].new_value = fix === 'drop_row' ? `kept 1 row (${rows[0].value ?? 'to fill'})` : '(unchanged – sent to Raghav)';
      values.set(k, { value: rows[0].value, entries: rows[0].entry ? [rows[0].entry] : [] });
    } else {
      const fix = handle({ type: 'CONFLICTING_DUPLICATE', file: 'weekly_sales.csv', line: rows[1].line, sku_id: sku, week, field: 'Units_Sold', original: rows.map(x => x.value ?? 'blank').join(' / ') + ` (rows ${lines})`, details: `${sku} ${week} appears ${rows.length} times with different values.` });
      const entry = log[log.length - 1];
      let v;
      if (fix === 'keep_first') v = rows[0].value;
      else v = nums.length ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length) : null;
      entry.new_value = v === null ? '(to fill)' : v;
      if (fix === 'cannot_fix') entry.new_value = `${v ?? '(to fill)'} used for now – sent to Raghav`;
      values.set(k, { value: v, entries: v === null ? [...pending, entry] : [] });
    }
  }

  // ---- Missing weeks, then filling gaps ----
  let anchorWeek = null;
  for (const k of values.keys()) {
    const w = k.split('|')[1];
    if (!anchorWeek || weekMonday(w) > weekMonday(anchorWeek)) anchorWeek = w;
  }
  const series = new Map();
  for (const sku of skus.keys()) {
    const weeks = [...values.keys()].filter(k => k.startsWith(sku + '|')).map(k => k.split('|')[1]);
    if (!weeks.length || !anchorWeek) { series.set(sku, []); continue; }
    weeks.sort((a, b) => weekMonday(a) - weekMonday(b));
    const all = weekRange(weeks[0], anchorWeek);
    const points = all.map(week => {
      const v = values.get(`${sku}|${week}`);
      if (v) return { week, units: v.value, entries: v.entries };
      const fix = handle({ type: 'MISSING_WEEK', file: 'weekly_sales.csv', sku_id: sku, week, field: 'Units_Sold', original: '(no row)', details: `${sku} has no sales row for ${week}.` });
      const entry = log[log.length - 1];
      if (fix === 'treat_as_zero') { entry.new_value = 0; return { week, units: 0, entries: [] }; }
      return { week, units: null, entries: [entry] };
    });
    // Fill gaps with the average of the nearest known weeks on each side.
    points.forEach((pt, i) => {
      if (pt.units !== null) return;
      let prev = null; let next = null;
      for (let j = i - 1; j >= 0; j--) if (points[j].units !== null && !points[j].filled) { prev = points[j].units; break; }
      for (let j = i + 1; j < points.length; j++) if (points[j].units !== null && !points[j].filled) { next = points[j].units; break; }
      const v = prev !== null && next !== null ? Math.round((prev + next) / 2) : (prev ?? next ?? 0);
      pt.units = v; pt.filled = true;
      for (const e of pt.entries) e.new_value = e.fix === 'cannot_fix' ? `${v} used for now – sent to Raghav` : v;
    });
    series.set(sku, points.map(p => ({ week: p.week, units: p.units })));
  }

  // ---- Inventory ----
  const inventory = new Map();
  const seenInv = new Set();
  for (const r of data.inventory || []) {
    const id = cleanId(r.SKU_ID);
    if (id !== r.SKU_ID) {
      const fix = handle({ type: 'ID_FORMAT', file: 'current_inventory.csv', line: r._line, sku_id: skus.has(id) ? id : null, field: 'SKU_ID', original: r.SKU_ID, details: `SKU ID "${r.SKU_ID}" has extra spaces or lower-case letters.` });
      if (fix === 'cannot_fix') continue;
      log[log.length - 1].new_value = id;
    }
    const location = String(r.Location || '').trim();
    if (!skus.has(id)) {
      const fix = handle({ type: 'UNKNOWN_SKU', file: 'current_inventory.csv', line: r._line, sku_id: id || '(blank)', location, field: 'SKU_ID', original: r.SKU_ID, details: `Inventory row for SKU "${id || '(blank)'}" at ${location || 'unknown location'}, which is not in the SKU master.` });
      if (fix === 'drop_row') log[log.length - 1].new_value = '(row dropped)';
      continue;
    }
    const dupKey = [id, location.toUpperCase(), String(r.Units_On_Hand).trim(), String(r.As_Of_Date).trim()].join('|');
    if (seenInv.has(dupKey)) {
      const fix = handle({ type: 'DUPLICATE_ROW', file: 'current_inventory.csv', line: r._line, sku_id: id, location, field: 'Units_On_Hand', original: r.Units_On_Hand, details: `Inventory for ${id} at ${location} appears twice with the same values.` });
      if (fix === 'drop_row') { log[log.length - 1].new_value = '(row dropped)'; continue; }
    }
    seenInv.add(dupKey);
    const inv = inventory.get(id) || { units: 0, asOf: null, locations: [], usable: true };
    const n = parseNumber(r.Units_On_Hand);
    let units = n.value;
    if (n.value === null || n.value < 0) {
      const fix = handle({ type: 'BAD_INVENTORY', file: 'current_inventory.csv', line: r._line, sku_id: id, location, field: 'Units_On_Hand', original: r.Units_On_Hand, details: `Stock for ${id} at ${location} is "${r.Units_On_Hand}", which is not a usable number.` });
      if (fix === 'drop_row') { log[log.length - 1].new_value = '(row dropped)'; continue; }
      if (fix === 'treat_as_zero') { units = 0; log[log.length - 1].new_value = 0; } else { units = 0; inv.usable = false; }
    }
    const d = parseDate(r.As_Of_Date);
    if (!d || (runDate && daysBetween(d, runDate) > maxAgeDays)) {
      const age = d && runDate ? daysBetween(d, runDate) : null;
      const fix = handle({ type: 'STALE_INVENTORY', file: 'current_inventory.csv', line: r._line, sku_id: id, location, field: 'As_Of_Date', original: r.As_Of_Date, details: d ? `Stock for ${id} at ${location} is from ${fmtDate(d)} (${age} days old; limit is ${maxAgeDays}).` : `Stock date for ${id} at ${location} ("${r.As_Of_Date}") cannot be read.` });
      if (fix === 'use_as_is') log[log.length - 1].new_value = '(used as it is)';
    }
    inv.units += units;
    if (d && (!inv.asOf || d < inv.asOf)) inv.asOf = d;
    inv.locations.push({ location, units });
    inventory.set(id, inv);
  }
  for (const id of skus.keys()) {
    if (!inventory.has(id)) {
      handle({ type: 'MISSING_INVENTORY', file: 'current_inventory.csv', sku_id: id, field: 'Units_On_Hand', original: '(no row)', details: `${id} has no stock figure in the inventory file.` });
    }
  }

  for (const i of issues) i.known = !!(i.sku_id && skus.has(i.sku_id));

  return {
    skus, distributors, calendar, series, anchorWeek,
    inventory: new Map([...inventory].map(([k, v]) => [k, { ...v, asOf: v.asOf ? fmtDate(v.asOf) : null }])),
    problems, log, issues,
    distributorSales: data.distributorSales || null,
  };
}

// Short summary for the top of the review page.
function summarise(result, rawCounts) {
  const byType = {};
  for (const p of result.problems) byType[p.type] = (byType[p.type] || 0) + 1;
  const byFix = {};
  for (const p of result.problems) byFix[p.fix] = (byFix[p.fix] || 0) + 1;
  return {
    rows_read: rawCounts,
    problems_found: result.problems.length,
    by_type: byType,
    by_fix: byFix,
    sent_to_raghav: result.issues.length,
    fixed_by: result.problems.some(p => p.source === 'gemini') ? 'gemini' : 'default',
  };
}

module.exports = { processData, summarise, PROBLEM_TYPES, FIXES, DEFAULT_REASONS, defaultDecision };
