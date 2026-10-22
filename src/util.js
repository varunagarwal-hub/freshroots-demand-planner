// Small shared helpers: CSV reading/writing, ISO weeks, dates, numbers.

// ---- CSV -------------------------------------------------------------------

// Parses CSV text (handles quotes, Windows line endings and a byte-order mark).
// Returns { header: [...], rows: [{...values, _line}] }.
function parseCsv(text) {
  text = String(text).replace(/^﻿/, '');
  const records = [];
  let field = '';
  let record = [];
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else {
        if (c === '\n') line++;
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      record.push(field); field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      record.push(field); field = '';
      records.push({ values: record, line: recordLine });
      record = [];
      line++;
      recordLine = line;
    } else {
      field += c;
    }
  }
  if (field !== '' || record.length) { record.push(field); records.push({ values: record, line: recordLine }); }

  const nonEmpty = records.filter(r => r.values.some(v => v.trim() !== ''));
  if (!nonEmpty.length) return { header: [], rows: [] };
  const header = nonEmpty[0].values.map(h => h.trim());
  const rows = nonEmpty.slice(1).map(r => {
    const obj = { _line: r.line };
    header.forEach((h, idx) => { obj[h] = r.values[idx] === undefined ? '' : r.values[idx]; });
    return obj;
  });
  return { header, rows };
}

function csvEscape(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsv(header, rows) {
  return [header, ...rows].map(r => r.map(csvEscape).join(',')).join('\r\n') + '\r\n';
}

// ---- Dates and ISO weeks ---------------------------------------------------

const DAY = 86400000;

function parseDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return isNaN(d) || d.getUTCMonth() !== +m[2] - 1 ? null : d;
}

function fmtDate(d) {
  return d.toISOString().slice(0, 10);
}

function todayStr() {
  const now = new Date();
  return fmtDate(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
}

function daysBetween(a, b) {
  return Math.round((b - a) / DAY);
}

// "2026-W27" -> { year, week } or null
function parseIsoWeek(s) {
  const m = /^(\d{4})-W(\d{1,2})$/.exec(String(s || '').trim().toUpperCase());
  if (!m) return null;
  const year = +m[1];
  const week = +m[2];
  if (week < 1 || week > weeksInIsoYear(year)) return null;
  return { year, week };
}

function weekKey(year, week) {
  return `${year}-W${String(week).padStart(2, '0')}`;
}

// Monday of an ISO week (as a UTC Date)
function mondayOfIsoWeek(year, week) {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const dow = (jan4.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(jan4.getTime() - dow * DAY + (week - 1) * 7 * DAY);
}

function isoWeekOfDate(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - dow + 3); // Thursday of this week
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t - Date.UTC(year, 0, 1)) / DAY + 1) / 7);
  return { year, week };
}

function weeksInIsoYear(year) {
  return isoWeekOfDate(new Date(Date.UTC(year, 11, 28))).week;
}

// Normalised key ("2026-W27") from any valid week string, or null
function normaliseWeek(s) {
  const p = parseIsoWeek(s);
  return p ? weekKey(p.year, p.week) : null;
}

function weekMonday(key) {
  const p = parseIsoWeek(key);
  return mondayOfIsoWeek(p.year, p.week);
}

function addWeeks(key, n) {
  const w = isoWeekOfDate(new Date(weekMonday(key).getTime() + n * 7 * DAY));
  return weekKey(w.year, w.week);
}

// Each ISO week belongs to the month of its Monday.
function weekToYearMonth(key) {
  return fmtDate(weekMonday(key)).slice(0, 7);
}

function weekRange(fromKey, toKey) {
  const out = [];
  let k = fromKey;
  while (weekMonday(k) <= weekMonday(toKey)) { out.push(k); k = addWeeks(k, 1); }
  return out;
}

// ---- Numbers ---------------------------------------------------------------

function mean(xs) {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

function round(x, dp = 2) {
  if (x === null || x === undefined || !isFinite(x)) return x;
  const f = 10 ** dp;
  return Math.round(x * f) / f;
}

function cleanId(s) {
  return String(s === undefined || s === null ? '' : s).trim().toUpperCase();
}

function parseNumber(s) {
  const t = String(s === undefined || s === null ? '' : s).trim().replace(/,/g, '');
  if (t === '') return { blank: true, value: null };
  const v = Number(t);
  return isFinite(v) ? { blank: false, value: v } : { blank: false, value: null, invalid: true };
}

function parseBool(s) {
  return String(s || '').trim().toUpperCase() === 'TRUE';
}

module.exports = {
  parseCsv, toCsv, csvEscape,
  parseDate, fmtDate, todayStr, daysBetween,
  parseIsoWeek, weekKey, mondayOfIsoWeek, isoWeekOfDate, normaliseWeek, weekMonday, addWeeks,
  weekToYearMonth, weekRange,
  mean, round, cleanId, parseNumber, parseBool, DAY,
};
