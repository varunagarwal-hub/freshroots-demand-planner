// The database. On your own computer: one SQLite file (built into Node.js).
// On Vercel: an online Postgres database (Neon), set by DATABASE_URL.
// Both are used through the same small async interface:
//   all(sql, ...params)   -> rows
//   get(sql, ...params)   -> first row or undefined
//   run(sql, ...params)   -> { changes }
//   insert(sql, ...params)-> new row id
//   tx(async t => ...)    -> runs everything inside one transaction
// SQL is written once with "?" placeholders in syntax both databases understand.

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  id {{ID}},
  started_at TEXT NOT NULL,
  finished_at TEXT,
  run_date TEXT NOT NULL,
  trigger TEXT NOT NULL,
  status TEXT NOT NULL,            -- running | ready | failed | po_created
  ai_status TEXT,                  -- ok | partial | rules_only
  ai_note TEXT,
  festival INTEGER,
  festival_multiplier {{REAL}},
  data_as_of TEXT,
  latest_week TEXT,
  sku_count INTEGER,
  error TEXT,
  rules_snapshot TEXT,
  cleaning_summary TEXT,
  progress TEXT,                   -- e.g. "Gemini batch 3 of 16"
  lease_until TEXT,                -- set while a server is working on this run
  data_checks TEXT,                -- run-wide data warnings (old stock file, sales stopped)
  data_ack TEXT                    -- Raghav's one decision on them: { note, at }
);
CREATE TABLE IF NOT EXISTS cleaning_log (
  id {{ID}},
  run_id INTEGER NOT NULL,
  file TEXT, row_ref INTEGER, sku_id TEXT, week TEXT,
  problem_type TEXT, field TEXT, original_value TEXT, new_value TEXT,
  fix TEXT, reason TEXT, source TEXT, details TEXT
);
CREATE TABLE IF NOT EXISTS sku_metrics (
  id {{ID}},
  run_id INTEGER NOT NULL,
  sku_id TEXT NOT NULL,
  sku_json TEXT,
  avg_12w {{REAL}}, avg_4w {{REAL}}, latest_week TEXT, latest_week_units {{REAL}},
  swing_vs_4w {{REAL}}, ratio_4w_12w {{REAL}},
  stock_on_hand {{REAL}}, inventory_as_of TEXT,
  avg_weekly_sales {{REAL}}, demand_for_cover {{REAL}},
  weeks_of_cover {{REAL}}, weeks_of_cover_no_uplift {{REAL}},
  weeks_of_history INTEGER, history_json TEXT
);
CREATE TABLE IF NOT EXISTS recommendations (
  id {{ID}},
  run_id INTEGER NOT NULL,
  sku_id TEXT NOT NULL,
  rule_flags TEXT, rule_action TEXT, rule_qty {{REAL}}, rule_reason TEXT, rule_alternatives TEXT, rule_forecast TEXT,
  llm_flags TEXT, llm_action TEXT, llm_qty {{REAL}}, llm_reason TEXT, llm_alternatives TEXT, llm_forecast TEXT, llm_exception TEXT,
  source TEXT,                     -- gemini | rules
  flags TEXT, action TEXT, quantity {{REAL}}, reason TEXT, alternatives TEXT, forecast TEXT,
  is_exception INTEGER DEFAULT 0,
  status TEXT NOT NULL,            -- pending | approved | edited | rejected | alternative | exception_open | exception_decided
  decided_action TEXT, decided_qty {{REAL}},
  decided_party TEXT               -- set when Raghav orders from a different distributor
);
CREATE TABLE IF NOT EXISTS exceptions (
  id {{ID}},
  run_id INTEGER NOT NULL,
  sku_id TEXT,
  recommendation_id INTEGER,
  primary_type TEXT NOT NULL,
  types TEXT NOT NULL,
  details TEXT NOT NULL,
  status TEXT NOT NULL,            -- open | decided
  decided_at TEXT, decision TEXT, decision_action TEXT, decision_qty {{REAL}}, note TEXT,
  decision_party TEXT
);
CREATE TABLE IF NOT EXISTS decisions (
  id {{ID}},
  run_id INTEGER NOT NULL,
  recommendation_id INTEGER,
  exception_id INTEGER,
  sku_id TEXT,
  decided_at TEXT NOT NULL,
  decision TEXT NOT NULL,          -- approve | edit | reject | alternative | exception
  action TEXT, quantity {{REAL}}, recommended_qty {{REAL}},
  is_override INTEGER NOT NULL DEFAULT 0,
  override_reason TEXT
);
CREATE TABLE IF NOT EXISTS draft_pos (
  id {{ID}},
  run_id INTEGER NOT NULL,
  po_number TEXT, party_id TEXT, party_name TEXT, po_date TEXT,
  sku_id TEXT, item_name TEXT, quantity {{REAL}}, unit TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  file_name TEXT, created_at TEXT,
  hubspot_deal_id TEXT, hubspot_sent_at TEXT  -- set when sent to HubSpot as a deal
);
CREATE TABLE IF NOT EXISTS review_sessions (
  id {{ID}},
  run_id INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  ended_at TEXT,
  seconds {{REAL}} DEFAULT 0
);
CREATE TABLE IF NOT EXISTS llm_cache (
  key TEXT PRIMARY KEY,
  created_at TEXT,
  response TEXT
);
CREATE TABLE IF NOT EXISTS business_results (
  month TEXT PRIMARY KEY,          -- YYYY-MM
  stockout_lost_sales {{REAL}},
  writeoffs {{REAL}},
  uploaded_at TEXT
);
CREATE TABLE IF NOT EXISTS data_files (
  name TEXT PRIMARY KEY,           -- e.g. weekly_sales.csv (uploaded SAP export)
  content TEXT NOT NULL,
  rows_count INTEGER,
  uploaded_at TEXT
);
CREATE TABLE IF NOT EXISTS config_files (
  name TEXT PRIMARY KEY,           -- rules.yaml when edited online
  content TEXT NOT NULL,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_rec_run ON recommendations(run_id);
CREATE INDEX IF NOT EXISTS idx_exc_run ON exceptions(run_id);
CREATE INDEX IF NOT EXISTS idx_log_run ON cleaning_log(run_id);
CREATE INDEX IF NOT EXISTS idx_dec_run ON decisions(run_id);
CREATE INDEX IF NOT EXISTS idx_met_run ON sku_metrics(run_id);
`;

// Columns added after the first version, for databases created before them.
const UPGRADES = [
  ['runs', 'progress', 'TEXT'],
  ['runs', 'lease_until', 'TEXT'],
  ['runs', 'data_checks', 'TEXT'],
  ['runs', 'data_ack', 'TEXT'],
  ['recommendations', 'decided_party', 'TEXT'],
  ['exceptions', 'decision_party', 'TEXT'],
  ['draft_pos', 'hubspot_deal_id', 'TEXT'],
  ['draft_pos', 'hubspot_sent_at', 'TEXT'],
];

// SQLite accepts only numbers, strings and null; turn everything else into something it accepts.
function norm(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number' && !isFinite(v)) return null;
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  return v;
}

// ---- SQLite (local) --------------------------------------------------------
async function openSqlite(file) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA.replace(/\{\{ID\}\}/g, 'INTEGER PRIMARY KEY AUTOINCREMENT').replace(/\{\{REAL\}\}/g, 'REAL'));
  for (const [table, col, type] of UPGRADES) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
    if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  }
  const api = {
    kind: 'sqlite',
    all: async (sql, ...p) => db.prepare(sql).all(...p.map(norm)),
    get: async (sql, ...p) => db.prepare(sql).get(...p.map(norm)),
    run: async (sql, ...p) => { const r = db.prepare(sql).run(...p.map(norm)); return { changes: Number(r.changes) }; },
    insert: async (sql, ...p) => Number(db.prepare(sql).run(...p.map(norm)).lastInsertRowid),
    // One transaction at a time; other work waits for it.
    async tx(fn) {
      const prev = api._txChain || Promise.resolve();
      let release;
      api._txChain = new Promise(r => { release = r; });
      await prev;
      db.exec('BEGIN');
      try { const r = await fn(api); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } finally { release(); }
    },
    close: async () => db.close(),
  };
  return api;
}

// ---- Postgres (Vercel / Neon) ----------------------------------------------
const toPg = sql => { let i = 0; return sql.replace(/\?/g, () => `$${++i}`); };

let pgTypesSet = false;
async function openPostgres(url, { schema } = {}) {
  const pg = require('pg');
  if (!pgTypesSet) {
    pg.types.setTypeParser(20, v => (v === null ? null : parseInt(v, 10)));   // COUNT/SUM of integers
    pg.types.setTypeParser(1700, v => (v === null ? null : parseFloat(v))); // numeric
    pgTypesSet = true;
  }
  const pool = new pg.Pool({
    connectionString: url,
    max: 3,
    idleTimeoutMillis: 10000,
    ssl: { rejectUnauthorized: true },
    ...(schema ? { options: `-c search_path=${schema}` } : {}),
  });
  const wrap = (q) => ({
    kind: 'postgres',
    all: async (sql, ...p) => (await q(toPg(sql), p.map(norm))).rows,
    get: async (sql, ...p) => (await q(toPg(sql), p.map(norm))).rows[0],
    run: async (sql, ...p) => ({ changes: (await q(toPg(sql), p.map(norm))).rowCount }),
    insert: async (sql, ...p) => (await q(toPg(sql) + ' RETURNING id', p.map(norm))).rows[0].id,
  });
  const api = {
    ...wrap((s, p) => pool.query(s, p)),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const r = await fn(wrap((s, p) => client.query(s, p)));
        await client.query('COMMIT');
        return r;
      } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
    },
    close: () => pool.end(),
    pool,
  };
  if (schema) await pool.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
  await pool.query(SCHEMA.replace(/\{\{ID\}\}/g, 'SERIAL PRIMARY KEY').replace(/\{\{REAL\}\}/g, 'DOUBLE PRECISION'));
  for (const [table, col, type] of UPGRADES) await pool.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${type}`);
  return api;
}

// file: SQLite path (local). If DATABASE_URL (or opts.url) is set, Postgres is used instead.
async function openDb(file, opts = {}) {
  const url = opts.url !== undefined ? opts.url : process.env.DATABASE_URL;
  return url ? openPostgres(url, opts) : openSqlite(file);
}

const nowIso = () => new Date().toISOString();

module.exports = { openDb, nowIso };
