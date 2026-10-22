// The SQLite database (one file). Uses the database built into Node.js.
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  run_date TEXT NOT NULL,
  trigger TEXT NOT NULL,
  status TEXT NOT NULL,            -- running | ready | failed | po_created
  ai_status TEXT,                  -- ok | partial | rules_only
  ai_note TEXT,
  festival INTEGER,
  festival_multiplier REAL,
  data_as_of TEXT,
  latest_week TEXT,
  sku_count INTEGER,
  error TEXT,
  rules_snapshot TEXT,
  cleaning_summary TEXT
);
CREATE TABLE IF NOT EXISTS cleaning_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  file TEXT, row_ref INTEGER, sku_id TEXT, week TEXT,
  problem_type TEXT, field TEXT, original_value TEXT, new_value TEXT,
  fix TEXT, reason TEXT, source TEXT, details TEXT
);
CREATE TABLE IF NOT EXISTS sku_metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  sku_id TEXT NOT NULL,
  sku_json TEXT,
  avg_12w REAL, avg_4w REAL, latest_week TEXT, latest_week_units REAL,
  swing_vs_4w REAL, ratio_4w_12w REAL,
  stock_on_hand REAL, inventory_as_of TEXT,
  avg_weekly_sales REAL, demand_for_cover REAL,
  weeks_of_cover REAL, weeks_of_cover_no_uplift REAL,
  weeks_of_history INTEGER, history_json TEXT
);
CREATE TABLE IF NOT EXISTS recommendations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  sku_id TEXT NOT NULL,
  rule_flags TEXT, rule_action TEXT, rule_qty REAL, rule_reason TEXT, rule_alternatives TEXT, rule_forecast TEXT,
  llm_flags TEXT, llm_action TEXT, llm_qty REAL, llm_reason TEXT, llm_alternatives TEXT, llm_forecast TEXT, llm_exception TEXT,
  source TEXT,                     -- gemini | rules
  flags TEXT, action TEXT, quantity REAL, reason TEXT, alternatives TEXT, forecast TEXT,
  is_exception INTEGER DEFAULT 0,
  status TEXT NOT NULL,            -- pending | approved | edited | rejected | alternative | exception_open | exception_decided
  decided_action TEXT, decided_qty REAL
);
CREATE TABLE IF NOT EXISTS exceptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  sku_id TEXT,
  recommendation_id INTEGER,
  primary_type TEXT NOT NULL,
  types TEXT NOT NULL,
  details TEXT NOT NULL,
  status TEXT NOT NULL,            -- open | decided
  decided_at TEXT, decision TEXT, decision_action TEXT, decision_qty REAL, note TEXT
);
CREATE TABLE IF NOT EXISTS decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  recommendation_id INTEGER,
  exception_id INTEGER,
  sku_id TEXT,
  decided_at TEXT NOT NULL,
  decision TEXT NOT NULL,          -- approve | edit | reject | alternative | exception
  action TEXT, quantity REAL, recommended_qty REAL,
  is_override INTEGER NOT NULL DEFAULT 0,
  override_reason TEXT
);
CREATE TABLE IF NOT EXISTS draft_pos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  po_number TEXT, party_id TEXT, party_name TEXT, po_date TEXT,
  sku_id TEXT, item_name TEXT, quantity REAL, unit TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  file_name TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS review_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  ended_at TEXT,
  seconds REAL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS llm_cache (
  key TEXT PRIMARY KEY,
  created_at TEXT,
  response TEXT
);
CREATE TABLE IF NOT EXISTS business_results (
  month TEXT PRIMARY KEY,          -- YYYY-MM
  stockout_lost_sales REAL,
  writeoffs REAL,
  uploaded_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_rec_run ON recommendations(run_id);
CREATE INDEX IF NOT EXISTS idx_exc_run ON exceptions(run_id);
CREATE INDEX IF NOT EXISTS idx_log_run ON cleaning_log(run_id);
CREATE INDEX IF NOT EXISTS idx_dec_run ON decisions(run_id);
`;

function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return {
    raw: db,
    all: (sql, ...p) => db.prepare(sql).all(...p.map(norm)),
    get: (sql, ...p) => db.prepare(sql).get(...p.map(norm)),
    run: (sql, ...p) => db.prepare(sql).run(...p.map(norm)),
    tx(fn) {
      db.exec('BEGIN');
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    close: () => db.close(),
  };
}

// SQLite accepts only numbers, strings, null; turn everything else into something it accepts.
function norm(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number' && !isFinite(v)) return null;
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  return v;
}

const nowIso = () => new Date().toISOString();

module.exports = { openDb, nowIso };
