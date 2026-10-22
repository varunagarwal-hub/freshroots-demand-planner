/* Freshroots Demand Planner — page logic (plain JavaScript, no build step). */
(() => {
  'use strict';

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const ICONS = {
    review: '<path d="M4 5h16M4 12h16M4 19h10"/>',
    exception: '<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
    po: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>',
    history: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5M12 8v4l3 2"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    rules: '<path d="M5 4h14v16H5z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    play: '<path d="M7 5l12 7-12 7z"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    alert: '<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
    down: '<path d="M12 4v12M6 11l6 6 6-6M5 20h14"/>',
    up: '<path d="M12 20V8M6 13l6-6 6 6M5 4h14"/>',
    arrowDown: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    pause: '<path d="M8 5v14M16 5v14"/>',
    clean: '<path d="M4 20h16M7 16l9-12 3 2-9 12H7z"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15" rx="1.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="1.5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    file: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/>',
    inbox: '<path d="M3 13l3-8h12l3 8v6H3z"/><path d="M3 13h5l1 3h6l1-3h5"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="1.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  };
  const icon = (name) => `<span class="ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg></span>`;
  const hydrateIcons = (root = document) => $$('[data-icon]', root).forEach(el => { el.outerHTML = icon(el.dataset.icon); });

  // Formatting
  const fmt = {
    int: (x) => (x === null || x === undefined || x === '' ? '–' : Math.round(Number(x)).toLocaleString('en-IN')),
    dec1: (x) => (x === null || x === undefined ? '–' : Number(x) >= 999 ? '∞' : Number(x).toFixed(1)),
    pct: (x, dp = 0) => (x === null || x === undefined ? '–' : (Number(x) * 100).toFixed(dp) + '%'),
    signedPct: (x) => (x === null || x === undefined ? '–' : (x > 0 ? '+' : '') + (x * 100).toFixed(0) + '%'),
    // Indian format: ₹18.5L, ₹1.2Cr, ₹45,000
    inr: (x) => {
      if (x === null || x === undefined || isNaN(x)) return '–';
      const v = Number(x);
      if (Math.abs(v) >= 1e7) return '₹' + (v / 1e7).toFixed(2).replace(/\.?0+$/, '') + 'Cr';
      if (Math.abs(v) >= 1e5) return '₹' + (v / 1e5).toFixed(1).replace(/\.0$/, '') + 'L';
      return '₹' + Math.round(v).toLocaleString('en-IN');
    },
    date: (s) => {
      if (!s) return '–';
      const d = new Date(s.length === 10 ? s + 'T00:00:00' : s);
      return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    },
    dateTime: (s) => (s ? new Date(s).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–'),
    weekday: (s) => (s ? new Date(s + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short' }) : ''),
  };

  const ACTION_TEXT = { REORDER_IMMEDIATE: 'Reorder now', REORDER: 'Reorder', PAUSE: 'Pause order', NO_ACTION: 'No action', EXCEPTION: 'Needs decision', REJECTED: 'Rejected', NO_ORDER: 'No order' };
  const FLAG_TEXT = { STOCKOUT_RISK: 'Stockout risk', OVERSTOCK_RISK: 'Overstock', HIGH_DEMAND: 'High demand' };
  const FLAG_ICON = { STOCKOUT_RISK: 'arrowDown', OVERSTOCK_RISK: 'arrowUp', HIGH_DEMAND: 'trend' };
  const EXC_INFO = {
    DATA_ISSUE: { title: 'Data issues', why: 'Part of the data for these items had a problem that could not be fixed safely without you.' },
    LLM_RULE_MISMATCH: { title: 'Gemini and rules disagree', why: 'Gemini and the rule checker gave different answers. Check which one is right.' },
    CONFLICTING_FLAGS: { title: 'Conflicting flags', why: 'The rules point in opposite directions, for example overstock and high demand together.' },
    UNUSUAL_DISTRIBUTOR: { title: 'Unusual distributor', why: 'The distributor is inactive, unknown, or behaving unusually.' },
    SUDDEN_SWING: { title: 'Sudden sales swing', why: "The latest week's sales moved sharply away from the recent average." },
    NEW_LAUNCH: { title: 'New launches', why: 'There is not enough sales history yet for the rules to be reliable.' },
  };
  const EXC_ORDER = Object.keys(EXC_INFO);
  const STATUS = {
    pending: { cls: 'pending', text: 'Pending' },
    approved: { cls: 'approved', text: 'Approved' },
    edited: { cls: 'override', text: 'Quantity changed' },
    alternative: { cls: 'override', text: 'Alternative chosen' },
    rejected: { cls: 'rejected', text: 'Rejected' },
    exception_open: { cls: 'exception', text: 'Needs decision' },
    exception_decided: { cls: 'approved', text: 'Decided' },
  };

  const flagChip = (f) => `<span class="flag flag-${f}">${icon(FLAG_ICON[f])}${FLAG_TEXT[f] || f}</span>`;
  const flagsHtml = (flags) => (flags && flags.length ? `<div class="flags">${flags.map(flagChip).join('')}</div>` : '<span class="flag flag-NONE">No flags</span>');
  const statusHtml = (s) => { const st = STATUS[s] || { cls: 'pending', text: s }; return `<span class="status ${st.cls}"><span class="dot"></span>${st.text}</span>`; };
  const actionHtml = (action, qty) => `<span class="rec-cell">${esc(ACTION_TEXT[action] || action)}${qty > 0 ? ` · <span class="qty">${fmt.int(qty)}</span>` : ''}</span>`;

  // ---------------------------------------------------------------------------
  // Motion (GSAP). Subtle, never longer than 0.4s, off when "reduce motion" is set.
  // ---------------------------------------------------------------------------
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const motionOn = () => !reduceMotion.matches && !!window.gsap;
  const MAX = 0.4;
  const Motion = {
    page(el) { if (motionOn()) gsap.fromTo(el, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.25, ease: 'power2.out', clearProps: 'transform,opacity' }); },
    rows(rows) {
      if (!motionOn() || !rows.length) return;
      const dur = 0.2;
      const stagger = Math.min(0.025, (MAX - dur) / Math.max(1, rows.length - 1));
      gsap.fromTo(rows, { opacity: 0, y: 4 }, { opacity: 1, y: 0, duration: dur, stagger, ease: 'power1.out', clearProps: 'transform,opacity' });
    },
    countUp(el, to, format = fmt.int) {
      if (!motionOn() || !to) { el.textContent = format(to); return; }
      const o = { v: 0 };
      gsap.to(o, { v: to, duration: MAX, ease: 'power1.out', onUpdate: () => { el.textContent = format(o.v); }, onComplete: () => { el.textContent = format(to); } });
    },
    panelIn(el) { if (motionOn()) gsap.fromTo(el, { x: '100%' }, { x: 0, duration: 0.25, ease: 'power2.out', clearProps: 'transform' }); },
    panelOut(el, done) { if (motionOn()) gsap.to(el, { x: '100%', duration: 0.2, ease: 'power2.in', onComplete: done }); else done(); },
    fade(el) { if (motionOn()) gsap.fromTo(el, { opacity: 0 }, { opacity: 1, duration: 0.2 }); },
    flash(el, color) {
      if (!el) return;
      if (!motionOn()) return;
      gsap.fromTo(el, { backgroundColor: color }, { backgroundColor: 'rgba(0,0,0,0)', duration: MAX, ease: 'power1.out', clearProps: 'backgroundColor' });
    },
    collapse(el, done) {
      if (!motionOn()) { done(); return; }
      gsap.to(el, { height: 0, opacity: 0, marginTop: 0, marginBottom: 0, paddingTop: 0, paddingBottom: 0, duration: 0.3, ease: 'power2.inOut', onComplete: done });
    },
  };
  const FLASH = { approved: '#e9f4ed', override: '#ebf1fa', rejected: '#faeeec', exception: '#f2eefa' };

  // ---------------------------------------------------------------------------
  // API
  // ---------------------------------------------------------------------------
  async function api(method, url, body) {
    let res;
    try {
      res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    } catch {
      throw new Error('The app could not be reached. Check that the Freshroots window is still open, then try again.');
    }
    let data = null;
    try { data = await res.json(); } catch { /* empty */ }
    if ((res.status === 401 || res.status === 503) && data && data.login) { location.replace('/login.html'); throw new Error('Please sign in.'); }
    if (!res.ok) throw new Error((data && data.error) || `The request failed (error ${res.status}).`);
    return data;
  }
  const get = (u) => api('GET', u);
  const post = (u, b = {}) => api('POST', u, b);
  const put = (u, b = {}) => api('PUT', u, b);

  function toast(msg, kind = '') {
    const el = document.createElement('div');
    el.className = 'toast ' + kind;
    el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    el.innerHTML = `${icon(kind === 'error' ? 'alert' : kind === 'ok' ? 'check' : 'info')}<div>${esc(msg)}</div>`;
    $('#toasts').appendChild(el);
    Motion.fade(el);
    setTimeout(() => el.remove(), kind === 'error' ? 7000 : 3500);
  }

  // ---------------------------------------------------------------------------
  // App state
  // ---------------------------------------------------------------------------
  const S = {
    app: null,         // /api/state
    runId: null,       // run being viewed
    run: null,
    recs: [],
    excs: [],
    filter: 'all',
    search: '',
    sort: { key: 'priority', dir: 1 },
    sel: -1,           // selected row index in the visible list
    panelRecId: null,
    sessions: {},      // runId -> review session id
    charts: [],
  };
  const isLatestRun = () => S.app?.latest_run && S.run && S.app.latest_run.id === S.run.id;
  const runLocked = () => !S.run || S.run.status !== 'ready';

  async function loadState() {
    S.app = await get('/api/state');
    if (!S.runId && S.app.latest_run) S.runId = S.app.latest_run.id;
    renderSchedule();
    renderWarnings();
  }

  async function loadRun() {
    if (!S.runId) { S.run = null; S.recs = []; S.excs = []; return; }
    const [run, recs, excs] = await Promise.all([get(`/api/runs/${S.runId}`), get(`/api/runs/${S.runId}/recommendations`), get(`/api/runs/${S.runId}/exceptions`)]);
    S.run = run; S.recs = recs; S.excs = excs;
  }

  // ---------------------------------------------------------------------------
  // Header
  // ---------------------------------------------------------------------------
  function renderHeader() {
    const run = S.run;
    const a = S.app;
    $('#m-run-date').classList.remove('skeleton-text');
    $('#m-run-date').innerHTML = run
      ? `${fmt.date(run.run_date)}${!isLatestRun() ? ` <span class="badge">Run #${run.id} · older run</span>` : ''}`
      : '<span class="muted">No runs yet</span>';
    const badges = [];
    if (run && run.data_as_of) {
      const age = Math.round((new Date(a.today + 'T00:00:00') - new Date(run.data_as_of + 'T00:00:00')) / 86400000);
      const limit = a.inventory_max_age_days;
      const fresh = age <= limit;
      $('#m-asof').innerHTML = `${fmt.date(run.data_as_of)} <span class="badge ${fresh ? 'fresh' : 'stale'}" title="Stock figures are ${age} day(s) old today. Limit: ${limit} days.">${icon(fresh ? 'check' : 'clock')}${fresh ? 'Fresh' : 'Out of date'} · ${age} day${age === 1 ? '' : 's'}</span>`;
    } else {
      $('#m-asof').innerHTML = '<span class="muted">–</span>';
    }
    if (run && run.festival) badges.push(`<span class="badge festival" title="Rule 4: average weekly sales are raised for the stock-cover checks.">${icon('calendar')}Festival month · +${Math.round((run.festival_multiplier - 1) * 100)}% uplift</span>`);
    if (run && run.ai_status === 'rules_only') badges.push(`<span class="badge ai-off" title="${esc(run.ai_note || '')}">${icon('alert')}AI unavailable – rules only</span>`);
    else if (run && run.ai_status === 'partial') badges.push(`<span class="badge ai-partial" title="${esc(run.ai_note || '')}">${icon('alert')}AI partly unavailable</span>`);
    else if (run && run.ai_status === 'ok') badges.push(`<span class="badge ai-on" title="Model: ${esc(a.model)}">${icon('cpu')}Gemini + rule check</span>`);
    else if (!run && !a.ai_configured) badges.push(`<span class="badge ai-off">${icon('alert')}AI unavailable – rules only</span>`);
    $('#m-badges').innerHTML = badges.join('');
    const open = S.excs.filter(e => e.status === 'open').length;
    const nav = $('#nav-exc');
    nav.hidden = !open;
    nav.textContent = open;
    nav.setAttribute('aria-label', `${open} open exceptions`);
    const btn = $('#run-now');
    btn.disabled = !!a.running;
    $('#run-status').textContent = a.running ? `Run in progress${a.running_progress ? ': ' + a.running_progress : '…'}` : '';
    $('#signout-btn').hidden = !a.login;
  }

  function renderSchedule() {
    const a = S.app;
    const el = $('#schedule-note');
    if (!a.schedule || a.schedule.enabled === false) { el.textContent = 'Automatic runs are off.'; return; }
    const days = (a.schedule.days || []).map(d => d[0].toUpperCase() + d.slice(1, 3)).join(' & ');
    el.innerHTML = `Runs automatically ${esc(days)} at ${esc(a.schedule.time)}${a.cloud ? ' (India time)' : ''}${a.next_scheduled ? `<br>Next: ${fmt.dateTime(a.next_scheduled)}` : ''}`;
  }

  function renderWarnings() {
    const w = S.app.warnings || [];
    $('#warnings').innerHTML = w.map(x => `<div class="notice warn" role="alert">${icon('alert')}<div class="notice-body"><b>Kill-criteria warning:</b> ${esc(x.message)} <span class="muted">(${esc(x.metric.replace(/_/g, ' '))} above ${x.above} for ${x.runs_in_a_row} reviewed runs in a row)</span> <a href="#/metrics">See metrics</a></div></div>`).join('');
  }

  // Run now
  async function runNow() {
    const btn = $('#run-now');
    btn.disabled = true;
    $('#run-status').textContent = 'Loading data and preparing recommendations…';
    try {
      await post('/api/runs', {});
      for (;;) {
        await new Promise(r => setTimeout(r, 2000));
        S.app = await get('/api/state');
        if (!S.app.running) break;
        $('#run-status').textContent = `Run in progress${S.app.running_progress ? ': ' + S.app.running_progress : '…'}`;
      }
      const last = S.app.last_attempt;
      if (last && last.status === 'failed') {
        toast(last.error || 'The run could not finish.', 'error');
      } else if (last) {
        S.runId = last.id;
        toast(last.ai_status === 'rules_only' ? 'Run finished using the rule checker only (Gemini was not available).' : 'Run finished. Recommendations are ready for review.', 'ok');
        if (location.hash !== '#/review') location.hash = '#/review'; else await route();
      }
    } catch (e) { toast(e.message, 'error'); }
    await loadState().catch(() => {});
    renderHeader();
  }

  // ---------------------------------------------------------------------------
  // Review time tracking
  // ---------------------------------------------------------------------------
  async function ensureReviewSession() {
    if (!S.run || S.run.status !== 'ready' || S.sessions[S.run.id]) return;
    try { S.sessions[S.run.id] = (await post(`/api/runs/${S.run.id}/review/start`)).session_id; } catch { /* not critical */ }
  }
  function pingReview() {
    if (!S.run || document.hidden) return;
    const id = S.sessions[S.run.id];
    if (id) post(`/api/review-sessions/${id}/ping`).catch(() => {});
  }
  setInterval(pingReview, 30000);

  // ---------------------------------------------------------------------------
  // Small view helpers
  // ---------------------------------------------------------------------------
  function sparkline(history, w = 64, h = 24) {
    const v = (history || []).map(p => p.units);
    if (v.length < 2) return '<span class="muted small">–</span>';
    const min = Math.min(...v); const max = Math.max(...v);
    const span = max - min || 1;
    const pts = v.map((y, i) => [(i / (v.length - 1)) * (w - 4) + 2, h - 3 - ((y - min) / span) * (h - 6)]);
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const last = pts[pts.length - 1];
    return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="12-week sales from ${v[0]} to ${v[v.length - 1]}"><path d="${d}" fill="none" stroke="#0f5f5a" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${last[0]}" cy="${last[1]}" r="2.2" fill="#0f5f5a"/></svg>`;
  }

  function limitsFor(rec) {
    const r = S.run?.rules;
    if (!r) return null;
    const per = String(rec.sku?.Perishability || '').toUpperCase() === String(r.perishables?.perishability_value || 'High').toUpperCase() && r.perishables?.enabled !== false;
    return per ? { min: r.perishables.min_weeks_of_cover, max: r.perishables.max_weeks_of_cover, per: true } : { min: r.stockout_risk.min_weeks_of_cover, max: r.overstock_risk.max_weeks_of_cover, per: false };
  }

  function coverHtml(rec) {
    const lim = limitsFor(rec);
    const c = rec.weeks_of_cover;
    let cls = '';
    if (lim && c !== null) cls = c < lim.min ? 'cover-low' : c > lim.max ? 'cover-high' : '';
    return `<div class="cover-cell"><span class="${cls}">${fmt.dec1(c)}</span>${lim ? `<div class="limit">${lim.min}–${lim.max} wk${lim.per ? ' · perishable' : ''}</div>` : ''}</div>`;
  }

  function emptyState(iconName, title, text, buttonHtml = '') {
    return `<div class="empty">${icon(iconName)}<h3>${esc(title)}</h3><p>${text}</p>${buttonHtml}</div>`;
  }
  const noRunHtml = () => `<div class="card">${emptyState('inbox', 'No runs yet', 'Click <b>Run now</b> to load the latest SAP export files, clean them, and prepare recommendations. Runs also happen automatically on the scheduled days while the app is open.', '<button class="btn btn-primary" type="button" data-action="run-now">' + icon('play') + 'Run now</button>')}</div>`;

  function skeletonTable(cols = 8, rows = 8) {
    return `<table class="data"><tbody>${Array.from({ length: rows }, () => `<tr class="skel-row">${Array.from({ length: cols }, (_, i) => `<td><div class="skeleton" style="width:${[70, 50, 40, 40, 50, 40, 60, 50][i % 8]}%"></div></td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }
  function skeletonPage() {
    return `<div class="page-head"><div><div class="skeleton" style="width:240px;height:22px"></div><div class="skeleton" style="width:320px;height:13px;margin-top:8px"></div></div></div>
      <div class="stat-grid">${'<div class="card stat"><div class="skeleton" style="width:50%;height:12px"></div><div class="skeleton" style="width:30%;height:24px;margin-top:10px"></div></div>'.repeat(4)}</div>
      <div class="card section">${skeletonTable()}</div>`;
  }

  // ---------------------------------------------------------------------------
  // Review page
  // ---------------------------------------------------------------------------
  const ACTION_PRIORITY = { REORDER_IMMEDIATE: 0, REORDER: 1, PAUSE: 2, NO_ACTION: 3 };
  const reviewRecs = () => S.recs.filter(r => !r.is_exception);

  function visibleRecs() {
    let rows = reviewRecs();
    const f = S.filter;
    if (f === 'none') rows = rows.filter(r => !r.flags.length);
    else if (f === 'pending') rows = rows.filter(r => r.status === 'pending');
    else if (f !== 'all') rows = rows.filter(r => r.flags.includes(f));
    if (S.search) {
      const q = S.search.toLowerCase();
      rows = rows.filter(r => r.sku_id.toLowerCase().includes(q) || String(r.sku?.SKU_Name || '').toLowerCase().includes(q));
    }
    const { key, dir } = S.sort;
    const val = (r) => {
      if (key === 'priority') return [ACTION_PRIORITY[r.action] ?? 9, r.weeks_of_cover ?? 0];
      if (key === 'sku_id') return r.sku_id;
      if (key === 'action') return ACTION_PRIORITY[r.action] ?? 9;
      if (key === 'status') return r.status;
      if (key === 'quantity') return r.decided_qty ?? r.quantity;
      return r[key] ?? -Infinity;
    };
    return [...rows].sort((a, b) => {
      const x = val(a); const y = val(b);
      if (Array.isArray(x)) return (x[0] - y[0] || x[1] - y[1]) * dir;
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
  }

  function statsHtml() {
    const recs = reviewRecs();
    const decided = recs.filter(r => r.status !== 'pending');
    const approved = recs.filter(r => r.status === 'approved').length;
    const overrides = recs.filter(r => ['edited', 'rejected', 'alternative'].includes(r.status)).length;
    const openExc = S.excs.filter(e => e.status === 'open').length;
    const pct = recs.length ? Math.round((decided.length / recs.length) * 100) : 0;
    return `<div class="stat-grid" id="stats">
      <div class="card stat"><div class="stat-label">SKUs reviewed</div><div class="stat-value"><span data-count="${decided.length}">0</span><span class="muted" style="font-size:16px;font-weight:500"> / ${recs.length}</span></div><div class="bar"><span style="width:${pct}%"></span></div></div>
      <div class="card stat"><div class="stat-label">${icon('check')}Approved unchanged</div><div class="stat-value" data-count="${approved}">0</div><div class="stat-sub">${decided.length ? Math.round((approved / decided.length) * 100) + '% of decisions' : 'No decisions yet'}</div></div>
      <div class="card stat"><div class="stat-label">Overrides</div><div class="stat-value" data-count="${overrides}">0</div><div class="stat-sub">Changed, rejected or alternative</div></div>
      <div class="card stat"><div class="stat-label">Open exceptions</div><div class="stat-value" data-count="${openExc}" style="${openExc ? 'color:var(--violet)' : ''}">0</div><div class="stat-sub">${openExc ? '<a href="#/exceptions">Decide them</a> before draft POs' : 'None waiting'}</div></div>
    </div>`;
  }

  function cleaningHtml() {
    const c = S.run.cleaning_summary;
    if (!c) return '';
    const types = Object.entries(c.by_type || {});
    const TYPE_TEXT = {
      ID_FORMAT: 'IDs tidied', BAD_WEEK: 'unreadable weeks', FUTURE_WEEK: 'unfinished weeks', UNKNOWN_SKU: 'unknown SKU rows', BLANK_SALES: 'blank sales',
      NEGATIVE_SALES: 'negative sales', DUPLICATE_ROW: 'duplicates', CONFLICTING_DUPLICATE: 'conflicting duplicates', MISSING_WEEK: 'missing weeks',
      BAD_INVENTORY: 'bad stock figures', STALE_INVENTORY: 'out-of-date stock', MISSING_INVENTORY: 'missing stock', DUPLICATE_MASTER: 'master duplicates',
      BAD_MASTER_VALUE: 'bad master values', UNKNOWN_DISTRIBUTOR: 'unknown distributors', BAD_CALENDAR: 'bad calendar rows',
    };
    const rowsRead = Object.values(c.rows_read || {}).reduce((a, b) => a + b, 0);
    return `<div class="card card-pad cleaning">
      <div>
        <h3>${icon('clean')}Data cleaning</h3>
        <p class="muted small" style="margin-top:4px">${fmt.int(rowsRead)} rows read · ${c.problems_found ? `${c.problems_found} problem${c.problems_found === 1 ? '' : 's'} found, fixes proposed by ${c.fixed_by === 'gemini' ? 'Gemini' : 'the default rules (Gemini unavailable)'}` : 'no problems found'}</p>
      </div>
      <div class="cleaning-chips">
        ${types.length ? types.map(([t, n]) => `<span class="chip"><b>${n}</b> ${esc(TYPE_TEXT[t] || t)}</span>`).join('') : '<span class="chip">Data passed every check</span>'}
        ${c.sent_to_raghav ? `<span class="chip warn"><b>${c.sent_to_raghav}</b> sent to you as exceptions</span>` : ''}
      </div>
      <div>${c.problems_found ? '<button class="btn btn-sm" type="button" data-action="cleaning-log">View every change</button>' : ''}</div>
    </div>`;
  }

  async function renderReview(page) {
    if (!S.run) { page.innerHTML = `<div class="page-head"><div><h1>Review recommendations</h1></div></div>${noRunHtml()}`; return; }
    if (S.run.status === 'running') { page.innerHTML = `<div class="page-head"><div><h1>Review recommendations</h1></div></div><div class="card">${emptyState('clock', 'Run in progress', 'The data is being cleaned and the recommendations prepared. This page will update when it finishes.')}</div>`; return; }
    ensureReviewSession();
    const locked = runLocked();
    const recs = reviewRecs();
    const counts = { all: recs.length, STOCKOUT_RISK: 0, OVERSTOCK_RISK: 0, HIGH_DEMAND: 0, none: 0, pending: 0 };
    for (const r of recs) { r.flags.forEach(f => counts[f]++); if (!r.flags.length) counts.none++; if (r.status === 'pending') counts.pending++; }
    const filters = [['all', 'All'], ['STOCKOUT_RISK', 'Stockout risk'], ['OVERSTOCK_RISK', 'Overstock'], ['HIGH_DEMAND', 'High demand'], ['none', 'No flags'], ['pending', 'Pending']];
    const openExc = S.excs.filter(e => e.status === 'open').length;
    page.innerHTML = `
      <div class="page-head">
        <div><h1>Review recommendations</h1><p>Run #${S.run.id} · ${S.run.sku_count} SKUs · sales up to ${esc(S.run.latest_week || '–')} · ${S.run.trigger === 'schedule' ? 'scheduled run' : 'started manually'} ${fmt.dateTime(S.run.started_at)}</p></div>
      </div>
      ${locked ? `<div class="notice info" style="margin-bottom:16px">${icon('lock')}<div class="notice-body">Draft POs have been created for this run, so its decisions are locked. <a href="#/pos">View draft POs</a></div></div>` : ''}
      ${S.run.ai_status === 'rules_only' ? `<div class="notice error" style="margin-bottom:16px">${icon('alert')}<div class="notice-body"><b>AI unavailable – rules only.</b> ${esc(S.run.ai_note || '')} Recommendations below come from the rule checker, which applies rules.yaml exactly.</div></div>` : ''}
      ${cleaningHtml()}
      <div class="section">${statsHtml()}</div>
      ${openExc && !locked ? `<div class="notice violet section">${icon('exception')}<div class="notice-body"><b>${openExc} item${openExc === 1 ? '' : 's'} need${openExc === 1 ? 's' : ''} your decision.</b> They are not in this table and are never auto-recommended. <a href="#/exceptions">Go to exceptions</a></div></div>` : ''}
      <div class="card section" id="rec-card">
        <div class="toolbar">
          <div class="filters" role="group" aria-label="Filter by flag">
            ${filters.map(([k, label]) => `<button type="button" class="filter-btn" data-filter="${k}" aria-pressed="${S.filter === k}">${k in FLAG_TEXT ? icon(FLAG_ICON[k]) : ''}${label} <span class="count">${counts[k]}</span></button>`).join('')}
          </div>
          <div class="toolbar-right">
            <label class="search">${icon('search')}<span class="sr-only" hidden>Search SKUs</span><input class="input" id="rec-search" type="search" placeholder="Search SKU or name" value="${esc(S.search)}" aria-label="Search SKU or name"></label>
            ${locked ? '' : `<button class="btn btn-approve" type="button" data-action="approve-all" ${counts.pending ? '' : 'disabled'}>${icon('check')}Approve all pending (${counts.pending})</button>`}
          </div>
        </div>
        <div class="table-wrap" id="rec-table"></div>
        <div class="muted small" style="padding:10px 16px;border-top:1px solid var(--border)">Shortcuts: <kbd>J</kbd>/<kbd>K</kbd> next/previous · <kbd>Enter</kbd> details · <kbd>A</kbd> approve · <kbd>E</kbd> change quantity · <kbd>R</kbd> reject · <kbd>?</kbd> all shortcuts</div>
      </div>`;
    $$('[data-count]', page).forEach(el => Motion.countUp(el, Number(el.dataset.count)));
    renderRecTable(true);
  }

  const COLS = [
    ['sku_id', 'SKU'], [null, '12-week trend'], ['avg_12w', '12-wk avg', 'num'], ['avg_4w', '4-wk avg', 'num'], ['stock_on_hand', 'Stock', 'num'],
    ['weeks_of_cover', 'Weeks cover', 'num'], [null, 'Flags'], ['action', 'Recommendation'], ['status', 'Decision'],
  ];

  function recRowHtml(r, i) {
    const qty = ['edited', 'alternative', 'rejected'].includes(r.status) ? r.decided_qty : r.quantity;
    const act = ['edited', 'alternative', 'rejected'].includes(r.status) ? r.decided_action : r.action;
    return `<tr class="clickable${i === S.sel ? ' selected' : ''}" data-id="${r.id}" data-i="${i}" tabindex="-1" aria-selected="${i === S.sel}">
      <td class="sku-cell"><div class="sku-id">${esc(r.sku_id)}</div><div class="sku-name" title="${esc(r.sku?.SKU_Name)}">${esc(r.sku?.SKU_Name)}</div></td>
      <td>${sparkline(r.history)}</td>
      <td class="num">${fmt.dec1(r.avg_12w)}</td>
      <td class="num">${fmt.dec1(r.avg_4w)}</td>
      <td class="num">${fmt.int(r.stock_on_hand)}</td>
      <td class="num">${coverHtml(r)}</td>
      <td>${flagsHtml(r.flags)}</td>
      <td>${actionHtml(act, qty)}${r.status !== 'pending' && r.status !== 'approved' && act !== r.action ? `<div class="muted small">was ${esc(ACTION_TEXT[r.action])}${r.quantity ? ' · ' + fmt.int(r.quantity) : ''}</div>` : ''}</td>
      <td>${!runLocked() && r.status === 'pending' ? `<button class="btn btn-sm btn-approve" type="button" data-approve="${r.id}" aria-label="Approve ${esc(r.sku_id)}">${icon('check')}Approve</button>` : statusHtml(r.status)}</td>
    </tr>`;
  }

  function renderRecTable(animate) {
    const host = $('#rec-table');
    if (!host) return;
    const rows = visibleRecs();
    if (S.sel >= rows.length) S.sel = rows.length - 1;
    if (!rows.length) {
      host.innerHTML = emptyState('search', reviewRecs().length ? 'Nothing matches this filter' : 'No SKUs to review', reviewRecs().length ? 'Try another filter or clear the search box.' : 'Every SKU in this run is an exception. Decide them on the Exceptions page.');
      return;
    }
    const th = COLS.map(([key, label, cls]) => {
      if (!key) return `<th class="${cls || ''}" scope="col">${label}</th>`;
      const sorted = S.sort.key === key;
      return `<th class="${cls || ''}" scope="col" ${sorted ? `aria-sort="${S.sort.dir > 0 ? 'ascending' : 'descending'}"` : ''}><button type="button" data-sort="${key}">${label}<span class="sort">${sorted ? (S.sort.dir > 0 ? '▲' : '▼') : '▲'}</span></button></th>`;
    }).join('');
    host.innerHTML = `<table class="data" aria-label="Recommendations"><thead><tr>${th}</tr></thead><tbody>${rows.map(recRowHtml).join('')}</tbody></table>`;
    if (animate) Motion.rows($$('tbody tr', host));
  }

  function refreshRow(recId, flashKind) {
    const rows = visibleRecs();
    const i = rows.findIndex(r => r.id === recId);
    const tr = $(`#rec-table tr[data-id="${recId}"]`);
    if (tr && i >= 0) {
      tr.outerHTML = recRowHtml(rows[i], i);
      Motion.flash($(`#rec-table tr[data-id="${recId}"]`), FLASH[flashKind]);
    } else renderRecTable(false);
    const stats = $('#stats');
    if (stats) { stats.outerHTML = statsHtml(); $$('#stats [data-count]').forEach(el => { el.textContent = fmt.int(Number(el.dataset.count)); }); }
    const pending = reviewRecs().filter(r => r.status === 'pending').length;
    const allBtn = $('[data-action="approve-all"]');
    if (allBtn) { allBtn.disabled = !pending; allBtn.innerHTML = `${icon('check')}Approve all pending (${pending})`; }
    const pf = $('[data-filter="pending"] .count');
    if (pf) pf.textContent = pending;
  }

  function selectRow(i, { scroll = true } = {}) {
    const rows = visibleRecs();
    if (!rows.length) return;
    S.sel = Math.max(0, Math.min(rows.length - 1, i));
    $$('#rec-table tbody tr').forEach(tr => {
      const on = Number(tr.dataset.i) === S.sel;
      tr.classList.toggle('selected', on);
      tr.setAttribute('aria-selected', on);
      if (on && scroll) tr.scrollIntoView({ block: 'nearest' });
    });
    if (S.panelRecId) openPanel(rows[S.sel].id, { animate: false });
  }

  async function decide(recId, body, { advance = false } = {}) {
    try {
      const updated = await post(`/api/recommendations/${recId}/decision`, body);
      const r = S.recs.find(x => x.id === recId);
      Object.assign(r, {
        status: updated.status, decided_action: updated.decided_action, decided_qty: updated.decided_qty,
        last_decision: { decided_at: new Date().toISOString(), override_reason: updated.status === 'approved' ? null : body.reason || null },
      });
      pingReview();
      const kind = updated.status === 'approved' ? 'approved' : updated.status === 'rejected' ? 'rejected' : 'override';
      refreshRow(recId, kind);
      if (S.panelRecId === recId) openPanel(recId, { animate: false });
      if (advance) {
        const rows = visibleRecs();
        const next = rows.findIndex((x, idx) => idx > S.sel && x.status === 'pending');
        if (next >= 0) selectRow(next);
      }
      return true;
    } catch (e) { toast(e.message, 'error'); return false; }
  }

  // ---------------------------------------------------------------------------
  // Side panel
  // ---------------------------------------------------------------------------
  function answerBlock(title, iconName, flags, action, qty, reason, diff) {
    if (!action) return `<div class="col"><h4>${icon(iconName)}${title}</h4><p class="muted">No answer for this SKU${title.startsWith('Gemini') ? ' (Gemini was not used or was unavailable).' : '.'}</p></div>`;
    return `<div class="col${diff ? ' diff' : ''}"><h4>${icon(iconName)}${title}</h4><div class="answer">${esc(ACTION_TEXT[action] || action)}${qty ? ' · ' + fmt.int(qty) : ''}</div><div style="margin-bottom:8px">${flagsHtml(flags)}</div><p>${esc(reason || '')}</p></div>`;
  }

  function numbersKv(r) {
    const lim = limitsFor(r);
    const items = [
      ['12-week avg / week', fmt.dec1(r.avg_12w)], ['4-week avg / week', fmt.dec1(r.avg_4w)], ['4-wk vs 12-wk', r.ratio_4w_12w ? fmt.signedPct(r.ratio_4w_12w - 1) : '–'],
      ['Stock on hand', fmt.int(r.stock_on_hand)], ['Weeks of cover', fmt.dec1(r.weeks_of_cover) + (S.run.festival ? ' <span class="muted small">with uplift</span>' : '')], ['Cover without uplift', fmt.dec1(r.weeks_of_cover_no_uplift)],
      [`Latest week (${esc(r.latest_week || '–')})`, fmt.int(r.latest_week_units)], ['Latest vs 4-wk avg', fmt.signedPct(r.swing_vs_4w)], ['Weeks of history', fmt.int(r.weeks_of_history)],
      ['Standard reorder qty', fmt.int(r.sku?.Standard_Reorder_Qty)], ['Cover limits', lim ? `${lim.min}–${lim.max} wk` : '–'], ['Stock as of', fmt.date(r.inventory_as_of)],
    ];
    return `<div class="kv">${items.map(([k, v]) => `<div><div class="k">${k}</div><div class="v">${v}</div></div>`).join('')}</div>`;
  }

  function forecastHtml(r) {
    const f = r.forecast || [];
    if (!f.length) return '';
    const next = nextWeeks(r.latest_week);
    return `<div><div class="label-title">Forecast, next 4 weeks <span class="muted" style="text-transform:none;letter-spacing:0;font-weight:400">· ${r.llm_forecast ? 'Gemini' : 'simple 4-week average' + (S.run.festival ? ' with festival uplift' : '')}</span></div>
      <div class="forecast">${f.map((u, i) => `<div><div class="w">${esc(next[i] || 'Week ' + (i + 1))}</div><div class="u">${fmt.int(u)}</div></div>`).join('')}</div></div>`;
  }

  function nextWeeks(latest) {
    const m = /^(\d{4})-W(\d{2})$/.exec(latest || '');
    if (!m) return [];
    const out = []; let y = +m[1]; let w = +m[2];
    for (let i = 0; i < 4; i++) {
      w++;
      const dec28 = new Date(Date.UTC(y, 11, 28)); const t = new Date(dec28); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7) + 3);
      const maxW = Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
      if (w > maxW) { w = 1; y++; }
      out.push(`${y}-W${String(w).padStart(2, '0')}`);
    }
    return out;
  }

  function openPanel(recId, { animate = true, focus = null } = {}) {
    const r = S.recs.find(x => x.id === recId);
    if (!r) return;
    S.panelRecId = recId;
    const panel = $('#side-panel');
    const locked = runLocked();
    const mismatch = r.llm_action && (r.llm_action !== r.rule_action || r.llm_qty !== r.rule_qty || JSON.stringify(r.llm_flags) !== JSON.stringify(r.rule_flags));
    const decidedNote = r.status !== 'pending'
      ? `<div class="notice ${r.status === 'approved' ? 'ok' : r.status === 'rejected' ? 'error' : 'info'}">${icon(r.status === 'rejected' ? 'x' : 'check')}<div class="notice-body"><b>${STATUS[r.status].text}:</b> ${esc(ACTION_TEXT[r.decided_action] || r.decided_action)}${r.decided_qty ? ' · ' + fmt.int(r.decided_qty) + ' units' : ''}${r.last_decision?.override_reason ? `<br><span class="small">Reason: ${esc(r.last_decision.override_reason)}</span>` : ''}${r.last_decision ? `<br><span class="small muted">${fmt.dateTime(r.last_decision.decided_at)}</span>` : ''}${locked ? '' : '<br><span class="small">You can still change this decision below.</span>'}</div></div>`
      : '';
    panel.innerHTML = `
      <div class="panel-head">
        <div><h2>${esc(r.sku_id)} · ${esc(r.sku?.SKU_Name)}</h2><div class="sub">${esc(r.sku?.Category)} · ${esc(r.sku?.Perishability)} perishability · Distributor ${esc(r.sku?.Distributor_ID)}</div></div>
        <button class="icon-btn" type="button" data-action="close-panel" aria-label="Close details (Esc)">${icon('x')}</button>
      </div>
      <div class="panel-body">
        <div style="display:flex;gap:10px;align-items:center;justify-content:space-between"><div>${actionHtml(r.action, r.quantity)}</div>${statusHtml(r.status)}</div>
        ${decidedNote}
        ${numbersKv(r)}
        ${forecastHtml(r)}
        <div><div class="label-title">Reasoning</div><div class="compare">
          ${answerBlock('Gemini', 'cpu', r.llm_flags || [], r.llm_action, r.llm_qty, r.llm_reason, mismatch)}
          ${answerBlock('Rule checker', 'rules', r.rule_flags, r.rule_action, r.rule_qty, r.rule_reason, mismatch)}
        </div></div>
        <div><div class="label-title">Alternatives</div>
          ${(r.alternatives || []).length ? `<div class="alt-list">${r.alternatives.map((a, i) => `<div class="alt"><div><div class="alt-main">${esc(ACTION_TEXT[a.action] || a.action)}${a.quantity ? ' · ' + fmt.int(a.quantity) : ' · 0'}</div><p>${esc(a.reason)}</p></div>${locked ? '' : `<button class="btn btn-sm" type="button" data-alt="${i}">Use this</button>`}</div>`).join('')}</div>` : '<p class="muted small">No alternatives for this SKU.</p>'}
        </div>
      </div>
      ${locked ? '' : `<div class="panel-foot"><div class="decision-box">
        <div class="field"><label for="p-reason">Reason <span class="muted">· required to change the quantity, reject, or use an alternative</span></label><textarea class="textarea" id="p-reason" rows="2" placeholder="e.g. Distributor confirmed a promotion next week"></textarea><div class="field-error" id="p-reason-err" hidden></div></div>
        <div class="decision-row">
          <button class="btn btn-approve" type="button" data-action="panel-approve">${icon('check')}Approve${r.quantity ? ' ' + fmt.int(r.quantity) : ''} <kbd>A</kbd></button>
          <div class="qty-group"><input class="input" id="p-qty" type="number" min="0" step="1" value="${r.status === 'edited' ? r.decided_qty : r.quantity}" aria-label="New quantity"><button class="btn" type="button" data-action="panel-edit">Change qty <kbd>E</kbd></button></div>
          <button class="btn btn-reject" type="button" data-action="panel-reject">${icon('x')}Reject <kbd>R</kbd></button>
        </div>
      </div></div>`}`;
    const wasHidden = panel.hidden;
    panel.hidden = false;
    $('#panel-backdrop').hidden = false;
    if (wasHidden && animate) Motion.panelIn(panel);
    if (focus === 'qty') { const q = $('#p-qty'); q && (q.focus(), q.select()); } else if (focus === 'reason') $('#p-reason')?.focus();
    else if (wasHidden) panel.querySelector('[data-action="close-panel"]').focus({ preventScroll: true });
  }

  function closePanel() {
    const panel = $('#side-panel');
    if (panel.hidden) return;
    S.panelRecId = null;
    Motion.panelOut(panel, () => { panel.hidden = true; panel.innerHTML = ''; });
    $('#panel-backdrop').hidden = true;
    const tr = $('#rec-table tr.selected');
    if (tr) tr.focus({ preventScroll: true });
  }

  function panelReason() {
    const ta = $('#p-reason');
    const v = ta ? ta.value.trim() : '';
    const err = $('#p-reason-err');
    if (v.length < 3) {
      if (ta) { ta.classList.add('invalid'); ta.focus(); }
      if (err) { err.hidden = false; err.textContent = 'Please write a short reason. Every override needs one so your judgment is recorded.'; }
      return null;
    }
    return v;
  }

  // ---------------------------------------------------------------------------
  // Exceptions page
  // ---------------------------------------------------------------------------
  function excOptions(e, rec) {
    if (!rec) return [{ choice: 'acknowledge', text: 'Acknowledge – I have checked this and will deal with the data at source', qty: null }];
    const opts = [];
    if (rec.rule_action && rec.rule_action !== 'EXCEPTION') opts.push({ choice: 'rules', text: `Use the rule checker's answer: ${ACTION_TEXT[rec.rule_action]}`, qty: rec.rule_qty });
    if (rec.llm_action && rec.llm_action !== 'EXCEPTION') opts.push({ choice: 'gemini', text: `Use Gemini's answer: ${ACTION_TEXT[rec.llm_action]}`, qty: rec.llm_qty });
    (rec.alternatives || []).forEach((a, i) => opts.push({ choice: 'alternative', idx: i, text: `${ACTION_TEXT[a.action] || a.action}: ${a.reason}`, qty: a.quantity }));
    opts.push({ choice: 'custom', text: 'Order a quantity I choose', qty: 'input' });
    opts.push({ choice: 'no_order', text: 'Do not order this time', qty: 0 });
    return opts;
  }

  function excCardHtml(e) {
    const rec = e.recommendation_id ? S.recs.find(r => r.id === e.recommendation_id) : null;
    if (e.status === 'decided') {
      return `<div class="card exc-card" data-exc="${e.id}"><div class="exc-decided">
        <div><div style="display:flex;gap:8px;align-items:center"><b>${esc(e.sku_id)}</b> ${rec ? `<span class="muted">${esc(rec.sku?.SKU_Name)}</span>` : ''}<span class="flag flag-APPROVED">${icon('check')}Decided</span></div>
        <div class="note">${esc(ACTION_TEXT[e.decision_action] || e.decision_action)}${e.decision_qty ? ' · ' + fmt.int(e.decision_qty) + ' units' : ''} — “${esc(e.note)}”</div></div>
        ${runLocked() ? '' : `<button class="btn btn-sm" type="button" data-reopen="${e.id}">Change</button>`}
      </div></div>`;
    }
    const opts = excOptions(e, rec);
    const nums = rec ? `<div class="muted small">Stock ${fmt.int(rec.stock_on_hand)} · ${fmt.dec1(rec.weeks_of_cover)} weeks of cover · 12-wk avg ${fmt.dec1(rec.avg_12w)} · 4-wk avg ${fmt.dec1(rec.avg_4w)} · ${rec.weeks_of_history} weeks of history</div>` : '';
    const compare = rec ? `<div class="compare">${answerBlock('Gemini', 'cpu', rec.llm_flags || [], rec.llm_action, rec.llm_qty, rec.llm_reason, e.types.includes('LLM_RULE_MISMATCH'))}${answerBlock('Rule checker', 'rules', rec.rule_flags, rec.rule_action, rec.rule_qty, rec.rule_reason, e.types.includes('LLM_RULE_MISMATCH'))}</div>` : '';
    return `<div class="card exc-card" data-exc="${e.id}">
      <div class="exc-head">
        <div><div style="display:flex;gap:8px;align-items:center"><b>${esc(e.sku_id)}</b>${rec ? `<span class="muted">${esc(rec.sku?.SKU_Name)}</span>` : '<span class="muted">Not in the SKU master</span>'}</div>${nums}</div>
        <div class="flags" style="justify-content:flex-end">${e.types.map(t => `<span class="flag flag-EXCEPTION">${icon('exception')}${esc(EXC_INFO[t]?.title || t)}</span>`).join('')}</div>
      </div>
      <div class="exc-body">
        <div class="exc-left"><div class="why"><div class="why-title">Why you are needed</div><ul>${e.details.map(d => `<li>${esc(d.text)}</li>`).join('')}</ul></div>
        ${compare}</div>
        <div class="exc-right">${runLocked() ? '<p class="muted small">This run is locked.</p>' : `
        <fieldset class="options" style="border:0;padding:0;margin:0"><legend class="field-label" style="margin-bottom:6px">Your decision</legend>
          ${opts.map((o, i) => `<label class="option"><input type="radio" name="exc-${e.id}" value="${i}" data-choice="${o.choice}" ${o.idx !== undefined ? `data-idx="${o.idx}"` : ''}><span class="opt-text">${esc(o.text)}</span>${o.qty === 'input' ? `<input class="input" type="number" min="0" step="1" placeholder="Qty" data-custom-qty aria-label="Custom quantity for ${esc(e.sku_id)}">` : o.qty !== null ? `<span class="opt-qty">${fmt.int(o.qty)}</span>` : ''}</label>`).join('')}
        </fieldset>
        <div class="field"><label for="note-${e.id}">Note <span class="muted">(required)</span></label><textarea class="textarea" id="note-${e.id}" rows="2" placeholder="What you decided and why"></textarea><div class="field-error" hidden></div></div>
        <div><button class="btn btn-primary" type="button" data-decide-exc="${e.id}">Save decision</button></div>`}</div>
      </div>
    </div>`;
  }

  async function renderExceptions(page) {
    if (!S.run) { page.innerHTML = `<div class="page-head"><div><h1>Exceptions</h1></div></div>${noRunHtml()}`; return; }
    ensureReviewSession();
    const open = S.excs.filter(e => e.status === 'open');
    const groups = EXC_ORDER.map(t => ({ t, items: S.excs.filter(e => e.primary_type === t) })).filter(g => g.items.length);
    page.innerHTML = `
      <div class="page-head"><div><h1>Exceptions</h1><p>Items the system will not recommend on its own. Each one needs your decision and a note. Run #${S.run.id}.</p></div></div>
      ${S.excs.length === 0
        ? `<div class="card">${emptyState('check', 'No exceptions in this run', 'Every SKU was handled by the rules. Review the recommendations, then create draft POs.', '<a class="btn" href="#/review">Go to review</a>')}</div>`
        : `<div class="notice ${open.length ? 'violet' : 'ok'}">${icon(open.length ? 'exception' : 'check')}<div class="notice-body">${open.length ? `<b>${open.length} of ${S.excs.length} still open.</b> Draft POs can only be created once every exception has a decision.` : '<b>All exceptions decided.</b> You can now create draft POs.'} ${open.length ? '' : '<a href="#/pos">Go to draft POs</a>'}</div></div>
           ${groups.map(g => `<div class="exc-group"><div class="exc-group-head"><h2>${esc(EXC_INFO[g.t].title)}</h2><span class="muted small">${g.items.length}</span><p>${esc(EXC_INFO[g.t].why)}</p></div><div class="exc-grid">${g.items.map(excCardHtml).join('')}</div></div>`).join('')}`}`;
    Motion.rows($$('.exc-card', page));
  }

  async function decideException(id) {
    const card = $(`[data-exc="${id}"]`);
    const sel = $('input[type=radio]:checked', card);
    const note = $('textarea', card);
    const err = $('.field-error', card);
    const showErr = (m, el) => { err.hidden = false; err.textContent = m; if (el) { el.classList.add('invalid'); el.focus(); } };
    if (!sel) { showErr('Choose one of the options above.'); $('input[type=radio]', card)?.focus(); return; }
    if (note.value.trim().length < 3) { showErr('Please add a note. Every exception decision needs one.', note); return; }
    const body = { choice: sel.dataset.choice, note: note.value.trim() };
    if (sel.dataset.idx !== undefined) body.alternativeIndex = Number(sel.dataset.idx);
    if (body.choice === 'custom') {
      const q = $('[data-custom-qty]', card);
      if (q.value === '') { showErr('Enter the quantity you want to order.', q); return; }
      body.quantity = Number(q.value);
    }
    try {
      const updated = await post(`/api/exceptions/${id}/decision`, body);
      const e = S.excs.find(x => x.id === id);
      Object.assign(e, updated);
      const rec = S.recs.find(r => r.id === e.recommendation_id);
      if (rec) Object.assign(rec, { status: 'exception_decided', decided_action: updated.decision_action, decided_qty: updated.decision_qty });
      pingReview();
      Motion.collapse(card, () => {
        card.outerHTML = excCardHtml(e);
        Motion.flash($(`[data-exc="${id}"] .exc-decided`), FLASH.approved);
        renderHeader();
        const open = S.excs.filter(x => x.status === 'open').length;
        const n = $('.page > .notice');
        if (n) {
          n.className = `notice ${open ? 'violet' : 'ok'}`;
          n.innerHTML = `${icon(open ? 'exception' : 'check')}<div class="notice-body">${open ? `<b>${open} of ${S.excs.length} still open.</b> Draft POs can only be created once every exception has a decision.` : '<b>All exceptions decided.</b> You can now create draft POs. <a href="#/pos">Go to draft POs</a>'}</div>`;
        }
      });
    } catch (ex) { showErr(ex.message); }
  }

  // ---------------------------------------------------------------------------
  // Draft POs page
  // ---------------------------------------------------------------------------
  async function renderPOs(page) {
    if (!S.run) { page.innerHTML = `<div class="page-head"><div><h1>Draft purchase orders</h1></div></div>${noRunHtml()}`; return; }
    const [pos, all] = await Promise.all([get(`/api/runs/${S.run.id}/draft-pos`), get('/api/draft-pos')]);
    const g = S.run.gate;
    const created = S.run.status === 'po_created';
    const byPo = new Map();
    for (const p of pos) { if (!byPo.has(p.po_number)) byPo.set(p.po_number, []); byPo.get(p.po_number).push(p); }
    const blockedText = g.open_exceptions
      ? `${g.open_exceptions} exception${g.open_exceptions === 1 ? '' : 's'} still need${g.open_exceptions === 1 ? 's' : ''} a decision. <a href="#/exceptions">Decide them</a> first.`
      : g.approved_lines === 0 ? 'No lines are approved with a quantity above zero yet. Approve recommendations on the Review page.' : '';
    page.innerHTML = `
      <div class="page-head"><div><h1>Draft purchase orders</h1><p>Only approved lines become draft POs, grouped by ${S.app?.po_group_by === 'Distributor_ID' || !S.app?.po_group_by ? 'distributor' : esc(S.app.po_group_by)}. Procurement imports the file into Zoho Inventory; nothing is sent automatically.</p></div></div>
      ${created ? '' : `<div class="card card-pad gate">
        <div class="gate-item ${g.open_exceptions ? 'blocked' : ''}"><div class="k">Open exceptions</div><div class="v">${g.open_exceptions}</div></div>
        <div class="gate-item"><div class="k">Approved lines to order</div><div class="v">${g.approved_lines}</div></div>
        <div class="gate-item"><div class="k">Lines not yet decided</div><div class="v">${g.undecided_lines}</div><div class="muted small">${g.undecided_lines ? 'These will not be included' : ''}</div></div>
        <div><button class="btn btn-primary" type="button" data-action="create-pos" ${blockedText ? 'disabled aria-disabled="true"' : ''}>${icon('po')}Create draft POs</button></div>
      </div>
      ${blockedText ? `<div class="notice ${g.open_exceptions ? 'violet' : 'info'} section" style="margin-top:12px">${icon(g.open_exceptions ? 'lock' : 'info')}<div class="notice-body">${blockedText}</div></div>` : ''}`}
      ${created ? `<div class="notice ok">${icon('check')}<div class="notice-body"><b>Draft POs created for run #${S.run.id}.</b> Download the file and send it to procurement for import into Zoho Inventory. <a class="btn btn-sm" style="margin-left:8px" href="/api/runs/${S.run.id}/draft-pos.csv" download>${icon('down')}Download CSV for Zoho</a></div></div>` : ''}
      ${[...byPo].map(([po, lines]) => `<div class="card po-card section">
        <div class="card-head"><div><h3>${esc(po)} · ${esc(lines[0].party_name)}</h3><div class="muted small">${esc(lines[0].party_id)} · dated ${fmt.date(lines[0].po_date)} · status: draft</div></div><div class="muted small">${lines.length} line${lines.length === 1 ? '' : 's'} · ${fmt.int(lines.reduce((a, l) => a + l.quantity, 0))} units</div></div>
        <div class="table-wrap"><table class="data"><thead><tr><th>SKU</th><th>Item name</th><th class="num">Quantity</th><th>Unit</th><th>Status</th></tr></thead><tbody>
        ${lines.map(l => `<tr><td><b>${esc(l.sku_id)}</b></td><td>${esc(l.item_name)}</td><td class="num">${fmt.int(l.quantity)}</td><td>${esc(l.unit)}</td><td><span class="flag flag-NONE">Draft</span></td></tr>`).join('')}
        </tbody></table></div></div>`).join('')}
      ${!created && !pos.length ? `<div class="card section">${emptyState('po', 'No draft POs for this run yet', 'When every exception is decided and you have approved the lines you want, click <b>Create draft POs</b>.')}</div>` : ''}
      <div class="section"><div class="section-head"><h2>All draft PO files</h2></div>
      <div class="card">${all.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Run</th><th>PO number</th><th>Party</th><th>Date</th><th class="num">Lines</th><th class="num">Units</th><th></th></tr></thead><tbody>
        ${all.map(p => `<tr><td>#${p.run_id}</td><td>${esc(p.po_number)}</td><td>${esc(p.party_name)} <span class="muted small">${esc(p.party_id)}</span></td><td>${fmt.date(p.po_date)}</td><td class="num">${p.lines}</td><td class="num">${fmt.int(p.units)}</td><td class="num"><a href="/api/runs/${p.run_id}/draft-pos.csv" download>Download</a></td></tr>`).join('')}
      </tbody></table></div>` : emptyState('file', 'No draft POs yet', 'Files appear here once they are created from approved lines.')}</div></div>`;
    Motion.rows($$('.po-card', page));
  }

  async function createPOs() {
    const g = S.run.gate;
    const msg = g.undecided_lines
      ? `${g.undecided_lines} line(s) are still undecided and will NOT be included. Create draft POs from the ${g.approved_lines} approved line(s)? Decisions for this run will then be locked.`
      : `Create draft POs from ${g.approved_lines} approved line(s)? Decisions for this run will then be locked.`;
    if (!confirm(msg)) return;
    try {
      const r = await post(`/api/runs/${S.run.id}/draft-pos`);
      toast(`${r.poCount} draft PO${r.poCount === 1 ? '' : 's'} created with ${r.lineCount} line${r.lineCount === 1 ? '' : 's'}.`, 'ok');
      await loadRun();
      await route(false);
    } catch (e) { toast(e.message, 'error'); }
  }

  // ---------------------------------------------------------------------------
  // Run history
  // ---------------------------------------------------------------------------
  const RUN_STATUS = { running: ['pending', 'Running'], ready: ['exception', 'In review'], failed: ['rejected', 'Failed'], po_created: ['approved', 'POs created'] };
  async function renderRuns(page) {
    page.innerHTML = `<div class="page-head"><div><h1>Run history</h1><p>Every run is kept with its cleaning log, numbers, recommendations and decisions.</p></div></div><div class="card">${skeletonTable(9, 6)}</div>`;
    const [runs, files] = await Promise.all([get('/api/runs'), get('/api/data-files')]);
    page.innerHTML = `<div class="page-head"><div><h1>Run history</h1><p>Every run is kept with its cleaning log, numbers, recommendations and decisions.</p></div></div>
      ${dataFilesHtml(files)}
      <div class="section-head section"><h2>Runs</h2></div>
      <div class="card">${runs.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Run</th><th>Run date</th><th>Started</th><th>Trigger</th><th>Status</th><th>AI</th><th class="num">SKUs</th><th class="num">Decided</th><th class="num">Exceptions</th><th>Data as of</th><th></th></tr></thead><tbody>
      ${runs.map(r => {
        const st = RUN_STATUS[r.status] || ['pending', r.status];
        const ai = r.ai_status === 'rules_only' ? '<span class="badge ai-off">Rules only</span>' : r.ai_status === 'partial' ? '<span class="badge ai-partial">Partial</span>' : r.ai_status === 'ok' ? '<span class="badge ai-on">Gemini</span>' : '–';
        return `<tr${r.id === S.runId ? ' class="selected"' : ''}><td><b>#${r.id}</b></td><td>${fmt.date(r.run_date)}</td><td class="nowrap">${fmt.dateTime(r.started_at)}</td><td>${r.trigger === 'schedule' ? 'Scheduled' : 'Manual'}</td>
          <td><span class="status ${st[0]}"><span class="dot"></span>${st[1]}</span>${r.error ? `<div class="small" style="color:var(--red);max-width:320px">${esc(r.error)}</div>` : ''}</td><td>${ai}</td>
          <td class="num">${r.counts.skus || 0}</td><td class="num">${(r.counts.decided || 0)}</td><td class="num">${r.counts.exceptions || 0}${r.counts.open_exceptions ? ` <span class="muted small">(${r.counts.open_exceptions} open)</span>` : ''}</td><td>${fmt.date(r.data_as_of)}</td>
          <td class="num nowrap">${r.status === 'ready' || r.status === 'po_created' ? `<button class="btn btn-sm" type="button" data-open-run="${r.id}">Open</button> ` : ''}${r.status !== 'running' ? `<button class="btn btn-sm" type="button" data-log-run="${r.id}">Cleaning log</button>` : ''}</td></tr>`;
      }).join('')}</tbody></table></div>` : emptyState('history', 'No runs yet', 'Click <b>Run now</b> at the top right to make the first run.')}</div>`;
    Motion.rows($$('tbody tr', page));
  }

  // The SAP export files the next run will use, with an upload for new ones.
  function dataFilesHtml(files) {
    const SOURCE = {
      uploaded: ['approved', 'Uploaded'],
      folder: ['pending', 'From data folder'],
      sample: ['pending', 'Built-in sample'],
      missing: ['rejected', 'Missing'],
    };
    return `<div class="card">
      <div class="card-head"><div><h2>SAP export files</h2><div class="muted small">The next run uses these. Upload new files to replace them; select several at once, and they are matched by file name.</div></div>
        <label class="btn btn-primary" for="sap-upload" style="cursor:pointer">${icon('up')}Upload files<input id="sap-upload" type="file" accept=".csv,text/csv" multiple hidden></label></div>
      <div class="table-wrap"><table class="data"><thead><tr><th>File</th><th>Source</th><th class="num">Rows</th><th>Uploaded</th><th></th></tr></thead><tbody>
      ${files.map(f => { const st = SOURCE[f.source] || ['pending', f.source]; return `<tr><td><b>${esc(f.name)}</b>${f.optional ? ' <span class="muted small">(optional)</span>' : ''}<div class="muted small">${esc(f.columns.join(', '))}</div></td>
        <td><span class="status ${f.optional && f.source === 'missing' ? 'pending' : st[0]}"><span class="dot"></span>${f.optional && f.source === 'missing' ? 'Not provided' : st[1]}</span></td>
        <td class="num">${f.rows === undefined ? '–' : fmt.int(f.rows)}</td><td>${f.uploaded_at ? fmt.dateTime(f.uploaded_at) : '–'}</td>
        <td class="num">${f.source === 'uploaded' ? `<button class="btn btn-sm" type="button" data-unupload="${esc(f.name)}">Remove upload</button>` : ''}</td></tr>`; }).join('')}
      </tbody></table></div></div>`;
  }

  async function uploadSapFiles(list) {
    const files = [];
    for (const file of list) files.push({ name: file.name.trim().toLowerCase(), content: await file.text() });
    try {
      // One file per request keeps each request small.
      for (const f of files) await post('/api/data-files', { files: [f] });
      toast(`${files.length} file${files.length === 1 ? '' : 's'} uploaded. The next run will use ${files.length === 1 ? 'it' : 'them'}.`, 'ok');
    } catch (e) { toast(e.message, 'error'); }
    await route(false);
  }

  async function showCleaningLog(runId) {
    openModal(`Cleaning log · run #${runId}`, `<div style="padding:16px">${skeletonTable(6, 4)}</div>`);
    try {
      const rows = await get(`/api/runs/${runId}/cleaning`);
      $('#modal-body').innerHTML = rows.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>File / row</th><th>SKU · week</th><th>Problem</th><th>Original</th><th>New</th><th>Fix</th><th>Reason</th></tr></thead><tbody>
        ${rows.map(l => `<tr><td class="small">${esc(l.file)}${l.row_ref ? ` · ${l.row_ref}` : ''}</td><td class="small nowrap">${esc(l.sku_id || '–')}${l.week ? ' · ' + esc(l.week) : ''}</td><td class="small"><b>${esc(String(l.problem_type).replace(/_/g, ' ').toLowerCase())}</b><div class="muted">${esc(l.details || '')}</div></td>
        <td class="small">${esc(l.original_value ?? '')}</td><td class="small">${esc(l.new_value ?? '')}</td><td class="small nowrap">${l.fix === 'cannot_fix' ? '<span class="flag flag-EXCEPTION">Sent to Raghav</span>' : esc(String(l.fix).replace(/_/g, ' '))}</td>
        <td class="small">${esc(l.reason || '')}<div class="muted">${l.source === 'gemini' ? 'Proposed by Gemini' : l.source === 'check' ? 'Check in code' : 'Default fix'}</div></td></tr>`).join('')}
      </tbody></table></div>` : `<div class="modal-body pad">${emptyState('check', 'Nothing was changed', 'The data passed every check in this run.')}</div>`;
    } catch (e) { $('#modal-body').innerHTML = `<div class="modal-body pad"><div class="notice error">${icon('alert')}<div>${esc(e.message)}</div></div></div>`; }
  }

  // ---------------------------------------------------------------------------
  // Metrics page
  // ---------------------------------------------------------------------------
  const C = { accent: '#0f5f5a', accent2: '#7fb3ae', red: '#a8433b', amber: '#b07a12', blue: '#2a5ba5', violet: '#6646a3', green: '#2b7a4b', grid: '#eceeef', text: '#5f6b75' };
  const EXC_COLORS = { DATA_ISSUE: '#6646a3', LLM_RULE_MISMATCH: '#8f76c4', CONFLICTING_FLAGS: '#b4a3dc', UNUSUAL_DISTRIBUTOR: '#4b3380', SUDDEN_SWING: '#a998d1', NEW_LAUNCH: '#d7cdee' };

  function chartDefaults() {
    if (!window.Chart) return;
    Chart.defaults.font.family = "'Inter', 'Segoe UI', sans-serif";
    Chart.defaults.font.size = 12;
    Chart.defaults.color = C.text;
    Chart.defaults.borderColor = C.grid;
    Chart.defaults.animation = motionOn() ? { duration: 400, easing: 'easeOutQuad' } : false;
    Chart.defaults.plugins.legend.labels.boxWidth = 10;
    Chart.defaults.plugins.legend.labels.boxHeight = 10;
    Chart.defaults.plugins.tooltip.backgroundColor = '#1e2933';
    Chart.defaults.maintainAspectRatio = false;
  }
  function makeChart(id, cfg) {
    const el = document.getElementById(id);
    if (!el || !window.Chart) return;
    S.charts.push(new Chart(el, cfg));
  }

  // Bars with the pre-system baseline drawn as a shaded band across the whole chart.
  function bandChart(id, labels, values, band, color, label) {
    const bandPlugin = {
      id: 'baselineBand',
      beforeDatasetsDraw(chart) {
        const { ctx, chartArea: a, scales: { y } } = chart;
        const top = y.getPixelForValue(band[1]); const bottom = y.getPixelForValue(band[0]);
        ctx.save();
        ctx.fillStyle = 'rgba(95,107,117,0.10)';
        ctx.fillRect(a.left, top, a.right - a.left, bottom - top);
        ctx.strokeStyle = 'rgba(95,107,117,0.45)';
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 1;
        for (const yy of [top, bottom]) { ctx.beginPath(); ctx.moveTo(a.left, yy); ctx.lineTo(a.right, yy); ctx.stroke(); }
        ctx.setLineDash([]);
        ctx.fillStyle = '#5f6b75';
        ctx.font = "11px 'Inter', sans-serif";
        ctx.textAlign = 'right';
        ctx.fillText('Baseline before system', a.right - 6, top - 5);
        ctx.restore();
      },
    };
    makeChart(id, {
      type: 'bar',
      data: { labels, datasets: [{ label, data: values, backgroundColor: color, borderRadius: 3, maxBarThickness: 44 }] },
      options: {
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `${label}: ${fmt.inr(c.parsed.y)}` } } },
        scales: { y: { beginAtZero: true, suggestedMax: band[1] * 1.2, ticks: { callback: v => fmt.inr(v) } }, x: { grid: { display: false } } },
      },
      plugins: [bandPlugin],
    });
  }

  async function renderMetrics(page) {
    page.innerHTML = `<div class="page-head"><div><h1>Metrics</h1><p>How the system is performing, run by run.</p></div></div>${skeletonPage()}`;
    S.charts.forEach(c => c.destroy()); S.charts = [];
    const m = await get('/api/metrics');
    chartDefaults();
    const runs = m.runs;
    const labels = runs.map(r => `#${r.run_id} · ${fmt.date(r.run_date).replace(/ \d{4}$/, '')}`);
    const last = [...runs].reverse().find(r => r.decided) || runs[runs.length - 1];
    const b = m.business;
    const base = m.baseline || {};
    page.innerHTML = `
      <div class="page-head"><div><h1>Metrics</h1><p>How the system is performing, run by run. Kill-criteria limits are set in settings.yaml.</p></div></div>
      ${m.warnings.length ? m.warnings.map(w => `<div class="notice warn" style="margin-bottom:8px">${icon('alert')}<div class="notice-body"><b>Warning:</b> ${esc(w.message)}</div></div>`).join('') : `<div class="notice ok">${icon('check')}<div class="notice-body">No kill-criteria limits crossed.</div></div>`}
      ${runs.length ? `
      <div class="stat-grid section">
        <div class="card stat"><div class="stat-label">Approved unchanged · latest reviewed run</div><div class="stat-value">${fmt.pct(last?.approved_unchanged_pct)}</div><div class="stat-sub">${last ? `Run #${last.run_id}, ${last.decided} decisions` : ''}</div></div>
        <div class="card stat"><div class="stat-label">Override rate</div><div class="stat-value">${fmt.pct(last?.override_rate)}</div><div class="stat-sub">Changed, rejected or alternative</div></div>
        <div class="card stat"><div class="stat-label">Gemini vs rules mismatch</div><div class="stat-value">${last?.mismatch_rate === null || last?.mismatch_rate === undefined ? '–' : fmt.pct(last.mismatch_rate)}</div><div class="stat-sub">${last?.mismatch_rate === null || last?.mismatch_rate === undefined ? 'Gemini not used in that run' : 'Share of SKUs Gemini answered'}</div></div>
        <div class="card stat"><div class="stat-label">Review time</div><div class="stat-value">${last?.review_minutes === null || last?.review_minutes === undefined ? '–' : fmt.dec1(last.review_minutes) + ' min'}</div><div class="stat-sub">Data age at decision: ${last?.data_age_days === null || last?.data_age_days === undefined ? '–' : fmt.dec1(last.data_age_days) + ' days'}</div></div>
      </div>
      <div class="chart-grid section">
        <div class="card chart-card"><h3>Approvals and overrides</h3><div class="sub">Share of decided recommendations per run</div><div class="chart-box"><canvas id="ch-approve" role="img" aria-label="Approval and override rate per run"></canvas></div></div>
        <div class="card chart-card"><h3>Exceptions by type</h3><div class="sub">Count per run</div><div class="chart-box"><canvas id="ch-exc" role="img" aria-label="Exceptions by type per run"></canvas></div></div>
        <div class="card chart-card"><h3>Gemini vs rules mismatch rate</h3><div class="sub">Share of SKUs where Gemini disagreed with the rule checker</div><div class="chart-box"><canvas id="ch-mismatch" role="img" aria-label="Mismatch rate per run"></canvas></div></div>
        <div class="card chart-card"><h3>Review time and data age</h3><div class="sub">Minutes spent reviewing; days between stock date and first decision</div><div class="chart-box"><canvas id="ch-time" role="img" aria-label="Review minutes and data age per run"></canvas></div></div>
      </div>` : `<div class="card section">${emptyState('chart', 'No runs to measure yet', 'Metrics appear after the first run is reviewed.')}</div>`}
      <div class="chart-grid section">
        <div class="card chart-card"><h3>Most common override reasons</h3><div class="sub">What Raghav's judgment adds beyond the rules</div>
          ${m.top_override_reasons.length ? `<ul class="reasons">${m.top_override_reasons.map(r => `<li><span>${esc(r.reason)}</span><b>${r.count}</b></li>`).join('')}</ul>` : '<p class="muted small" style="padding:20px 0">No overrides yet.</p>'}
        </div>
        <div class="card chart-card"><h3>Business results upload</h3><div class="sub">Monthly stockout lost sales and write-offs, in rupees</div>
          <div class="field"><label for="br-file">Upload a CSV (columns: Month, Stockout_Lost_Sales, Writeoffs)</label><input class="input" id="br-file" type="file" accept=".csv,text/csv"></div>
          <p class="small muted" style="margin:6px 0 14px"><a href="/api/business-results/template.csv" download>Download a template</a> · Month looks like 2026-10.</p>
          <div class="field-label" style="margin-bottom:5px">Or add one month</div>
          <div class="form-row">
            <div class="field"><label for="br-month" class="small">Month</label><input class="input" id="br-month" type="month"></div>
            <div class="field"><label for="br-stock" class="small">Stockouts (₹)</label><input class="input" id="br-stock" type="number" min="0" step="1000"></div>
            <div class="field"><label for="br-wo" class="small">Write-offs (₹)</label><input class="input" id="br-wo" type="number" min="0" step="1000"></div>
            <button class="btn" type="button" data-action="save-br">Save</button>
          </div>
        </div>
      </div>
      <div class="chart-grid section">
        <div class="card chart-card"><h3>Stockout lost sales per quarter</h3><div class="sub">Shaded band: baseline ${fmt.inr(base.stockout_lost_sales_per_quarter?.[0])}–${fmt.inr(base.stockout_lost_sales_per_quarter?.[1])} per quarter</div><div class="chart-box">${b.quarters.length ? '<canvas id="ch-stockout" role="img" aria-label="Stockout lost sales per quarter versus baseline"></canvas>' : emptyState('chart', 'No results uploaded', 'Upload monthly figures to compare against the baseline.')}</div></div>
        <div class="card chart-card"><h3>Write-offs per quarter</h3><div class="sub">Shaded band: baseline ${fmt.inr(base.writeoffs_per_quarter?.[0])}–${fmt.inr(base.writeoffs_per_quarter?.[1])} per quarter</div><div class="chart-box">${b.quarters.length ? '<canvas id="ch-writeoff" role="img" aria-label="Write-offs per quarter versus baseline"></canvas>' : emptyState('chart', 'No results uploaded', 'Upload monthly figures to compare against the baseline.')}</div></div>
      </div>
      ${b.quarters.some(q => q.months < 3) ? '<p class="muted small" style="margin-top:8px">Quarters with fewer than 3 months uploaded are partial and will look lower than they are.</p>' : ''}`;

    if (runs.length) {
      makeChart('ch-approve', {
        type: 'line',
        data: { labels, datasets: [
          { label: 'Approved unchanged', data: runs.map(r => r.approved_unchanged_pct), borderColor: C.green, backgroundColor: C.green, tension: 0, pointRadius: 3, spanGaps: true },
          { label: 'Override rate', data: runs.map(r => r.override_rate), borderColor: C.blue, backgroundColor: C.blue, tension: 0, pointRadius: 3, spanGaps: true },
        ] },
        options: { scales: { y: { min: 0, max: 1, ticks: { callback: v => fmt.pct(v) } }, x: { grid: { display: false } } }, plugins: { tooltip: { callbacks: { label: c => `${c.dataset.label}: ${fmt.pct(c.parsed.y)}` } } } },
      });
      const types = EXC_ORDER.filter(t => runs.some(r => r.exceptions_by_type[t]));
      makeChart('ch-exc', {
        type: 'bar',
        data: { labels, datasets: (types.length ? types : ['DATA_ISSUE']).map(t => ({ label: EXC_INFO[t].title, data: runs.map(r => r.exceptions_by_type[t] || 0), backgroundColor: EXC_COLORS[t], borderRadius: 2, maxBarThickness: 40 })) },
        options: { scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0 } } } },
      });
      makeChart('ch-mismatch', {
        type: 'line',
        data: { labels, datasets: [{ label: 'Mismatch rate', data: runs.map(r => r.mismatch_rate), borderColor: C.violet, backgroundColor: C.violet, pointRadius: 3, spanGaps: false }] },
        options: { scales: { y: { min: 0, suggestedMax: 0.3, ticks: { callback: v => fmt.pct(v) } }, x: { grid: { display: false } } }, plugins: { legend: { display: false } } },
      });
      makeChart('ch-time', {
        type: 'bar',
        data: { labels, datasets: [
          { label: 'Review minutes', data: runs.map(r => r.review_minutes), backgroundColor: C.accent2, borderRadius: 3, maxBarThickness: 40, yAxisID: 'y' },
          { type: 'line', label: 'Data age (days)', data: runs.map(r => r.data_age_days), borderColor: C.amber, backgroundColor: C.amber, pointRadius: 3, yAxisID: 'y1' },
        ] },
        options: { scales: { y: { beginAtZero: true, title: { display: true, text: 'minutes' } }, y1: { beginAtZero: true, position: 'right', grid: { display: false }, title: { display: true, text: 'days' } }, x: { grid: { display: false } } } },
      });
    }
    if (b.quarters.length) {
      const ql = b.quarters.map(q => q.quarter.replace('-', ' ') + (q.months < 3 ? ' (partial)' : ''));
      bandChart('ch-stockout', ql, b.quarters.map(q => q.stockout_lost_sales), base.stockout_lost_sales_per_quarter || [0, 0], C.red, 'Stockout lost sales');
      bandChart('ch-writeoff', ql, b.quarters.map(q => q.writeoffs), base.writeoffs_per_quarter || [0, 0], C.amber, 'Write-offs');
    }
  }

  async function saveBusinessResults(body) {
    try {
      const r = await post('/api/business-results', body);
      toast(`Saved ${r.saved} month${r.saved === 1 ? '' : 's'} of results.`, 'ok');
      await route(false);
    } catch (e) { toast(e.message, 'error'); }
  }

  // ---------------------------------------------------------------------------
  // Rules page
  // ---------------------------------------------------------------------------
  // Defaults the brief left open; listed for Raghav to confirm, with the current value.
  function toConfirm(p) {
    if (!p.high_demand) return [];
    return [
      ['"Average weekly sales" means the 12-week average.', p.average_weekly_sales === 'avg_4w' ? '4-week average' : '12-week average'],
      ['Festival uplift multiplies average weekly sales for the weeks-of-cover checks.', `×${p.festival_uplift.multiplier}`],
      ['The high-demand check compares raw sales (no festival uplift).', p.high_demand.apply_festival_uplift ? 'uplift applied' : 'raw sales'],
      ['How flags combine into an action (table above).', `${(p.flag_combinations || []).length} combinations`],
      ['Sudden swing: latest week this far from the 4-week average is an exception.', fmt.pct(p.exceptions?.sudden_swing_threshold)],
    ];
  }

  async function renderRules(page) {
    page.innerHTML = `<div class="page-head"><div><h1>Rules</h1></div></div>${skeletonPage()}`;
    const r = await get('/api/rules');
    const p = r.parsed || {};
    const items = p.high_demand ? [
      ['1. High demand', `4-week average more than ${fmt.pct(p.high_demand.above_12w_average_by)} above the 12-week average`, `Reorder ${p.high_demand.reorder_multiplier}× standard`],
      ['2. Stockout risk', 'Stock below this many weeks of average weekly sales', `${p.stockout_risk.min_weeks_of_cover} weeks`],
      ['3. Overstock risk', 'Stock above this many weeks of average weekly sales', `${p.overstock_risk.max_weeks_of_cover} weeks`],
      ['4. Festival uplift', 'Average weekly sales multiplied in festival months (from calendar.csv)', `×${p.festival_uplift.multiplier}${p.festival_uplift.enabled === false ? ' (off)' : ''}`],
      ['5. Perishables', `"${p.perishables.perishability_value}" perishability uses tighter limits`, `${p.perishables.min_weeks_of_cover}–${p.perishables.max_weeks_of_cover} weeks`],
      ['Average weekly sales', 'Which average the stock-cover checks use', p.average_weekly_sales === 'avg_4w' ? '4-week' : '12-week'],
      ['New launch', 'Fewer weeks of history than this go to you', `${p.exceptions?.new_launch_min_weeks} weeks`],
      ['Sudden swing', 'Latest week this far from the 4-week average goes to you', fmt.pct(p.exceptions?.sudden_swing_threshold)],
    ] : [];
    page.innerHTML = `
      <div class="page-head"><div><h1>Rules</h1><p>${r.source === 'database' ? 'Raghav\'s planning rules, saved online (edited on this page).' : `Raghav's planning rules, stored in <b>${esc(r.path)}</b>.`} Edit the numbers here${S.app?.cloud ? '' : ' or in the file'}; changes apply from the next run. No code changes needed.</p></div></div>
      ${r.problems.length ? `<div class="notice error" style="margin-bottom:16px">${icon('alert')}<div class="notice-body"><b>The rules file has a problem:</b> ${esc(r.problems.join(' '))}</div></div>` : ''}
      <div class="rules-grid">
        <div>
          <div class="card"><div class="card-head"><h2>Current rules</h2></div><div class="rule-list">
            ${items.map(([n, d, v]) => `<div class="rule-item"><div><div class="rn">${esc(n)}</div><div class="rd">${esc(d)}</div></div><div class="rv">${esc(v)}</div></div>`).join('')}
          </div></div>
          <div class="card section"><div class="card-head"><h2>Flag combinations</h2></div><div class="table-wrap"><table class="data"><thead><tr><th>Flags</th><th>Action</th><th class="num">× standard</th></tr></thead><tbody>
            ${(p.flag_combinations || []).map(c => `<tr><td>${flagsHtml(c.flags)}</td><td>${c.action === 'EXCEPTION' ? `<span class="flag flag-EXCEPTION">${icon('exception')}Exception for Raghav</span>` : esc(ACTION_TEXT[c.action] || c.action)}</td><td class="num">${c.quantity_multiplier}</td></tr>`).join('')}
          </tbody></table></div></div>
          <div class="card card-pad section"><h2 style="margin-bottom:8px">To confirm with Raghav</h2><p class="muted small" style="margin-bottom:8px">Defaults chosen where the rules were not specific. Marked “TO CONFIRM” in the file.</p>
            <ol class="confirm-list">${toConfirm(p).map(([q, v]) => `<li>${esc(q)} <span class="muted">Now: ${esc(v)}</span></li>`).join('')}</ol>
          </div>
        </div>
        <div class="card"><div class="card-head"><h2>Edit rules.yaml</h2><div style="display:flex;gap:8px"><button class="btn btn-sm" type="button" data-action="reset-rules">Undo edits</button><button class="btn btn-sm btn-primary" type="button" data-action="save-rules">Save rules</button></div></div>
          <div class="card-pad" style="padding-top:12px"><p class="muted small" style="margin-bottom:8px">Only change the numbers and words after the colons.${S.app?.cloud ? '' : ' A copy of the previous file is kept as rules.yaml.bak.'}</p>
          <textarea class="textarea rules-editor" id="rules-text" spellcheck="false" aria-label="rules.yaml contents">${esc(r.text)}</textarea><div class="field-error" id="rules-err" hidden></div></div>
        </div>
      </div>`;
    S.rulesText = r.text;
  }

  // ---------------------------------------------------------------------------
  // Modal
  // ---------------------------------------------------------------------------
  let lastFocus = null;
  function openModal(title, html) {
    lastFocus = document.activeElement;
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = html;
    $('#modal').hidden = false;
    Motion.fade($('#modal .modal'));
    $('#modal-close').focus();
  }
  function closeModal() {
    if ($('#modal').hidden) return false;
    $('#modal').hidden = true;
    if (lastFocus) lastFocus.focus();
    return true;
  }
  function showShortcuts() {
    const rows = [['J or ↓', 'Next row'], ['K or ↑', 'Previous row'], ['Enter', 'Open details panel'], ['A', 'Approve selected row'], ['E', 'Change quantity (opens panel)'], ['R', 'Reject (opens panel, reason required)'], ['Esc', 'Close panel or dialog'], ['/', 'Search SKUs'], ['G then R / X / P / M', 'Go to Review / Exceptions / POs / Metrics'], ['?', 'Show this list']];
    openModal('Keyboard shortcuts', `<table class="shortcut-table" style="width:100%;border-collapse:collapse"><tbody>${rows.map(([k, d]) => `<tr><td>${k.split(' ').map(x => (x.length <= 6 && x !== 'or' && x !== 'then' && x !== '/' ? `<kbd>${esc(x)}</kbd>` : esc(x))).join(' ')}</td><td>${esc(d)}</td></tr>`).join('')}</tbody></table>`);
  }

  // ---------------------------------------------------------------------------
  // Router
  // ---------------------------------------------------------------------------
  const PAGES = { review: renderReview, exceptions: renderExceptions, pos: renderPOs, runs: renderRuns, metrics: renderMetrics, rules: renderRules };
  async function route(animate = true) {
    const name = (location.hash.replace(/^#\/?/, '') || 'review').split('?')[0];
    const fn = PAGES[name] || renderReview;
    $$('.sidebar nav a').forEach(a => { const on = a.dataset.route === name; a.classList.toggle('active', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    const TITLES = { review: 'Review', exceptions: 'Exceptions', pos: 'Draft POs', runs: 'Run history', metrics: 'Metrics', rules: 'Rules' };
    document.title = `${TITLES[name] || 'Review'} · Freshroots Demand Planner`;
    if (name !== 'review') closePanel();
    S.charts.forEach(c => c.destroy()); S.charts = [];
    const page = $('#page');
    if (animate && ['review', 'exceptions', 'pos'].includes(name) && !S.run) page.innerHTML = skeletonPage();
    try {
      await loadState();
      if (['review', 'exceptions', 'pos'].includes(name)) await loadRun();
      else if (!S.run && S.runId) await loadRun();
      renderHeader();
      await fn(page);
    } catch (e) {
      page.innerHTML = `<div class="card">${emptyState('alert', 'This page could not be loaded', esc(e.message), '<button class="btn" type="button" data-action="retry">Try again</button>')}</div>`;
    }
    if (animate) { Motion.page(page); window.scrollTo(0, 0); }
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------
  document.addEventListener('click', async (ev) => {
    const t = ev.target.closest('button, a, tr.clickable, label.option');
    if (!t) return;
    const act = t.dataset.action;
    if (act === 'run-now' || t.id === 'run-now') return runNow();
    if (act === 'retry') return route();
    if (act === 'cleaning-log') return showCleaningLog(S.run.id);
    if (act === 'close-panel') return closePanel();
    if (act === 'approve-all') {
      const n = reviewRecs().filter(r => r.status === 'pending').length;
      if (!confirm(`Approve all ${n} pending recommendations as they are?`)) return;
      try { await post(`/api/runs/${S.run.id}/approve-all`); toast(`${n} recommendations approved.`, 'ok'); pingReview(); await loadRun(); renderRecTable(false); refreshRow(-1); Motion.rows($$('#rec-table tbody tr')); } catch (e) { toast(e.message, 'error'); }
      return;
    }
    if (act === 'panel-approve') return decide(S.panelRecId, { decision: 'approve' });
    if (act === 'panel-edit') {
      const q = $('#p-qty');
      const r = S.recs.find(x => x.id === S.panelRecId);
      if (q.value === '' || Number(q.value) < 0 || !Number.isInteger(Number(q.value))) { q.classList.add('invalid'); q.focus(); toast('Enter a whole number, 0 or more.', 'error'); return; }
      if (Number(q.value) === r.quantity) return decide(S.panelRecId, { decision: 'approve' });
      const reason = panelReason(); if (!reason) return;
      return decide(S.panelRecId, { decision: 'edit', quantity: Number(q.value), reason });
    }
    if (act === 'panel-reject') { const reason = panelReason(); if (!reason) return; return decide(S.panelRecId, { decision: 'reject', reason }); }
    if (t.dataset.alt !== undefined) { const reason = panelReason(); if (!reason) return; return decide(S.panelRecId, { decision: 'alternative', alternativeIndex: Number(t.dataset.alt), reason }); }
    if (t.dataset.approve) { ev.stopPropagation(); return decide(Number(t.dataset.approve), { decision: 'approve' }); }
    if (t.dataset.filter) { S.filter = t.dataset.filter; S.sel = -1; $$('[data-filter]').forEach(b => b.setAttribute('aria-pressed', b === t)); renderRecTable(true); return; }
    if (t.dataset.sort) { const k = t.dataset.sort; S.sort = { key: k, dir: S.sort.key === k ? -S.sort.dir : 1 }; renderRecTable(false); return; }
    if (t.matches('tr.clickable')) { selectRow(Number(t.dataset.i), { scroll: false }); openPanel(Number(t.dataset.id)); return; }
    if (t.dataset.decideExc) return decideException(Number(t.dataset.decideExc));
    if (t.dataset.reopen) { const e = S.excs.find(x => x.id === Number(t.dataset.reopen)); e.status = 'open'; const card = $(`[data-exc="${e.id}"]`); card.outerHTML = excCardHtml(e); Motion.fade($(`[data-exc="${e.id}"]`)); return; }
    if (act === 'create-pos') return createPOs();
    if (t.dataset.openRun) { S.runId = Number(t.dataset.openRun); S.run = null; location.hash = '#/review'; return; }
    if (t.dataset.logRun) return showCleaningLog(Number(t.dataset.logRun));
    if (t.dataset.unupload) {
      if (!confirm(`Stop using the uploaded ${t.dataset.unupload}? The next run will use the built-in file instead.`)) return;
      try { await api('DELETE', `/api/data-files/${encodeURIComponent(t.dataset.unupload)}`); toast('Upload removed.', 'ok'); } catch (e) { toast(e.message, 'error'); }
      return route(false);
    }
    if (t.id === 'signout-btn') { try { await post('/api/logout'); } catch { /* ignore */ } location.replace('/login.html'); return; }
    if (act === 'save-br') {
      const month = $('#br-month').value; const s = $('#br-stock').value; const w = $('#br-wo').value;
      if (!month || s === '' || w === '') { toast('Fill in the month and both amounts.', 'error'); return; }
      return saveBusinessResults({ rows: [{ month, stockout_lost_sales: s, writeoffs: w }] });
    }
    if (act === 'save-rules') {
      const err = $('#rules-err');
      try { await put('/api/rules', { text: $('#rules-text').value }); err.hidden = true; toast('Rules saved. They apply from the next run.', 'ok'); await route(false); } catch (e) { err.hidden = false; err.textContent = e.message; }
      return;
    }
    if (act === 'reset-rules') { $('#rules-text').value = S.rulesText; $('#rules-err').hidden = true; return; }
    if (t.matches('label.option')) {
      const card = t.closest('.exc-card');
      $$('label.option', card).forEach(l => l.classList.toggle('checked', l.querySelector('input[type=radio]').checked));
    }
  });

  document.addEventListener('change', (ev) => {
    if (ev.target.id === 'sap-upload' && ev.target.files.length) { uploadSapFiles([...ev.target.files]); return; }
    if (ev.target.id === 'br-file') {
      const f = ev.target.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => saveBusinessResults({ csv: String(reader.result) });
      reader.onerror = () => toast('The file could not be read.', 'error');
      reader.readAsText(f);
    }
    if (ev.target.matches('.option input[type=radio]')) {
      const card = ev.target.closest('.exc-card');
      $$('label.option', card).forEach(l => l.classList.toggle('checked', l.querySelector('input[type=radio]').checked));
      if (ev.target.dataset.choice === 'custom') $('[data-custom-qty]', card)?.focus();
    }
  });

  document.addEventListener('input', (ev) => {
    if (ev.target.id === 'rec-search') { S.search = ev.target.value; S.sel = -1; renderRecTable(false); }
    if (ev.target.classList.contains('invalid')) ev.target.classList.remove('invalid');
    if (ev.target.matches('[data-custom-qty]')) { const radio = ev.target.closest('.option').querySelector('input[type=radio]'); radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); }
  });

  $('#panel-backdrop').addEventListener('click', closePanel);
  $('#modal-close').addEventListener('click', closeModal);
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  $('#shortcuts-btn').addEventListener('click', showShortcuts);
  window.addEventListener('hashchange', () => route());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pingReview(); });

  let gPending = false;
  document.addEventListener('keydown', (ev) => {
    const typing = !!ev.target.matches?.('input, textarea, select, [contenteditable]');
    if (ev.key === 'Escape') {
      if (closeModal()) return;
      if (S.panelRecId) { closePanel(); return; }
      if (typing) ev.target.blur();
      return;
    }
    if (ev.key === 'Enter' && ev.target.id === 'p-qty') { $('[data-action="panel-edit"]').click(); ev.preventDefault(); return; }
    if (typing || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const page = (location.hash.replace(/^#\/?/, '') || 'review');
    const k = ev.key.toLowerCase();
    if (gPending) {
      gPending = false;
      const map = { r: 'review', x: 'exceptions', p: 'pos', m: 'metrics', h: 'runs', u: 'rules' };
      if (map[k]) { location.hash = '#/' + map[k]; ev.preventDefault(); }
      return;
    }
    if (k === 'g') { gPending = true; setTimeout(() => { gPending = false; }, 1200); return; }
    if (ev.key === '?') { showShortcuts(); ev.preventDefault(); return; }
    if (page !== 'review' || !$('#rec-table') || !$('#modal').hidden) return;
    const rows = visibleRecs();
    if (!rows.length) return;
    const cur = S.sel >= 0 ? rows[S.sel] : null;
    if (k === 'j' || ev.key === 'ArrowDown') { selectRow(S.sel + 1); ev.preventDefault(); }
    else if (k === 'k' || ev.key === 'ArrowUp') { selectRow(S.sel <= 0 ? 0 : S.sel - 1); ev.preventDefault(); }
    else if (ev.key === 'Enter' || k === 'o') { if (cur) { openPanel(cur.id); ev.preventDefault(); } else selectRow(0); }
    else if (k === 'a') { if (cur && !runLocked()) { decide(cur.id, { decision: 'approve' }, { advance: true }); ev.preventDefault(); } }
    else if (k === 'e') { if (cur && !runLocked()) { openPanel(cur.id, { focus: 'qty' }); ev.preventDefault(); } }
    else if (k === 'r') { if (cur && !runLocked()) { openPanel(cur.id, { focus: 'reason' }); toast('Write a reason, then press Reject.'); ev.preventDefault(); } }
    else if (ev.key === '/') { $('#rec-search')?.focus(); ev.preventDefault(); }
  });

  // Start
  hydrateIcons();
  $('#run-now').addEventListener('click', (e) => { e.stopPropagation(); runNow(); });
  reduceMotion.addEventListener?.('change', () => chartDefaults());
  route();
  // Refresh the header now and then (e.g. after a scheduled run).
  setInterval(async () => {
    if (document.hidden) return;
    try {
      const before = S.app?.latest_run?.id;
      await loadState();
      if (S.app.latest_run && S.app.latest_run.id !== before) toast(`A new run (#${S.app.latest_run.id}) is ready. Open Run history to view it.`);
      renderHeader();
    } catch { /* ignore */ }
  }, 60000);
})();
