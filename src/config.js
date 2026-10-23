// Loads .env, settings.yaml and rules.yaml.
const fs = require('fs');
const path = require('path');
const YAML = require('yaml');
const { hubspotConfig } = require('./hubspot');

const ROOT = path.resolve(__dirname, '..');

function loadEnv(root = ROOT) {
  const envPath = path.join(root, '.env');
  if (fs.existsSync(envPath)) {
    try { process.loadEnvFile(envPath); } catch (e) { console.warn('Could not read .env:', e.message); }
  }
}

function readYaml(file) {
  return YAML.parse(fs.readFileSync(file, 'utf8')) || {};
}

// Checks that rules.yaml has what the rule checker needs. Returns a list of problems.
function validateRules(r) {
  const problems = [];
  const num = (v, name) => { if (typeof v !== 'number' || !isFinite(v) || v < 0) problems.push(`"${name}" must be a number (0 or more).`); };
  if (!r || typeof r !== 'object') return ['The rules file is empty or not valid.'];
  if (!['avg_12w', 'avg_4w'].includes(r.average_weekly_sales)) problems.push('"average_weekly_sales" must be avg_12w or avg_4w.');
  num(r.high_demand?.above_12w_average_by, 'high_demand > above_12w_average_by');
  num(r.high_demand?.reorder_multiplier, 'high_demand > reorder_multiplier');
  num(r.stockout_risk?.min_weeks_of_cover, 'stockout_risk > min_weeks_of_cover');
  num(r.overstock_risk?.max_weeks_of_cover, 'overstock_risk > max_weeks_of_cover');
  num(r.festival_uplift?.multiplier, 'festival_uplift > multiplier');
  num(r.perishables?.min_weeks_of_cover, 'perishables > min_weeks_of_cover');
  num(r.perishables?.max_weeks_of_cover, 'perishables > max_weeks_of_cover');
  num(r.exceptions?.new_launch_min_weeks, 'exceptions > new_launch_min_weeks');
  num(r.exceptions?.sudden_swing_threshold, 'exceptions > sudden_swing_threshold');
  const actions = ['REORDER_IMMEDIATE', 'REORDER', 'PAUSE', 'NO_ACTION', 'EXCEPTION'];
  const flags = ['STOCKOUT_RISK', 'OVERSTOCK_RISK', 'HIGH_DEMAND'];
  if (!Array.isArray(r.flag_combinations)) problems.push('"flag_combinations" must be a list.');
  else r.flag_combinations.forEach((c, i) => {
    if (!Array.isArray(c.flags) || c.flags.some(f => !flags.includes(f))) problems.push(`flag_combinations item ${i + 1}: flags must be from ${flags.join(', ')}.`);
    if (!actions.includes(c.action)) problems.push(`flag_combinations item ${i + 1}: action must be one of ${actions.join(', ')}.`);
    num(c.quantity_multiplier, `flag_combinations item ${i + 1} > quantity_multiplier`);
  });
  return problems;
}

// Everything the app needs to know about where things are and how to behave.
function loadConfig(overrides = {}) {
  const root = overrides.root || ROOT;
  if (!overrides.skipEnv) loadEnv(root);
  const settingsPath = overrides.settingsPath || path.join(root, 'settings.yaml');
  const rulesPath = overrides.rulesPath || path.join(root, 'rules.yaml');
  const settings = readYaml(settingsPath);
  const resolve = p => (path.isAbsolute(p) ? p : path.join(root, p));
  return {
    root,
    settings,
    settingsPath,
    rulesPath,
    dataFolder: resolve(overrides.dataFolder || settings.data?.folder || 'data/sap_export'),
    exportFolder: resolve(overrides.exportFolder || settings.purchase_orders?.export_folder || 'exports'),
    dbPath: overrides.dbPath || resolve(process.env.DB_PATH || 'freshroots.db'),
    geminiApiKey: overrides.geminiApiKey !== undefined ? overrides.geminiApiKey : (process.env.GEMINI_API_KEY || '').trim(),
    geminiModel: (process.env.GEMINI_MODEL || 'gemini-flash-latest').trim(),
    runDate: overrides.runDate !== undefined ? overrides.runDate : (process.env.RUN_DATE || '').trim(),
    port: +(process.env.PORT || 8420),
    // On Vercel: no local files can be written, the schedule is a Vercel Cron job, and a login is required.
    cloud: !!process.env.VERCEL,
    appPassword: (process.env.APP_PASSWORD || '').trim(),
    // Demo only: show the password on the sign-in page (DEMO_SHOW_PASSWORD=1), so visitors can get in.
    demoShowPassword: /^(1|true|yes)$/i.test(String(process.env.DEMO_SHOW_PASSWORD || '').trim()),
    cronSecret: (process.env.CRON_SECRET || '').trim(),
    hubspot: hubspotConfig(process.env),
  };
}

// The current rules text: an online edit (saved in the database) wins over the rules.yaml file.
async function rulesText(cfg, db) {
  if (db) {
    const row = await db.get("SELECT content FROM config_files WHERE name = 'rules.yaml'");
    if (row) return { text: row.content, source: 'database' };
  }
  return { text: fs.readFileSync(cfg.rulesPath, 'utf8'), source: 'file' };
}

// Rules are re-read on every run, so edits apply without restarting.
async function loadRules(cfg, db) {
  const { text } = await rulesText(cfg, db);
  const rules = YAML.parse(text);
  const problems = validateRules(rules);
  if (problems.length) {
    const err = new Error('rules.yaml has a problem: ' + problems.join(' '));
    err.userMessage = err.message;
    throw err;
  }
  return { rules, text };
}

module.exports = { ROOT, loadConfig, loadRules, rulesText, validateRules, readYaml };
