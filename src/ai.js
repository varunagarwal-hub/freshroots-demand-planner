// Gemini (free tier). Everything here is optional: if Gemini is missing, down or over
// its limit, the run carries on with the rule checker.

const crypto = require('crypto');
const { nowIso } = require('./db');

class AiUnavailableError extends Error {}
// Raised when there is not enough time left in this server call to ask Gemini again.
// The run is saved as "in progress" and the next call carries on (finished answers are cached).
class OutOfTimeError extends Error {}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Real client. generateJson(prompt) returns the raw text Gemini sends back.
class GeminiClient {
  constructor({ apiKey, model, secondsBetweenCalls = 4, rateLimitRetries = 3, maxWaitSeconds = 90, settingsPlace = 'the .env file' }) {
    this.apiKey = apiKey;
    this.settingsPlace = settingsPlace; // where GEMINI_API_KEY and GEMINI_MODEL are set, for error messages
    this.model = model;
    this.gapMs = secondsBetweenCalls * 1000;
    this.retries = rateLimitRetries;
    this.maxWaitMs = maxWaitSeconds * 1000;
    this.lastCall = 0;
    this.calls = 0;
    this.deadline = Infinity; // set per server call on Vercel
  }

  async generateJson(prompt) {
    const { GoogleGenAI } = require('@google/genai');
    if (!this.ai) this.ai = new GoogleGenAI({ apiKey: this.apiKey });
    for (let attempt = 0; ; attempt++) {
      const wait = this.lastCall + this.gapMs - Date.now();
      if (wait > 0) await sleep(wait);
      if (Date.now() > this.deadline) throw new OutOfTimeError('Out of time for this step.');
      this.lastCall = Date.now();
      this.calls++;
      try {
        const res = await this.ai.models.generateContent({
          model: this.model,
          contents: prompt,
          config: { responseMimeType: 'application/json', temperature: 0.2 },
        });
        return res.text;
      } catch (e) {
        const status = e.status || e.code || 0;
        const msg = String(e.message || e);
        if (status === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(msg)) {
          const m = /retry(?:Delay)?["\s:]*"?(\d+(?:\.\d+)?)s/i.exec(msg);
          const delay = m ? +m[1] * 1000 : 15000 * 2 ** attempt;
          if (attempt >= this.retries || delay > this.maxWaitMs) {
            throw new AiUnavailableError('Gemini free-tier limit reached. Try again later.');
          }
          if (Date.now() + delay > this.deadline) throw new OutOfTimeError('Out of time while waiting for Gemini.');
          await sleep(delay);
          continue;
        }
        if (status === 400 || status === 401 || status === 403 || /API key/i.test(msg)) {
          // Google sometimes rejects a request once and accepts the next one; try once more first.
          if (attempt < 1) { await sleep(5000); continue; }
          throw new AiUnavailableError(`Gemini rejected the API key or the request twice. Check GEMINI_API_KEY and GEMINI_MODEL in ${this.settingsPlace}.`);
        }
        if (status === 404) {
          const google = (/"message":"([^"]+)"/.exec(msg) || [])[1] || '';
          throw new AiUnavailableError(`Gemini model "${this.model}" is not available${google ? ` (Google says: ${google.split('. ')[0]})` : ''}. Change GEMINI_MODEL in ${this.settingsPlace}, e.g. to gemini-flash-latest.`);
        }
        if (attempt < 1) { await sleep(5000); continue; } // one retry for server/network errors
        throw new AiUnavailableError('Gemini could not be reached: ' + msg.slice(0, 200));
      }
    }
  }
}

function makeClient(cfg) {
  if (!cfg.geminiApiKey) return null;
  const ai = cfg.settings.ai || {};
  return new GeminiClient({
    apiKey: cfg.geminiApiKey,
    model: cfg.geminiModel,
    secondsBetweenCalls: ai.seconds_between_calls ?? 4,
    rateLimitRetries: ai.rate_limit_retries ?? 3,
    settingsPlace: cfg.cloud ? 'Vercel (Project > Settings > Environment Variables)' : 'the .env file',
  });
}

// Strips ```json fences and parses.
function parseJsonText(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(t); } catch { return null; }
}

// Asks for JSON, validates it, retries once if broken, and caches good answers so the
// same unchanged data is never sent to Gemini twice.
// Returns { value, cached } or { value: null, error }.
// deadline: no new Gemini request is started after this time (OutOfTimeError instead).
async function askJson({ llm, db, model, prompt, validate, deadline = Infinity }) {
  const key = crypto.createHash('sha256').update((model || '') + '\n' + prompt).digest('hex');
  const hit = await db.get('SELECT response FROM llm_cache WHERE key = ?', key);
  if (hit) {
    const v = parseJsonText(hit.response);
    if (v && validate(v) === true) return { value: v, cached: true };
  }
  let p = prompt;
  let lastProblem = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    if (Date.now() > deadline) throw new OutOfTimeError('Out of time for this step.');
    const text = await llm.generateJson(p); // AiUnavailableError / OutOfTimeError propagate
    const v = parseJsonText(text);
    const check = v ? validate(v) : 'The answer was not valid JSON.';
    if (check === true) {
      await db.run(`INSERT INTO llm_cache (key, created_at, response) VALUES (?, ?, ?)
        ON CONFLICT (key) DO UPDATE SET created_at = excluded.created_at, response = excluded.response`, key, nowIso(), JSON.stringify(v));
      return { value: v, cached: false };
    }
    lastProblem = check;
    p = prompt + `\n\nIMPORTANT: your previous answer could not be used (${check}). Reply again with ONLY valid JSON in exactly the required shape.`;
  }
  return { value: null, error: lastProblem };
}

// ---- Prompts ---------------------------------------------------------------

function cleaningPrompt(problems) {
  const list = problems.map((p, i) => ({
    id: `p${i + 1}`, type: p.type, file: p.file, row: p.line ?? null, sku: p.sku_id ?? null, week: p.week ?? null,
    field: p.field ?? null, value: p.original ?? null, details: p.details, allowed_fixes: p.allowed,
  }));
  return `You are a careful data analyst helping a demand planner at Freshroots, a packaged snacks and staples company in India.
The weekly SAP export has the data problems listed below. For EACH problem choose exactly one fix from its "allowed_fixes" and give a short plain-English reason (max 20 words).

Fix meanings:
- normalize_id: remove extra spaces / use capital letters so the ID matches the master list
- drop_row: leave the row out of the calculations
- keep_first: keep the first of the repeated records
- merge_duplicates: replace repeated records with their average
- treat_as_zero: use 0
- fill_from_neighbours: use the average of the nearest weeks before and after
- use_as_is: keep the value unchanged
- cannot_fix: the planner must check it himself (use this when guessing could lead to a wrong order)

Guidance: negative sales are usually returns or entry errors; a blank week is usually a missing entry; unknown SKU IDs and stock figures that are out of date should normally go to the planner.

Problems:
${JSON.stringify(list)}

Reply with ONLY this JSON:
{"fixes":[{"id":"p1","fix":"<one of allowed_fixes>","reason":"<short reason>"}]}
Include every id exactly once.`;
}

function validateCleaning(problems) {
  return v => {
    if (!v || !Array.isArray(v.fixes)) return 'Missing "fixes" list.';
    const ids = new Set(v.fixes.map(f => f && f.id));
    for (let i = 0; i < problems.length; i++) if (!ids.has(`p${i + 1}`)) return `Missing fix for p${i + 1}.`;
    if (v.fixes.some(f => typeof f.fix !== 'string')) return 'Every fix needs a "fix" text.';
    return true;
  };
}

const FLAGS = ['STOCKOUT_RISK', 'OVERSTOCK_RISK', 'HIGH_DEMAND'];
const ACTIONS = ['REORDER_IMMEDIATE', 'REORDER', 'PAUSE', 'NO_ACTION', 'EXCEPTION'];
const EXC_TYPES = ['NEW_LAUNCH', 'CONFLICTING_FLAGS', 'SUDDEN_SWING', 'UNUSUAL_DISTRIBUTOR', 'DATA_ISSUE'];

function forecastPrompt({ batch, rulesText, runDate, festival, uplift, nextWeeks }) {
  const skus = batch.map(m => ({
    sku_id: m.sku_id,
    name: m.sku.SKU_Name,
    category: m.sku.Category,
    perishability: m.sku.Perishability,
    standard_reorder_qty: m.sku.Standard_Reorder_Qty,
    weekly_sales_last_12_weeks: m.history.map(h => h.units),
    avg_12w: m.avg_12w,
    avg_4w: m.avg_4w,
    ratio_4w_to_12w: m.ratio_4w_12w,
    latest_week_units: m.latest_week_units,
    stock_on_hand: m.stock_on_hand,
    average_weekly_sales_used_for_cover: m.avg_weekly_sales,
    demand_for_cover_after_festival_uplift: m.demand_for_cover,
    weeks_of_cover: m.weeks_of_cover,
    weeks_of_history: m.weeks_of_history,
  }));
  return `You are the demand-planning assistant for Freshroots (packaged snacks and staples, India).
Apply the planner's rules below EXACTLY to each SKU. All numbers are already calculated correctly; do not recalculate them.

Run date: ${runDate}. Festival month: ${festival ? `YES (festival uplift multiplier ${uplift})` : 'no'}.
Next 4 weeks: ${JSON.stringify(nextWeeks)}

RULES (rules.yaml):
${rulesText}

How to apply them:
- HIGH_DEMAND when ratio_4w_to_12w > 1 + high_demand.above_12w_average_by.
- Compare weeks_of_cover (already includes the festival uplift) with the min/max weeks of cover; perishable SKUs use the perishables limits instead.
- Find the matching flag_combinations entry; quantity = round(standard_reorder_qty × quantity_multiplier). No matching entry = action EXCEPTION.
- forecast_next_4_weeks: your demand forecast in units for each of the next 4 weeks (use the recent trend and festival months).
- alternatives: 1–2 other sensible options with a quantity and a short reason.
- reason: 2–3 plain-English sentences that name the rule(s) used (e.g. "Rule 2 (stockout risk)").
- exception: set is_exception true only for: NEW_LAUNCH (fewer than the rules' new_launch_min_weeks weeks of history), CONFLICTING_FLAGS, SUDDEN_SWING (latest week far from the 4-week average beyond the rules' threshold), UNUSUAL_DISTRIBUTOR, DATA_ISSUE.

SKUs:
${JSON.stringify(skus)}

Reply with ONLY this JSON (one entry per SKU, same sku_id values):
{"skus":[{"sku_id":"...","forecast_next_4_weeks":[0,0,0,0],"flags":["STOCKOUT_RISK"|"OVERSTOCK_RISK"|"HIGH_DEMAND"],"action":"REORDER_IMMEDIATE"|"REORDER"|"PAUSE"|"NO_ACTION"|"EXCEPTION","quantity":0,"alternatives":[{"action":"...","quantity":0,"reason":"..."}],"reason":"...","exception":{"is_exception":false,"type":null}}]}`;
}

function validateForecast(batch) {
  return v => {
    if (!v || !Array.isArray(v.skus)) return 'Missing "skus" list.';
    for (const m of batch) {
      const s = v.skus.find(x => x && x.sku_id === m.sku_id);
      if (!s) return `Missing SKU ${m.sku_id}.`;
      if (!Array.isArray(s.flags) || s.flags.some(f => !FLAGS.includes(f))) return `Bad flags for ${m.sku_id}.`;
      if (!ACTIONS.includes(s.action)) return `Bad action for ${m.sku_id}.`;
      if (typeof s.quantity !== 'number' || s.quantity < 0) return `Bad quantity for ${m.sku_id}.`;
      if (!Array.isArray(s.forecast_next_4_weeks) || s.forecast_next_4_weeks.length !== 4 || s.forecast_next_4_weeks.some(x => typeof x !== 'number')) return `Bad forecast for ${m.sku_id}.`;
      if (typeof s.reason !== 'string' || !s.reason.trim()) return `Missing reason for ${m.sku_id}.`;
      if (s.alternatives !== undefined && !Array.isArray(s.alternatives)) return `Bad alternatives for ${m.sku_id}.`;
    }
    return true;
  };
}

module.exports = {
  AiUnavailableError, OutOfTimeError, GeminiClient, makeClient, askJson, parseJsonText,
  cleaningPrompt, validateCleaning, forecastPrompt, validateForecast, EXC_TYPES, ACTIONS,
};
