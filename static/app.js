/* Freshroots Demand Planner — page logic (plain JavaScript, no build step). */
(() => {
  'use strict';

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // A few line icons, used sparingly.
  const ICONS = {
    play: '<path d="M7 5l12 7-12 7z"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    alert: '<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
    down: '<path d="M12 4v12M6 11l6 6 6-6M5 20h14"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
    keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="1"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="1"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  };
  const icon = (name) => `<span class="ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg></span>`;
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
    dateLong: (s) => (s ? new Date(s.length === 10 ? s + 'T00:00:00' : s).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '–'),
    dateShort: (s) => (s ? new Date(s.length === 10 ? s + 'T00:00:00' : s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '–'),
    dateTime: (s) => (s ? new Date(s).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–'),
  };

  const ACTION_TEXT = { REORDER_IMMEDIATE: 'Reorder now', REORDER: 'Reorder', PAUSE: 'Pause order', NO_ACTION: 'No action', EXCEPTION: 'Needs decision', REJECTED: 'Rejected', NO_ORDER: 'No order' };
  const FLAG_TEXT = { STOCKOUT_RISK: 'Stockout risk', OVERSTOCK_RISK: 'Overstock', HIGH_DEMAND: 'High demand' };
  const EXC_INFO = {
    DATA_ISSUE: { title: 'Data issues', why: 'Part of the data for these items had a problem that could not be fixed safely without you.' },
    LLM_RULE_MISMATCH: { title: 'Gemini and the rules disagree', why: 'Gemini and the rule checker gave different answers. Decide which one is right.' },
    CONFLICTING_FLAGS: { title: 'Conflicting flags', why: 'The rules point in opposite directions, for example overstock and high demand together.' },
    UNUSUAL_DISTRIBUTOR: { title: 'Unusual distributor', why: 'The distributor is inactive, unknown, or behaving unusually.' },
    SUDDEN_SWING: { title: 'Sudden sales swing', why: "The latest week's sales moved sharply away from the recent average." },
    NEW_LAUNCH: { title: 'New launches', why: 'There is not enough sales history yet for the rules to be reliable.' },
  };
  const EXC_ORDER = Object.keys(EXC_INFO);
  const STATUS = {
    pending: ['muted', 'm-none', 'Pending'],
    approved: ['green', 'm-green', 'Approved'],
    edited: ['blue', 'm-blue', 'Quantity changed'],
    alternative: ['blue', 'm-blue', 'Alternative chosen'],
    rejected: ['red', 'm-red', 'Rejected'],
    exception_open: ['violet', 'm-violet', 'Needs decision'],
    exception_decided: ['green', 'm-green', 'Decided'],
  };
  // Categorical series colours (fixed order, never cycled) for charts with several series.
  const SERIES = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
  const MIX = { stockout: '#a3352b', overstock: '#c98a14', demand: '#2f5d9e', exception: '#5d4a9f', none: '#c9c6bc' };

  const flagChip = (f) => `<span class="flag flag-${f}"><span class="marker"></span>${FLAG_TEXT[f] || f}</span>`;
  const flagsHtml = (flags) => (flags && flags.length ? `<div class="flags">${flags.map(flagChip).join('')}</div>` : '<span class="flag flag-NONE">None</span>');
  const statusHtml = (s) => { const [c, m, t] = STATUS[s] || ['muted', 'm-none', s]; return `<span class="st ${c}"><span class="marker ${m}"></span>${t}</span>`; };
  const actionText = (action) => `<span class="what${action === 'REORDER_IMMEDIATE' || action === 'REJECTED' ? ' urgent' : ''}">${esc(ACTION_TEXT[action] || action)}</span>`;
  const plural = (n, one, many = one + 's') => `${fmt.int(n)} ${n === 1 ? one : many}`;

  // ---------------------------------------------------------------------------
  // Motion (GSAP). Restrained: nothing longer than 0.4s, all off with "reduce motion".
  // ---------------------------------------------------------------------------
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const motionOn = () => !reduceMotion.matches && !!window.gsap;
  const MAX = 0.4;
  const Motion = {
    // Page title rises into view; sections follow in sequence.
    page(root) {
      if (!motionOn()) return;
      gsap.fromTo('#page-title', { yPercent: 105 }, { yPercent: 0, duration: 0.35, ease: 'power3.out' });
      gsap.fromTo(['#page-eyebrow', '#meta-line'], { opacity: 0 }, { opacity: 1, duration: 0.3, ease: 'power1.out', clearProps: 'opacity' });
      const blocks = $$(':scope > .block, :scope > .note-line', root);
      if (!blocks.length) return;
      const dur = 0.3;
      const stagger = Math.min(0.04, (MAX - dur) / Math.max(1, blocks.length - 1));
      gsap.fromTo(blocks, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: dur, stagger, ease: 'power2.out', clearProps: 'transform,opacity' });
    },
    rows(rows) {
      if (!motionOn() || !rows.length) return;
      const dur = 0.2;
      const stagger = Math.min(0.025, (MAX - dur) / Math.max(1, rows.length - 1));
      gsap.fromTo(rows, { opacity: 0, y: 4 }, { opacity: 1, y: 0, duration: dur, stagger, ease: 'power1.out', clearProps: 'transform,opacity' });
    },
    countUp(el, to, format = fmt.int) {
      if (!motionOn() || !to) { el.textContent = format(to); return; }
      const o = { v: 0 };
      gsap.to(o, { v: to, duration: MAX, ease: 'power2.out', onUpdate: () => { el.textContent = format(o.v); }, onComplete: () => { el.textContent = format(to); } });
    },
    // Bars grow from their baseline.
    grow(els, axis = 'x') {
      if (!motionOn() || !els.length) return;
      const dur = 0.35;
      const stagger = Math.min(0.02, (MAX - dur) / Math.max(1, els.length - 1));
      gsap.fromTo(els, axis === 'x' ? { scaleX: 0 } : { scaleY: 0 }, { scaleX: 1, scaleY: 1, duration: dur, stagger, ease: 'power3.out', clearProps: 'transform' });
    },
    // Underline indicators that slide between tabs.
    ink(el, target, animate = true) {
      if (!el || !target) { if (el) el.style.width = '0px'; return; }
      const props = { x: target.offsetLeft, width: target.offsetWidth };
      if (!window.gsap) { el.style.transform = `translateX(${props.x}px)`; el.style.width = props.width + 'px'; return; }
      if (!motionOn() || !animate) { gsap.set(el, props); return; }
      gsap.to(el, { ...props, duration: 0.3, ease: 'power3.out' });
    },
    panelIn(el) { if (motionOn()) gsap.fromTo(el, { x: '100%' }, { x: 0, duration: 0.3, ease: 'power3.out', clearProps: 'transform' }); },
    panelOut(el, done) { if (motionOn()) gsap.to(el, { x: '100%', duration: 0.22, ease: 'power2.in', onComplete: done }); else done(); },
    fade(el) { if (motionOn() && el) gsap.fromTo(el, { opacity: 0 }, { opacity: 1, duration: 0.2 }); },
    toastIn(el) { if (motionOn()) gsap.fromTo(el, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.25, ease: 'power2.out' }); },
    flash(el, color) {
      if (!el || !motionOn()) return;
      gsap.fromTo(el, { backgroundColor: color }, { backgroundColor: 'rgba(0,0,0,0)', duration: MAX, ease: 'power1.out', clearProps: 'backgroundColor' });
    },
    collapse(el, done) {
      if (!motionOn()) { done(); return; }
      gsap.to(el, { height: 0, opacity: 0, paddingTop: 0, paddingBottom: 0, duration: 0.3, ease: 'power2.inOut', onComplete: done });
    },
  };
  const FLASH = { approved: '#e7f2ea', override: '#eaf0f8', rejected: '#f8ebe8', exception: '#efecf7' };

  // ---------------------------------------------------------------------------
  // API
  // ---------------------------------------------------------------------------
  async function api(method, url, body) {
    let res;
    try {
      res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    } catch {
      throw new Error('The app could not be reached. Check your connection (or that the Freshroots window is still open), then try again.');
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
    Motion.toastIn(el);
    setTimeout(() => el.remove(), kind === 'error' ? 7000 : 3800);
  }

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  const S = {
    app: null, runId: null, run: null, runs: [], recs: [], excs: [],
    filter: 'all', search: '', sort: { key: 'priority', dir: 1 }, sel: -1,
    panelRecId: null, sessions: {}, charts: [], page: 'review',
  };
  const isLatestRun = () => S.app?.latest_run && S.run && S.app.latest_run.id === S.run.id;
  const runLocked = () => !S.run || S.run.status !== 'ready';

  async function loadState() {
    S.app = await get('/api/state');
    if (!S.runId && S.app.latest_run) S.runId = S.app.latest_run.id;
    renderWarnings();
  }
  async function loadRun() {
    if (!S.runId) { S.run = null; S.recs = []; S.excs = []; return; }
    const [run, recs, excs] = await Promise.all([get(`/api/runs/${S.runId}`), get(`/api/runs/${S.runId}/recommendations`), get(`/api/runs/${S.runId}/exceptions`)]);
    S.run = run; S.recs = recs; S.excs = excs;
  }
  async function loadRunList() {
    try { S.runs = (await get('/api/runs')).filter(r => r.status === 'ready' || r.status === 'po_created'); } catch { S.runs = []; }
  }

  // ---------------------------------------------------------------------------
  // Masthead and page header
  // ---------------------------------------------------------------------------
  const TITLES = {
    review: 'Recommendations for review',
    exceptions: 'Exceptions',
    pos: 'Draft purchase orders',
    runs: 'Runs and source data',
    metrics: 'Performance',
    rules: 'Planning rules',
  };

  function renderHeader() {
    const run = S.run;
    const a = S.app;
    $('#page-title').textContent = TITLES[S.page] || TITLES.review;
    document.title = `${TITLES[S.page] || 'Review'} · Freshroots Demand Planner`;
    $('#page-eyebrow').textContent = run ? `Planning run ${run.id} · ${fmt.dateLong(run.run_date)}${!isLatestRun() ? ' · earlier run' : ''}` : 'Freshroots demand planning';

    const items = [];
    if (a.running) items.push(`<span class="meta-item"><span class="marker m-ink"></span><b>Run in progress</b>${a.running_progress ? `<span class="k">${esc(a.running_progress)}</span>` : ''}</span>`);
    if (run) {
      if (run.data_as_of) {
        const age = Math.round((new Date(a.today + 'T00:00:00') - new Date(run.data_as_of + 'T00:00:00')) / 86400000);
        const fresh = age <= a.inventory_max_age_days;
        items.push(`<span class="meta-item" title="Stock figures are ${age} day(s) old today. Limit: ${a.inventory_max_age_days} days."><span class="k">Data as of</span><b>${fmt.date(run.data_as_of)}</b><span class="st ${fresh ? 'green' : 'amber'}"><span class="marker ${fresh ? 'm-green' : 'm-amber'}"></span>${fresh ? 'current' : 'out of date'}, ${plural(age, 'day')}</span></span>`);
      }
      items.push(`<span class="meta-item"><span class="k">Sales to</span><b class="mono">${esc(run.latest_week || '–')}</b></span>`);
      if (run.festival) items.push(`<span class="meta-item" title="Rule 4: average weekly sales are raised for the stock-cover checks."><span class="k">Festival month</span><b>+${Math.round((run.festival_multiplier - 1) * 100)}% uplift</b></span>`);
      if (run.ai_status === 'rules_only') items.push(`<span class="meta-item" title="${esc(run.ai_note || '')}"><span class="st red"><span class="marker m-red"></span>AI unavailable – rules only</span></span>`);
      else if (run.ai_status === 'partial') items.push(`<span class="meta-item" title="${esc(run.ai_note || '')}"><span class="st amber"><span class="marker m-amber"></span>AI partly unavailable</span></span>`);
      else if (run.ai_status === 'ok') items.push(`<span class="meta-item" title="Model: ${esc(a.model)}"><span class="k">Checked by</span><b>Gemini and rule checker</b></span>`);
    } else {
      items.push('<span class="meta-item"><span class="k">No runs yet</span></span>');
      if (!a.ai_configured) items.push('<span class="meta-item"><span class="st red"><span class="marker m-red"></span>AI unavailable – rules only</span></span>');
    }
    $('#meta-line').innerHTML = items.join('');

    const open = S.excs.filter(e => e.status === 'open').length;
    const nav = $('#nav-exc');
    nav.hidden = !open;
    nav.textContent = open;
    nav.setAttribute('aria-label', `${open} open exceptions`);
    $('#run-now').disabled = !!a.running;
    $('#signout-btn').hidden = !a.login;

    const days = (a.schedule?.days || []).map(d => d[0].toUpperCase() + d.slice(1, 3)).join(' & ');
    $('#mast-note').innerHTML = a.schedule && a.schedule.enabled !== false
      ? `Next automatic run <b>${esc(fmt.dateTime(a.next_scheduled))}</b><br>${esc(days)}, ${esc(a.schedule.time)}${a.cloud ? ' IST' : ''}`
      : 'Automatic runs are off';
    renderRunPicker();
  }

  function renderRunPicker() {
    const sel = $('#run-picker');
    if (S.runs.length < 2 || !['review', 'exceptions', 'pos'].includes(S.page)) { sel.hidden = true; return; }
    sel.hidden = false;
    sel.innerHTML = S.runs.map(r => `<option value="${r.id}" ${r.id === S.runId ? 'selected' : ''}>Run ${r.id} · ${fmt.dateShort(r.run_date)}${r.status === 'po_created' ? ' · POs created' : ''}</option>`).join('');
  }

  function renderWarnings() {
    const w = S.app.warnings || [];
    $('#warnings').innerHTML = w.map(x => `<div class="note-line is-warn" role="alert">${icon('alert')}<div class="grow"><b>Kill-criteria warning.</b> ${esc(x.message)} <span class="muted">(${esc(x.metric.replace(/_/g, ' '))} above ${x.above} for ${x.runs_in_a_row} reviewed runs in a row)</span></div><a class="text-btn" href="#/metrics">See metrics</a></div>`).join('');
  }

  function moveTabInk(animate) {
    Motion.ink($('#tab-ink'), $('#tabs .tab.active'), animate);
  }

  async function runNow() {
    $('#run-now').disabled = true;
    try {
      await post('/api/runs', {});
      toast('Run started. Cleaning the data and preparing recommendations.');
      for (;;) {
        await new Promise(r => setTimeout(r, 2000));
        S.app = await get('/api/state');
        renderHeader();
        if (!S.app.running) break;
      }
      const last = S.app.last_attempt;
      if (last && last.status === 'failed') toast(last.error || 'The run could not finish.', 'error');
      else if (last) {
        S.runId = last.id;
        toast(last.ai_status === 'rules_only' ? 'Run finished using the rule checker only (Gemini was not available).' : 'Run finished. Recommendations are ready for review.', 'ok');
        await loadRunList();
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
  // Shared pieces
  // ---------------------------------------------------------------------------
  function sparkline(history, w = 72, h = 24) {
    const v = (history || []).map(p => p.units);
    if (v.length < 2) return '<span class="muted">–</span>';
    const min = Math.min(...v); const max = Math.max(...v);
    const span = max - min || 1;
    const pts = v.map((y, i) => [(i / (v.length - 1)) * (w - 4) + 2, h - 3 - ((y - min) / span) * (h - 6)]);
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const last = pts[pts.length - 1];
    return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="12-week sales from ${v[0]} to ${v[v.length - 1]}"><path d="${d}" fill="none" stroke="#15181b" stroke-width="1.2" stroke-linejoin="round" stroke-linecap="round"/><rect x="${(last[0] - 2).toFixed(1)}" y="${(last[1] - 2).toFixed(1)}" width="4" height="4" fill="#0f4c3a"/></svg>`;
  }

  function limitsFor(rec) {
    const r = S.run?.rules;
    if (!r) return null;
    const per = String(rec.sku?.Perishability || '').toUpperCase() === String(r.perishables?.perishability_value || 'High').toUpperCase() && r.perishables?.enabled !== false;
    return per ? { min: r.perishables.min_weeks_of_cover, max: r.perishables.max_weeks_of_cover, per: true } : { min: r.stockout_risk.min_weeks_of_cover, max: r.overstock_risk.max_weeks_of_cover, per: false };
  }

  // Weeks of cover with a gauge: shaded band = allowed range, tick = this SKU.
  function coverHtml(rec) {
    const lim = limitsFor(rec);
    const c = rec.weeks_of_cover;
    if (c === null || c === undefined) return '<span class="muted">–</span>';
    let cls = '';
    if (lim) cls = c < lim.min ? 'low' : c > lim.max ? 'high' : '';
    if (!lim) return `<span class="mono">${fmt.dec1(c)}</span>`;
    const scale = lim.max * 1.8;
    const pos = Math.min(c, scale) / scale * 100;
    const label = cls === 'low' ? 'below the minimum' : cls === 'high' ? 'above the maximum' : 'within range';
    return `<span class="gauge" title="${fmt.dec1(c)} weeks of cover, ${label} (${lim.min}–${lim.max} weeks${lim.per ? ', perishable' : ''})">
      <span class="v ${cls}">${fmt.dec1(c)} wk</span>
      <span class="track"><span class="zone" style="left:${lim.min / scale * 100}%;width:${(lim.max - lim.min) / scale * 100}%"></span><span class="mark ${cls}" style="left:${pos}%"></span></span></span>`;
  }

  function emptyState(eyebrow, title, text, buttonHtml = '') {
    return `<div class="empty"><span class="caps">${esc(eyebrow)}</span><h3>${esc(title)}</h3><p>${text}</p>${buttonHtml}</div>`;
  }
  const noRunHtml = () => `<div class="block panel">${emptyState('No runs yet', 'Nothing to review yet', 'Click <b>Run now</b> to load the latest SAP export, clean it, and prepare recommendations. Runs also happen automatically on the scheduled days.', '<button class="btn btn-primary" type="button" data-action="run-now">' + icon('play') + 'Run now</button>')}</div>`;

  function skeletonTable(cols = 8, rows = 8) {
    return `<table class="ledger"><tbody>${Array.from({ length: rows }, () => `<tr class="skel-row">${Array.from({ length: cols }, (_, i) => `<td><div class="skeleton" style="width:${[70, 50, 40, 40, 50, 40, 60, 50][i % 8]}%"></div></td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }
  function skeletonPage() {
    return `<div class="block panel" style="height:180px"></div><div class="block figures">${'<div class="figure"><div class="skeleton" style="width:50%;height:10px"></div><div class="skeleton" style="width:35%;height:26px;margin-top:14px"></div></div>'.repeat(4)}</div><div class="block panel">${skeletonTable()}</div>`;
  }

  function figure({ label, value, of, unit = '', note = '', bar = null, blank = false, id = '' }) {
    return `<div class="figure" ${id ? `id="${id}"` : ''}>
      <div class="caps">${label}</div>
      <div class="value">${blank ? '–' : `<span data-count="${value}">0</span>`}${!blank && unit ? `<span class="unit">${unit}</span>` : ''}${of !== undefined ? `<span class="unit"> / ${fmt.int(of)}</span>` : ''}</div>
      ${bar !== null ? `<div class="bar"><span style="width:${Math.round(bar * 100)}%"></span></div>` : ''}
      ${note ? `<div class="note">${note}</div>` : ''}
    </div>`;
  }
  function animateNumbers(root) {
    $$('[data-count]', root).forEach(el => Motion.countUp(el, Number(el.dataset.count)));
    Motion.grow($$('.bar > span, .comp-bar span, .hbar .t span', root));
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
      if (key === 'quantity') return r.quantity;
      return r[key] ?? -Infinity;
    };
    return [...rows].sort((a, b) => {
      const x = val(a); const y = val(b);
      if (Array.isArray(x)) return (x[0] - y[0] || x[1] - y[1]) * dir;
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
  }

  function mixOf(recs) {
    const m = { stockout: 0, overstock: 0, demand: 0, exception: 0, none: 0 };
    for (const r of recs) {
      if (r.is_exception) m.exception++;
      else if (r.flags.includes('STOCKOUT_RISK')) m.stockout++;
      else if (r.flags.includes('OVERSTOCK_RISK')) m.overstock++;
      else if (r.flags.includes('HIGH_DEMAND')) m.demand++;
      else m.none++;
    }
    return m;
  }

  // The run, summarised in words: what a planner would write at the top of a report.
  function summaryHtml() {
    const all = S.recs;
    const recs = reviewRecs();
    const total = all.length;
    const urgent = recs.filter(r => r.action === 'REORDER_IMMEDIATE');
    const reorder = recs.filter(r => r.action === 'REORDER');
    const pauses = recs.filter(r => r.action === 'PAUSE').length;
    const none = recs.filter(r => r.action === 'NO_ACTION').length;
    const exc = all.filter(r => r.is_exception).length;
    const units = [...urgent, ...reorder].reduce((a, r) => a + (r.quantity || 0), 0);
    const done = all.filter(r => !['pending', 'exception_open'].includes(r.status)).length;
    const p = total ? done / total : 0;

    const parts = [];
    if (urgent.length) parts.push(`<span class="hl-red">${plural(urgent.length, 'SKU')} ${urgent.length === 1 ? 'needs' : 'need'} an immediate reorder</span>`);
    if (reorder.length) parts.push(`${plural(reorder.length, 'SKU')} ${reorder.length === 1 ? 'is' : 'are'} due a regular reorder`);
    let sentence = `This run measured <b>${plural(total, 'SKU')}</b> against the planning rules. `;
    sentence += parts.length ? `${parts.join(' and ')}, <b>${fmt.int(units)} units</b> in total. ` : 'Nothing needs to be reordered. ';
    if (pauses) sentence += `<span class="hl-amber">${plural(pauses, 'SKU')} should pause</span> because stock is high. `;
    if (none) sentence += `${plural(none, 'SKU')} ${none === 1 ? 'needs' : 'need'} no action`;
    sentence += exc ? `, and <span class="hl-violet">${plural(exc, 'exception')}</span> ${exc === 1 ? 'needs' : 'need'} your decision.` : '.';

    const mix = mixOf(all);
    const MIX_LABEL = { stockout: 'Stockout risk', overstock: 'Overstock', demand: 'High demand only', exception: 'Exceptions', none: 'No flags' };
    const byDist = new Map();
    for (const r of [...urgent, ...reorder]) { const d = r.sku?.Distributor_ID || '–'; byDist.set(d, (byDist.get(d) || 0) + r.quantity); }
    const dists = [...byDist].sort((a, b) => b[1] - a[1]);

    return `<section class="block panel summary" id="summary">
      <div>
        <div class="caps">Summary</div>
        <p class="statement" style="margin-top:12px">${sentence}</p>
        <div class="progress">
          <div class="progress-top"><span>Review progress</span><span><b>${done}</b> of <b>${total}</b> decided</span></div>
          <div class="bar"><span style="width:${(p * 100).toFixed(1)}%"></span></div>
        </div>
      </div>
      <div>
        <div class="caps">Composition</div>
        <div class="comp-bar" role="img" aria-label="${Object.entries(mix).map(([k, n]) => `${MIX_LABEL[k]} ${n}`).join(', ')}">${Object.entries(mix).filter(([, n]) => n).map(([k, n]) => `<span style="flex:${n};background:${MIX[k]}" title="${MIX_LABEL[k]}: ${n}"></span>`).join('')}</div>
        <table class="comp-rows"><tbody>${Object.entries(mix).map(([k, n]) => `<tr><td><span class="marker" style="background:${MIX[k]}"></span>${MIX_LABEL[k]}</td><td class="num">${n}</td><td class="share">${total ? Math.round((n / total) * 100) : 0}%</td></tr>`).join('')}</tbody></table>
        ${dists.length ? `<div class="caps" style="margin-top:20px">Units to order, by distributor</div>
        <table class="comp-rows" style="margin-top:6px"><tbody>${dists.map(([d, u]) => `<tr><td class="mono">${esc(d)}</td><td class="num">${fmt.int(u)}</td><td class="share">${units ? Math.round((u / units) * 100) : 0}%</td></tr>`).join('')}</tbody></table>` : ''}
      </div>
    </section>`;
  }

  function figuresHtml() {
    const recs = reviewRecs();
    const decided = recs.filter(r => r.status !== 'pending');
    const approved = recs.filter(r => r.status === 'approved').length;
    const overrides = recs.filter(r => ['edited', 'rejected', 'alternative'].includes(r.status)).length;
    const openExc = S.excs.filter(e => e.status === 'open').length;
    return `<section class="block figures" id="figures">
      ${figure({ label: 'SKUs reviewed', value: decided.length, of: recs.length, bar: recs.length ? decided.length / recs.length : 0 })}
      ${figure({ label: 'Approved unchanged', value: approved, note: decided.length ? `${Math.round((approved / decided.length) * 100)}% of decisions` : 'No decisions yet' })}
      ${figure({ label: 'Overrides', value: overrides, note: 'Quantity changed, rejected or alternative' })}
      ${figure({ label: 'Open exceptions', value: openExc, note: openExc ? '<a href="#/exceptions">Decide before draft POs</a>' : 'None waiting' })}
    </section>`;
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
    return `<section class="block panel ledger-line">
      <div class="lead"><span class="marker ${c.problems_found ? (c.sent_to_raghav ? 'm-violet' : 'm-ink') : 'm-green'}"></span><b>Data cleaning</b><span class="muted">${fmt.int(rowsRead)} rows read${c.problems_found ? ` · fixes by ${c.fixed_by === 'gemini' ? 'Gemini' : 'default rules'}` : ' · every check passed'}</span></div>
      <div class="items">${types.map(([t, n]) => `<span><b>${n}</b>${esc(TYPE_TEXT[t] || t)}</span>`).join('')}${c.sent_to_raghav ? `<span class="exc"><b>${c.sent_to_raghav}</b>sent to you</span>` : ''}</div>
      ${c.problems_found ? `<button class="text-btn" type="button" data-action="cleaning-log">View every change ${icon('arrow')}</button>` : ''}
    </section>`;
  }

  async function renderReview(page) {
    if (!S.run) { page.innerHTML = noRunHtml(); return; }
    ensureReviewSession();
    const locked = runLocked();
    const recs = reviewRecs();
    const counts = { all: recs.length, STOCKOUT_RISK: 0, OVERSTOCK_RISK: 0, HIGH_DEMAND: 0, none: 0, pending: 0 };
    for (const r of recs) { r.flags.forEach(f => counts[f]++); if (!r.flags.length) counts.none++; if (r.status === 'pending') counts.pending++; }
    const filters = [['all', 'All'], ['STOCKOUT_RISK', 'Stockout risk'], ['OVERSTOCK_RISK', 'Overstock'], ['HIGH_DEMAND', 'High demand'], ['none', 'No flags'], ['pending', 'Pending']];
    const openExc = S.excs.filter(e => e.status === 'open').length;
    page.innerHTML = `
      ${locked ? `<div class="block note-line is-info">${icon('lock')}<div class="grow">Draft purchase orders have been created for this run, so its decisions are locked.</div><a class="text-btn" href="#/pos">View draft POs</a></div>` : ''}
      ${S.run.ai_status === 'rules_only' ? `<div class="block note-line is-error">${icon('alert')}<div class="grow"><b>AI unavailable – rules only.</b> ${esc(S.run.ai_note || '')} Recommendations come from the rule checker, which applies rules.yaml exactly.</div></div>` : ''}
      ${summaryHtml()}
      ${figuresHtml()}
      ${cleaningHtml()}
      ${openExc && !locked ? `<div class="block note-line is-exc">${icon('alert')}<div class="grow"><b>${plural(openExc, 'item')} ${openExc === 1 ? 'needs' : 'need'} your decision.</b> Exceptions are kept out of this table and are never recommended automatically.</div><a class="text-btn" href="#/exceptions">Go to exceptions ${icon('arrow')}</a></div>` : ''}
      <section class="block panel" id="rec-card">
        <div class="toolbar">
          <div class="ftabs" role="group" aria-label="Filter recommendations" id="ftabs">
            ${filters.map(([k, label]) => `<button type="button" class="ftab" data-filter="${k}" aria-pressed="${S.filter === k}">${k in FLAG_TEXT ? `<span class="marker" style="background:${MIX[{ STOCKOUT_RISK: 'stockout', OVERSTOCK_RISK: 'overstock', HIGH_DEMAND: 'demand' }[k]]}"></span>` : ''}${label}<span class="count">${counts[k]}</span></button>`).join('')}
            <span class="ftab-ink" id="ftab-ink" aria-hidden="true"></span>
          </div>
          <div class="toolbar-right">
            <label class="search">${icon('search')}<input class="input" id="rec-search" type="search" placeholder="Search SKU or product" value="${esc(S.search)}" aria-label="Search SKU or product"></label>
            ${locked ? '' : `<button class="btn btn-approve" type="button" data-action="approve-all" ${counts.pending ? '' : 'disabled'}>${icon('check')}Approve all pending (${counts.pending})</button>`}
          </div>
        </div>
        <div class="table-wrap" id="rec-table"></div>
        <div class="panel-foot">Keyboard: <kbd>J</kbd> <kbd>K</kbd> move · <kbd>Enter</kbd> open · <kbd>A</kbd> approve · <kbd>E</kbd> change quantity · <kbd>R</kbd> reject · <kbd>?</kbd> all shortcuts</div>
      </section>`;
    animateNumbers(page);
    requestAnimationFrame(() => Motion.ink($('#ftab-ink'), $('#ftabs .ftab[aria-pressed="true"]'), false));
    renderRecTable(true);
  }

  const COLS = [
    ['sku_id', 'Product'], [null, 'Trend', 'hide-sm'], ['avg_12w', 'Avg 12w', 'num hide-sm'], ['avg_4w', 'Avg 4w', 'num hide-sm'], ['stock_on_hand', 'Stock', 'num hide-xs'],
    ['weeks_of_cover', 'Cover', 'num'], [null, 'Flags'], ['action', 'Recommendation'], ['quantity', 'Qty', 'num'], ['status', 'Decision'],
  ];

  function recRowHtml(r, i) {
    const changed = ['edited', 'alternative', 'rejected'].includes(r.status);
    const qty = changed ? r.decided_qty : r.quantity;
    const act = changed ? r.decided_action : r.action;
    return `<tr class="clickable${i === S.sel ? ' selected' : ''}" data-id="${r.id}" data-i="${i}" tabindex="-1" aria-selected="${i === S.sel}">
      <td><div class="prod"><div class="name" title="${esc(r.sku?.SKU_Name)}">${esc(r.sku?.SKU_Name)}</div><div class="code">${esc(r.sku_id)} · ${esc(r.sku?.Category)}</div></div></td>
      <td class="hide-sm">${sparkline(r.history)}</td>
      <td class="num hide-sm">${fmt.dec1(r.avg_12w)}</td>
      <td class="num hide-sm">${fmt.dec1(r.avg_4w)}</td>
      <td class="num hide-xs">${fmt.int(r.stock_on_hand)}</td>
      <td class="num">${coverHtml(r)}</td>
      <td>${flagsHtml(r.flags)}</td>
      <td><div class="rec">${actionText(act)}${changed && (act !== r.action || qty !== r.quantity) ? `<span class="was">was ${esc(ACTION_TEXT[r.action])}${r.quantity ? ' · ' + fmt.int(r.quantity) : ''}</span>` : ''}</div></td>
      <td class="num">${qty > 0 ? fmt.int(qty) : '<span class="muted">–</span>'}</td>
      <td>${!runLocked() && r.status === 'pending' ? `<button class="btn btn-sm btn-approve" type="button" data-approve="${r.id}" aria-label="Approve ${esc(r.sku_id)}">${icon('check')}Approve</button>` : statusHtml(r.status)}</td>
    </tr>`;
  }

  function renderRecTable(animate) {
    const host = $('#rec-table');
    if (!host) return;
    const rows = visibleRecs();
    if (S.sel >= rows.length) S.sel = rows.length - 1;
    if (!rows.length) {
      host.innerHTML = emptyState('Nothing to show', reviewRecs().length ? 'No SKUs match this filter' : 'No SKUs to review', reviewRecs().length ? 'Try another filter or clear the search box.' : 'Every SKU in this run is an exception. Decide them on the Exceptions page.');
      return;
    }
    const th = COLS.map(([key, label, cls]) => {
      if (!key) return `<th class="${cls || ''}" scope="col">${label}</th>`;
      const sorted = S.sort.key === key;
      return `<th class="${cls || ''}" scope="col" ${sorted ? `aria-sort="${S.sort.dir > 0 ? 'ascending' : 'descending'}"` : ''}><button type="button" data-sort="${key}">${label}<span class="sort">${sorted ? (S.sort.dir > 0 ? '▲' : '▼') : '▲'}</span></button></th>`;
    }).join('');
    host.innerHTML = `<table class="ledger" aria-label="Recommendations"><thead><tr>${th}</tr></thead><tbody>${rows.map(recRowHtml).join('')}</tbody></table>`;
    if (animate) Motion.rows($$('tbody tr', host));
  }

  function refreshAfterDecision(recId, flashKind) {
    const rows = visibleRecs();
    const i = rows.findIndex(r => r.id === recId);
    const tr = $(`#rec-table tr[data-id="${recId}"]`);
    if (tr && i >= 0) {
      tr.outerHTML = recRowHtml(rows[i], i);
      Motion.flash($(`#rec-table tr[data-id="${recId}"]`), FLASH[flashKind]);
    } else renderRecTable(false);
    for (const [id, html] of [['figures', figuresHtml()], ['summary', summaryHtml()]]) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.outerHTML = html;
      $$(`#${id} [data-count]`).forEach(n => { n.textContent = fmt.int(Number(n.dataset.count)); });
    }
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
      refreshAfterDecision(recId, kind);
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
  // Detail drawer
  // ---------------------------------------------------------------------------
  function answerCol(who, flags, action, qty, reason) {
    if (!action) return `<div class="col"><div class="who">${who}</div><p class="why">No answer for this SKU${who.startsWith('Gemini') ? ' (Gemini was not used or was unavailable).' : '.'}</p></div>`;
    return `<div class="col"><div class="who">${who}</div><div class="ans">${actionText(action)}${qty ? `<span class="qty mono">${fmt.int(qty)}</span>` : ''}</div><div class="flags">${(flags || []).length ? flags.map(flagChip).join('') : '<span class="flag flag-NONE">No flags</span>'}</div><p class="why">${esc(reason || '')}</p></div>`;
  }

  function numbersDl(r) {
    const lim = limitsFor(r);
    const items = [
      ['Average, 12 weeks', fmt.dec1(r.avg_12w)], ['Average, 4 weeks', fmt.dec1(r.avg_4w)], ['4 vs 12 weeks', r.ratio_4w_12w ? fmt.signedPct(r.ratio_4w_12w - 1) : '–'],
      ['Stock on hand', fmt.int(r.stock_on_hand)], ['Weeks of cover', fmt.dec1(r.weeks_of_cover) + (S.run.festival ? '<small>with uplift</small>' : '')], ['Without uplift', fmt.dec1(r.weeks_of_cover_no_uplift)],
      [`Latest week ${esc(r.latest_week || '')}`, fmt.int(r.latest_week_units)], ['Latest vs 4-wk avg', fmt.signedPct(r.swing_vs_4w)], ['Weeks of history', fmt.int(r.weeks_of_history)],
      ['Standard reorder', fmt.int(r.sku?.Standard_Reorder_Qty)], ['Allowed cover', lim ? `${lim.min}–${lim.max} wk` : '–'], ['Stock as of', fmt.date(r.inventory_as_of)],
    ];
    return `<dl class="dl">${items.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  }

  function nextWeeks(latest) {
    const m = /^(\d{4})-W(\d{2})$/.exec(latest || '');
    if (!m) return [];
    const out = []; let y = +m[1]; let w = +m[2];
    for (let i = 0; i < 4; i++) {
      w++;
      const t = new Date(Date.UTC(y, 11, 28)); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7) + 3);
      const maxW = Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
      if (w > maxW) { w = 1; y++; }
      out.push(`${y}-W${String(w).padStart(2, '0')}`);
    }
    return out;
  }

  function forecastHtml(r) {
    const f = r.forecast || [];
    if (!f.length) return '';
    const next = nextWeeks(r.latest_week);
    const top = Math.max(...f, r.avg_4w || 0) * 1.15 || 1;
    const H = 96;
    return `<div class="drawer-section"><div class="caps">Forecast, next four weeks <span>${r.llm_forecast ? 'by Gemini' : '4-week average' + (S.run.festival ? ', with festival uplift' : '')}</span></div>
      <div class="fc" role="img" aria-label="Forecast ${f.map((u, i) => `${next[i] || 'week ' + (i + 1)}: ${u}`).join(', ')}">
        ${r.avg_4w ? `<div class="fc-avg" style="bottom:${((r.avg_4w / top) * H).toFixed(0)}px"><span>recent avg ${fmt.dec1(r.avg_4w)}</span></div>` : ''}
        ${f.map(u => `<div class="fc-col"><span class="u">${fmt.int(u)}</span><span class="b" style="height:${((u / top) * H).toFixed(0)}px"></span></div>`).join('')}
      </div>
      <div class="fc-labels">${f.map((_, i) => `<span>${esc((next[i] || 'Week ' + (i + 1)).replace(/^\d{4}-/, ''))}</span>`).join('')}</div></div>`;
  }

  function openPanel(recId, { animate = true, focus = null } = {}) {
    const r = S.recs.find(x => x.id === recId);
    if (!r) return;
    S.panelRecId = recId;
    const panel = $('#side-panel');
    const locked = runLocked();
    const mismatch = r.llm_action && (r.llm_action !== r.rule_action || r.llm_qty !== r.rule_qty || JSON.stringify(r.llm_flags) !== JSON.stringify(r.rule_flags));
    const st = STATUS[r.status];
    const decided = r.status !== 'pending'
      ? `<div class="decided-line ${r.status === 'rejected' ? 'is-reject' : ['edited', 'alternative'].includes(r.status) ? 'is-change' : ''}"><div><b>${st[2]}</b> — ${esc(ACTION_TEXT[r.decided_action] || r.decided_action)}${r.decided_qty ? `, <span class="mono">${fmt.int(r.decided_qty)}</span> units` : ''}${r.last_decision?.override_reason ? `<div class="muted" style="margin-top:2px">Reason: ${esc(r.last_decision.override_reason)}</div>` : ''}${r.last_decision ? `<div class="muted small">${fmt.dateTime(r.last_decision.decided_at)}${locked ? '' : ' · you can still change this below'}</div>` : ''}</div></div>`
      : '';
    panel.innerHTML = `
      <div class="drawer-head">
        <div class="top"><div class="caps">${esc(r.sku_id)} · ${esc(r.sku?.Category)} · ${esc(r.sku?.Perishability)} perishability · ${esc(r.sku?.Distributor_ID)}</div>
          <button class="icon-btn" type="button" data-action="close-panel" aria-label="Close details (Esc)">${icon('x')}</button></div>
        <h2>${esc(r.sku?.SKU_Name)}</h2>
        <div class="verdict"><span class="rec">${actionText(r.action)}</span>${r.quantity ? `<span class="mono">${fmt.int(r.quantity)} units</span>` : ''}${statusHtml(r.status)}<span class="flags" style="flex-direction:row;gap:14px">${(r.flags || []).map(flagChip).join('')}</span></div>
        ${decided}
      </div>
      <div class="drawer-body">
        <div class="drawer-section"><div class="caps">Position</div>${numbersDl(r)}</div>
        ${forecastHtml(r)}
        <div class="drawer-section"><div class="caps">Reasoning <span>${r.llm_action ? (mismatch ? 'the two answers differ' : 'both answers agree') : ''}</span></div>
          <div class="compare ${mismatch ? 'differ' : ''}">${answerCol('Gemini', r.llm_flags || [], r.llm_action, r.llm_qty, r.llm_reason)}${answerCol('Rule checker', r.rule_flags, r.rule_action, r.rule_qty, r.rule_reason)}</div></div>
        <div class="drawer-section"><div class="caps">Alternatives</div>
          ${(r.alternatives || []).length ? `<div class="alts">${r.alternatives.map((a, i) => `<div class="alt"><div><div class="t">${esc(ACTION_TEXT[a.action] || a.action)}<span class="qty mono">${fmt.int(a.quantity)}</span></div><p>${esc(a.reason)}</p></div>${locked ? '' : `<button class="btn btn-sm" type="button" data-alt="${i}">Use this</button>`}</div>`).join('')}</div>` : '<p class="muted small">No alternatives for this SKU.</p>'}
        </div>
      </div>
      ${locked ? '' : `<div class="drawer-foot">
        <div class="field"><label for="p-reason">Reason · required to change the quantity, reject, or use an alternative</label><textarea class="textarea" id="p-reason" rows="2" placeholder="e.g. Distributor confirmed a promotion next week"></textarea><div class="field-error" id="p-reason-err" hidden></div></div>
        <div class="decision-row">
          <button class="btn btn-approve" type="button" data-action="panel-approve">${icon('check')}Approve${r.quantity ? ' ' + fmt.int(r.quantity) : ''} <kbd>A</kbd></button>
          <div class="qty-group"><input class="input" id="p-qty" type="number" min="0" step="1" value="${r.status === 'edited' ? r.decided_qty : r.quantity}" aria-label="New quantity"><button class="btn" type="button" data-action="panel-edit">Change quantity <kbd>E</kbd></button></div>
          <button class="btn btn-reject" type="button" data-action="panel-reject">${icon('x')}Reject <kbd>R</kbd></button>
        </div>
      </div>`}`;
    const wasHidden = panel.hidden;
    panel.hidden = false;
    $('#panel-backdrop').hidden = false;
    if (wasHidden && animate) Motion.panelIn(panel);
    if (animate) Motion.grow($$('.fc-col .b', panel), 'y');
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
      if (err) { err.hidden = false; err.innerHTML = `${icon('alert')}Please write a short reason. Every override needs one so your judgment is recorded.`; }
      return null;
    }
    return v;
  }

  // ---------------------------------------------------------------------------
  // Exceptions page (case files)
  // ---------------------------------------------------------------------------
  function excOptions(e, rec) {
    if (!rec) return [{ choice: 'acknowledge', text: 'Acknowledge – I have checked this and will fix the data at source', qty: null }];
    const opts = [];
    if (rec.rule_action && rec.rule_action !== 'EXCEPTION') opts.push({ choice: 'rules', text: `Rule checker's answer: ${ACTION_TEXT[rec.rule_action]}`, qty: rec.rule_qty });
    if (rec.llm_action && rec.llm_action !== 'EXCEPTION') opts.push({ choice: 'gemini', text: `Gemini's answer: ${ACTION_TEXT[rec.llm_action]}`, qty: rec.llm_qty });
    (rec.alternatives || []).forEach((a, i) => opts.push({ choice: 'alternative', idx: i, text: `${ACTION_TEXT[a.action] || a.action} — ${a.reason}`, qty: a.quantity }));
    opts.push({ choice: 'custom', text: 'Order a quantity I choose', qty: 'input' });
    opts.push({ choice: 'no_order', text: 'Do not order this time', qty: 0 });
    return opts;
  }

  function caseHtml(e, no) {
    const rec = e.recommendation_id ? S.recs.find(r => r.id === e.recommendation_id) : null;
    const caseNo = `CASE ${String(no).padStart(2, '0')} · ${esc(e.sku_id)}`;
    if (e.status === 'decided') {
      return `<article class="case decided" data-exc="${e.id}"><div class="case-decided">
        <div><div class="case-no">${caseNo}</div><div class="what"><b>${esc(rec?.sku?.SKU_Name || e.sku_id)}</b> — ${esc(ACTION_TEXT[e.decision_action] || e.decision_action)}${e.decision_qty ? `, <span class="mono">${fmt.int(e.decision_qty)}</span> units` : ''}</div><div class="note">“${esc(e.note)}”</div></div>
        <div style="display:flex;gap:14px;align-items:center">${statusHtml('exception_decided')}${runLocked() ? '' : `<button class="btn btn-sm" type="button" data-reopen="${e.id}">Change</button>`}</div>
      </div></article>`;
    }
    const opts = excOptions(e, rec);
    const facts = rec ? [['Stock', fmt.int(rec.stock_on_hand)], ['Cover', fmt.dec1(rec.weeks_of_cover) + ' wk'], ['Avg 12w', fmt.dec1(rec.avg_12w)], ['Avg 4w', fmt.dec1(rec.avg_4w)], ['History', rec.weeks_of_history + ' wk']] : [];
    const mismatch = e.types.includes('LLM_RULE_MISMATCH');
    return `<article class="case" data-exc="${e.id}">
      <header class="case-head">
        <div><div class="case-no">${caseNo} · ${e.types.map(t => esc(EXC_INFO[t]?.title || t)).join(' · ')}</div><h3>${esc(rec?.sku?.SKU_Name || 'SKU not in the master list')}</h3></div>
        ${facts.length ? `<div class="facts">${facts.map(([k, v]) => `<div>${k}<b>${v}</b></div>`).join('')}</div>` : ''}
      </header>
      <div class="case-body">
        <div>
          <div class="caps">Why you are needed</div>
          <ol class="reasons-list">${e.details.map(d => `<li>${esc(d.text)}</li>`).join('')}</ol>
          ${rec ? `<div class="caps" style="margin:20px 0 10px">The two answers</div><div class="compare ${mismatch ? 'differ' : ''}">${answerCol('Gemini', rec.llm_flags || [], rec.llm_action, rec.llm_qty, rec.llm_reason)}${answerCol('Rule checker', rec.rule_flags, rec.rule_action, rec.rule_qty, rec.rule_reason)}</div>` : ''}
        </div>
        <div>${runLocked() ? '<p class="muted">This run is locked.</p>' : `
          <fieldset class="options"><legend class="caps">Your decision</legend>
            ${opts.map((o, i) => `<label class="opt"><input type="radio" name="exc-${e.id}" value="${i}" data-choice="${o.choice}" ${o.idx !== undefined ? `data-idx="${o.idx}"` : ''}><span class="t">${esc(o.text)}</span>${o.qty === 'input' ? `<input class="input" type="number" min="0" step="1" placeholder="Qty" data-custom-qty aria-label="Custom quantity for ${esc(e.sku_id)}">` : o.qty !== null ? `<span class="q">${fmt.int(o.qty)}</span>` : ''}</label>`).join('')}
          </fieldset>
          <div class="field" style="margin-top:18px"><label for="note-${e.id}">Note · required</label><textarea class="textarea" id="note-${e.id}" rows="2" placeholder="What you decided and why"></textarea><div class="field-error" hidden></div></div>
          <div style="margin-top:14px"><button class="btn btn-primary" type="button" data-decide-exc="${e.id}">Record decision</button></div>`}
        </div>
      </div>
    </article>`;
  }

  function casesOverviewHtml() {
    const total = S.excs.length;
    const decided = S.excs.filter(e => e.status === 'decided').length;
    const byType = {};
    for (const e of S.excs) for (const t of e.types) byType[t] = (byType[t] || 0) + 1;
    return `<section class="block panel cases-overview" id="cases-overview">
      <div style="min-width:240px"><div class="caps">Decided</div><div class="figure" style="padding:0"><div class="value"><span>${decided}</span><span class="unit"> / ${total}</span></div></div><div class="bar" style="margin-top:12px"><span style="width:${total ? (decided / total) * 100 : 0}%;background:${decided === total ? 'var(--green)' : 'var(--violet)'}"></span></div></div>
      <div><div class="caps">By type</div><div class="type-list">${EXC_ORDER.filter(t => byType[t]).map(t => `<span><span class="marker m-violet" style="margin-right:8px"></span>${esc(EXC_INFO[t].title)}<b>${byType[t]}</b></span>`).join('')}</div>
        <p class="muted small" style="margin-top:14px">${decided === total ? 'All exceptions are decided. Draft purchase orders are unlocked.' : 'Draft purchase orders unlock once every exception has a decision and a note.'}</p></div>
    </section>`;
  }

  async function renderExceptions(page) {
    if (!S.run) { page.innerHTML = noRunHtml(); return; }
    ensureReviewSession();
    let n = 0;
    const groups = EXC_ORDER.map(t => ({ t, items: S.excs.filter(e => e.primary_type === t) })).filter(g => g.items.length);
    page.innerHTML = S.excs.length === 0
      ? `<div class="block panel">${emptyState('All clear', 'No exceptions in this run', 'Every SKU was handled by the rules. Review the recommendations, then create draft purchase orders.', '<a class="btn" href="#/review">Go to review</a>')}</div>`
      : `<p class="block lede">Items the system will not recommend on its own. Each needs your decision and a short note, which is kept as a record of your judgment.</p>
         ${casesOverviewHtml()}
         ${groups.map(g => `<section class="block case-group"><div class="caps"><span class="marker m-violet"></span>${esc(EXC_INFO[g.t].title)} · ${g.items.length}</div><p>${esc(EXC_INFO[g.t].why)}</p>${g.items.map(e => caseHtml(e, ++n)).join('')}</section>`).join('')}`;
    Motion.grow($$('.bar > span', page));
  }

  async function decideException(id) {
    const card = $(`[data-exc="${id}"]`);
    const sel = $('input[type=radio]:checked', card);
    const note = $('textarea', card);
    const err = $('.field-error', card);
    const showErr = (m, el) => { err.hidden = false; err.innerHTML = icon('alert') + esc(m); if (el) { el.classList.add('invalid'); el.focus(); } };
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
      const no = $$('.case').indexOf(card) + 1;
      Motion.collapse($('.case-body', card), () => {
        card.outerHTML = caseHtml(e, no);
        Motion.flash($(`[data-exc="${id}"] .case-decided`), FLASH.approved);
        renderHeader();
        const ov = $('#cases-overview');
        if (ov) ov.outerHTML = casesOverviewHtml();
        if (!S.excs.some(x => x.status === 'open')) toast('All exceptions decided. Draft purchase orders are now unlocked.', 'ok');
      });
    } catch (ex) { showErr(ex.message); }
  }

  // ---------------------------------------------------------------------------
  // Draft purchase orders
  // ---------------------------------------------------------------------------
  async function renderPOs(page) {
    if (!S.run) { page.innerHTML = noRunHtml(); return; }
    const [pos, all] = await Promise.all([get(`/api/runs/${S.run.id}/draft-pos`), get('/api/draft-pos')]);
    const g = S.run.gate;
    const created = S.run.status === 'po_created';
    const byPo = new Map();
    for (const p of pos) { if (!byPo.has(p.po_number)) byPo.set(p.po_number, []); byPo.get(p.po_number).push(p); }
    const blocked = g.open_exceptions > 0 || g.approved_lines === 0;
    const check = (state, n, t, d) => `<div class="check ${state}"><span class="n">${state === 'done' ? icon('check') : n}</span><div><div class="t">${t}</div><div class="d">${d}</div></div></div>`;
    const groupWord = S.app?.po_group_by === 'Distributor_ID' || !S.app?.po_group_by ? 'distributor' : esc(S.app.po_group_by);
    page.innerHTML = `
      <p class="block lede">Only approved lines become draft purchase orders, one per ${groupWord}. Procurement imports the file into Zoho Inventory; nothing is sent automatically.</p>
      <section class="block checklist">
        ${check(g.undecided_lines ? '' : 'done', 1, 'Review the recommendations', created ? 'Locked for this run' : g.undecided_lines ? `${plural(g.undecided_lines, 'line')} not yet decided, and will not be included` : 'Every line decided')}
        ${check(g.open_exceptions ? 'block' : 'done', 2, 'Decide every exception', g.open_exceptions ? `${g.open_exceptions} still open · <a href="#/exceptions">decide them</a>` : 'Nothing open')}
        ${check(created ? 'done' : '', 3, 'Create the draft orders', created ? `${plural(byPo.size, 'purchase order')} created` : `${plural(g.approved_lines, 'approved line')} with a quantity`)}
        <div class="check-action">${created
          ? `<a class="btn btn-primary" href="/api/runs/${S.run.id}/draft-pos.csv" download>${icon('down')}Download CSV for Zoho</a>`
          : `<button class="btn btn-primary" type="button" data-action="create-pos" ${blocked ? 'disabled aria-disabled="true"' : ''} title="${g.open_exceptions ? 'Decide every exception first' : g.approved_lines === 0 ? 'Approve at least one line with a quantity' : ''}">Create draft POs</button>`}</div>
      </section>
      ${[...byPo].map(([po, lines]) => {
        const units = lines.reduce((a, l) => a + l.quantity, 0);
        return `<article class="block po">
          <header class="po-top">
            <div><div class="po-title">Purchase order <span class="po-stamp" style="margin-left:8px">Draft</span></div><div class="po-party">${esc(lines[0].party_name)}</div><div class="po-party-sub">${esc(lines[0].party_id)}</div></div>
            <dl class="po-meta"><dt>PO number</dt><dd>${esc(po)}</dd><dt>Date</dt><dd>${fmt.date(lines[0].po_date)}</dd><dt>Planning run</dt><dd>${S.run.id}</dd><dt>Lines</dt><dd>${lines.length}</dd></dl>
          </header>
          <div class="table-wrap"><table class="ledger"><thead><tr><th>SKU</th><th>Item</th><th class="num">Quantity</th><th>Unit</th></tr></thead><tbody>
            ${lines.map(l => `<tr><td class="mono">${esc(l.sku_id)}</td><td>${esc(l.item_name)}</td><td class="num">${fmt.int(l.quantity)}</td><td>${esc(l.unit)}</td></tr>`).join('')}
          </tbody><tfoot><tr><td></td><td>Total</td><td class="num">${fmt.int(units)}</td><td></td></tr></tfoot></table></div>
        </article>`;
      }).join('')}
      ${!created && !pos.length ? `<div class="block panel">${emptyState('Not created yet', 'No draft purchase orders for this run', 'When every exception is decided and you have approved the lines you want, click <b>Create draft POs</b>.')}</div>` : ''}
      <section class="block"><div class="block-head"><h2>All draft PO files</h2><p>Every file created, across runs</p></div>
      <div class="panel">${all.length ? `<div class="table-wrap"><table class="ledger"><thead><tr><th>Run</th><th>PO number</th><th>Party</th><th>Date</th><th class="num">Lines</th><th class="num">Units</th><th></th></tr></thead><tbody>
        ${all.map(p => `<tr><td class="mono">${p.run_id}</td><td class="mono">${esc(p.po_number)}</td><td>${esc(p.party_name)} <span class="muted mono small">${esc(p.party_id)}</span></td><td>${fmt.date(p.po_date)}</td><td class="num">${p.lines}</td><td class="num">${fmt.int(p.units)}</td><td class="num"><a class="text-btn" href="/api/runs/${p.run_id}/draft-pos.csv" download>${icon('down')}CSV</a></td></tr>`).join('')}
      </tbody></table></div>` : emptyState('None yet', 'No draft purchase orders yet', 'Files appear here once they are created from approved lines.')}</div></section>`;
  }

  async function createPOs() {
    const g = S.run.gate;
    const msg = g.undecided_lines
      ? `${g.undecided_lines} line(s) are still undecided and will NOT be included. Create draft POs from the ${g.approved_lines} approved line(s)? Decisions for this run will then be locked.`
      : `Create draft POs from ${g.approved_lines} approved line(s)? Decisions for this run will then be locked.`;
    if (!confirm(msg)) return;
    try {
      const r = await post(`/api/runs/${S.run.id}/draft-pos`);
      toast(`${plural(r.poCount, 'draft purchase order')} created with ${plural(r.lineCount, 'line')}.`, 'ok');
      await loadRun();
      await route(false);
    } catch (e) { toast(e.message, 'error'); }
  }

  // ---------------------------------------------------------------------------
  // Runs and source data
  // ---------------------------------------------------------------------------
  const RUN_STATUS = { running: ['muted', 'm-ink', 'Running'], ready: ['violet', 'm-violet', 'In review'], failed: ['red', 'm-red', 'Failed'], po_created: ['green', 'm-green', 'POs created'] };

  function dataFilesHtml(files) {
    const SOURCE = { uploaded: ['green', 'm-green', 'Uploaded'], folder: ['muted', 'm-none', 'Data folder'], sample: ['muted', 'm-none', 'Built-in sample'], missing: ['red', 'm-red', 'Missing'] };
    return `<section class="block panel">
      <div class="panel-head"><h2>SAP export files</h2><p>The next run uses these files</p></div>
      <label class="drop" id="dropzone" for="sap-upload">
        ${icon('upload')}
        <span class="txt"><b>Drop the export files here</b>, or click to choose them. Several at once is fine; they are matched by file name.<div class="small">weekly_sales.csv · sku_master.csv · distributor_master.csv · current_inventory.csv · calendar.csv</div></span>
        <span class="btn">Choose files</span>
        <input id="sap-upload" type="file" accept=".csv,text/csv" multiple hidden>
      </label>
      <div class="table-wrap" style="margin-top:12px"><table class="ledger"><thead><tr><th>File</th><th class="hide-sm">Columns</th><th>Source</th><th class="num">Rows</th><th>Uploaded</th><th></th></tr></thead><tbody>
      ${files.map(f => { const missingOptional = f.optional && f.source === 'missing'; const [c, m, t] = missingOptional ? ['muted', 'm-none', 'Not provided'] : (SOURCE[f.source] || ['muted', 'm-none', f.source]); return `<tr><td class="mono">${esc(f.name)}${f.optional ? ' <span class="muted small" style="font-family:var(--sans)">optional</span>' : ''}</td><td class="muted small hide-sm">${esc(f.columns.join(', '))}</td>
        <td><span class="st ${c}"><span class="marker ${m}"></span>${t}</span></td>
        <td class="num">${f.rows === undefined ? '–' : fmt.int(f.rows)}</td><td>${f.uploaded_at ? fmt.dateTime(f.uploaded_at) : '<span class="muted">–</span>'}</td>
        <td class="num">${f.source === 'uploaded' ? `<button class="text-btn" type="button" data-unupload="${esc(f.name)}">Remove upload</button>` : ''}</td></tr>`; }).join('')}
      </tbody></table></div></section>`;
  }

  async function uploadSapFiles(list) {
    const files = [];
    for (const file of list) files.push({ name: file.name.trim().toLowerCase(), content: await file.text() });
    try {
      for (const f of files) await post('/api/data-files', { files: [f] }); // one per request keeps each small
      toast(`${plural(files.length, 'file')} uploaded. The next run will use ${files.length === 1 ? 'it' : 'them'}.`, 'ok');
    } catch (e) { toast(e.message, 'error'); }
    await route(false);
  }

  async function renderRuns(page) {
    page.innerHTML = `<div class="block panel">${skeletonTable(5, 5)}</div><div class="block panel">${skeletonTable(8, 4)}</div>`;
    const [runs, files] = await Promise.all([get('/api/runs'), get('/api/data-files')]);
    page.innerHTML = `${dataFilesHtml(files)}
      <section class="block"><div class="block-head"><h2>Planning runs</h2><p>Each run keeps its cleaning log, numbers, recommendations and decisions</p></div>
      <div class="panel">${runs.length ? `<div class="table-wrap"><table class="ledger"><thead><tr><th>Run</th><th>Started</th><th>Trigger</th><th>Status</th><th>AI</th><th class="num">SKUs</th><th class="num">Decided</th><th class="num">Exceptions</th><th>Data as of</th><th></th></tr></thead><tbody>
      ${runs.map(r => {
        const [c, m, t] = RUN_STATUS[r.status] || ['muted', 'm-none', r.status];
        const ai = r.ai_status === 'rules_only' ? '<span class="st red"><span class="marker m-red"></span>Rules only</span>' : r.ai_status === 'partial' ? '<span class="st amber"><span class="marker m-amber"></span>Partial</span>' : r.ai_status === 'ok' ? '<span class="st muted">Gemini + rules</span>' : '–';
        return `<tr${r.id === S.runId ? ' class="selected"' : ''}><td><b>Run ${r.id}</b><div class="muted small">${fmt.date(r.run_date)}</div></td><td class="nowrap">${fmt.dateTime(r.started_at)}</td><td>${r.trigger === 'schedule' ? 'Scheduled' : 'Manual'}</td>
          <td><span class="st ${c}"><span class="marker ${m}"></span>${t}</span>${r.status === 'running' && r.progress ? `<div class="small muted">${esc(r.progress)}</div>` : ''}${r.error ? `<div class="small" style="color:var(--red);max-width:300px;margin-top:3px">${esc(r.error)}</div>` : ''}</td><td>${ai}</td>
          <td class="num">${r.counts.skus || 0}</td><td class="num">${(r.counts.decided || 0)}</td><td class="num">${r.counts.exceptions || 0}${r.counts.open_exceptions ? ` <span class="muted">(${r.counts.open_exceptions} open)</span>` : ''}</td><td>${fmt.date(r.data_as_of)}</td>
          <td class="num nowrap">${r.status === 'ready' || r.status === 'po_created' ? `<button class="btn btn-sm" type="button" data-open-run="${r.id}">Open</button> ` : ''}${r.status !== 'running' ? `<button class="text-btn" type="button" data-log-run="${r.id}">Cleaning log</button>` : ''}</td></tr>`;
      }).join('')}</tbody></table></div>` : emptyState('No runs yet', 'Nothing has run yet', 'Click <b>Run now</b> in the masthead to make the first run.')}</div></section>`;
    Motion.rows($$('tbody tr', page));
  }

  async function showCleaningLog(runId) {
    openModal(`Cleaning log · run ${runId}`, `<div style="padding:16px">${skeletonTable(6, 4)}</div>`);
    try {
      const rows = await get(`/api/runs/${runId}/cleaning`);
      $('#modal-body').innerHTML = rows.length ? `<div class="table-wrap"><table class="ledger"><thead><tr><th>File · row</th><th>SKU · week</th><th>Problem</th><th>Original</th><th>New</th><th>Fix</th><th>Reason</th></tr></thead><tbody>
        ${rows.map(l => `<tr><td class="mono small">${esc(l.file)}${l.row_ref ? ` · ${l.row_ref}` : ''}</td><td class="mono small nowrap">${esc(l.sku_id || '–')}${l.week ? ' · ' + esc(l.week) : ''}</td><td class="small"><b style="font-weight:500">${esc(String(l.problem_type).replace(/_/g, ' ').toLowerCase())}</b><div class="muted">${esc(l.details || '')}</div></td>
        <td class="mono small">${esc(l.original_value ?? '')}</td><td class="mono small">${esc(l.new_value ?? '')}</td><td class="small nowrap">${l.fix === 'cannot_fix' ? '<span class="st violet"><span class="marker m-violet"></span>Sent to Raghav</span>' : esc(String(l.fix).replace(/_/g, ' '))}</td>
        <td class="small">${esc(l.reason || '')}<div class="muted">${l.source === 'gemini' ? 'Proposed by Gemini' : l.source === 'check' ? 'Check in code' : 'Default fix'}</div></td></tr>`).join('')}
      </tbody></table></div>` : emptyState('Clean', 'Nothing was changed', 'The data passed every check in this run.');
    } catch (e) { $('#modal-body').innerHTML = `<div style="padding:20px"><div class="note-line is-error">${icon('alert')}<div class="grow">${esc(e.message)}</div></div></div>`; }
  }

  // ---------------------------------------------------------------------------
  // Metrics
  // ---------------------------------------------------------------------------
  const C = { ink: '#15181b', accent: '#0f4c3a', grid: '#ebe9e2', axis: '#15181b', text: '#6b7279', band: 'rgba(107,114,121,0.10)', bandLine: 'rgba(107,114,121,0.5)' };

  function chartDefaults() {
    if (!window.Chart) return;
    Chart.defaults.font.family = "'IBM Plex Sans', 'Segoe UI', sans-serif";
    Chart.defaults.font.size = 12;
    Chart.defaults.color = C.text;
    Chart.defaults.borderColor = C.grid;
    Chart.defaults.animation = motionOn() ? { duration: 400, easing: 'easeOutQuart' } : false;
    Chart.defaults.plugins.legend.align = 'start';
    Chart.defaults.plugins.legend.labels.boxWidth = 8;
    Chart.defaults.plugins.legend.labels.boxHeight = 8;
    Chart.defaults.plugins.legend.labels.padding = 14;
    Chart.defaults.plugins.tooltip.backgroundColor = C.ink;
    Chart.defaults.plugins.tooltip.padding = 10;
    Chart.defaults.plugins.tooltip.cornerRadius = 2;
    Chart.defaults.plugins.tooltip.titleFont = { family: "'IBM Plex Mono', monospace", size: 11 };
    Chart.defaults.plugins.tooltip.bodyFont = { family: "'IBM Plex Sans', sans-serif", size: 12 };
    Chart.defaults.interaction = { mode: 'index', intersect: false };
    Chart.defaults.maintainAspectRatio = false;
  }
  function makeChart(id, cfg) {
    const el = document.getElementById(id);
    if (!el || !window.Chart) return;
    // Nothing to plot yet: say so instead of drawing empty axes.
    const hasData = cfg.data.datasets.some(d => d.type !== 'line' || !String(d.label).startsWith('Limit') ? d.data.some(v => v !== null && v !== undefined && v !== 0) : false);
    if (!hasData && !cfg.keepEmpty) { el.closest('.chart-box').innerHTML = emptyState('No data yet', 'Nothing to chart yet', 'This fills in as runs are reviewed.'); return; }
    S.charts.push(new Chart(el, cfg));
  }
  const tickFont = { family: "'IBM Plex Mono', monospace", size: 11 };
  const xAxis = { grid: { display: false }, border: { color: C.axis }, ticks: { font: tickFont } };
  const yAxis = (extra = {}) => ({ beginAtZero: true, border: { display: false }, grid: { color: C.grid }, ...extra, ticks: { font: tickFont, maxTicksLimit: 5, ...(extra.ticks || {}) } });

  // Bars with the pre-system baseline drawn as a shaded band across the whole chart.
  function bandChart(id, labels, values, band, label) {
    const bandPlugin = {
      id: 'baselineBand',
      beforeDatasetsDraw(chart) {
        const { ctx, chartArea: a, scales: { y } } = chart;
        const top = y.getPixelForValue(band[1]); const bottom = y.getPixelForValue(band[0]);
        ctx.save();
        ctx.fillStyle = C.band;
        ctx.fillRect(a.left, top, a.right - a.left, bottom - top);
        ctx.strokeStyle = C.bandLine;
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1;
        for (const yy of [top, bottom]) { ctx.beginPath(); ctx.moveTo(a.left, yy); ctx.lineTo(a.right, yy); ctx.stroke(); }
        ctx.setLineDash([]);
        ctx.fillStyle = C.text;
        ctx.font = "11px 'IBM Plex Sans', sans-serif";
        ctx.textAlign = 'right';
        ctx.fillText('Baseline before this system', a.right - 6, top - 6);
        ctx.restore();
      },
    };
    makeChart(id, {
      type: 'bar',
      data: { labels, datasets: [{ label, data: values, backgroundColor: C.accent, maxBarThickness: 40 }] },
      options: {
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `${label}: ${fmt.inr(c.parsed.y)}` } } },
        scales: { y: yAxis({ suggestedMax: band[1] * 1.25, ticks: { callback: v => fmt.inr(v) } }), x: xAxis },
      },
      plugins: [bandPlugin],
      keepEmpty: true,
    });
  }

  async function renderMetrics(page) {
    page.innerHTML = skeletonPage();
    S.charts.forEach(c => c.destroy()); S.charts = [];
    const m = await get('/api/metrics');
    chartDefaults();
    const runs = m.runs;
    const labels = runs.map(r => `Run ${r.run_id}`);
    const last = [...runs].reverse().find(r => r.decided) || runs[runs.length - 1];
    const b = m.business;
    const base = m.baseline || {};
    const ageLimit = (m.kill_criteria || []).find(k => k.metric === 'data_age_days')?.above;
    const maxReason = Math.max(1, ...m.top_override_reasons.map(r => r.count));
    const chart = (id, title, sub, aria) => `<div class="panel chart-panel"><div class="panel-head"><h2>${title}</h2><p>${sub}</p></div><div class="panel-body"><div class="chart-box"><canvas id="${id}" role="img" aria-label="${aria}"></canvas></div></div></div>`;
    page.innerHTML = `
      ${m.warnings.length ? m.warnings.map(w => `<div class="block note-line is-warn">${icon('alert')}<div class="grow"><b>Warning.</b> ${esc(w.message)}</div></div>`).join('') : `<div class="block note-line is-ok">${icon('check')}<div class="grow">No kill-criteria limits crossed. The limits are set in settings.yaml.</div></div>`}
      ${runs.length ? `
      <section class="block figures">
        ${figure({ label: 'Approved unchanged', value: Math.round((last?.approved_unchanged_pct ?? 0) * 100), unit: '%', blank: last?.approved_unchanged_pct == null, note: last ? `Latest reviewed run ${last.run_id} · ${plural(last.decided, 'decision')}` : '' })}
        ${figure({ label: 'Override rate', value: Math.round((last?.override_rate ?? 0) * 100), unit: '%', blank: last?.override_rate == null, note: 'Changed, rejected or alternative' })}
        ${figure({ label: 'Gemini vs rules mismatch', value: Math.round((last?.mismatch_rate ?? 0) * 100), unit: '%', blank: last?.mismatch_rate == null, note: last?.mismatch_rate == null ? 'Gemini not used in that run' : 'Of the SKUs Gemini answered' })}
        ${figure({ label: 'Review time', value: Math.round(last?.review_minutes ?? 0), unit: ' min', blank: last?.review_minutes == null, note: `Data age at decision: ${last?.data_age_days == null ? '–' : fmt.dec1(last.data_age_days) + ' days'}` })}
      </section>
      <section class="block chart-grid">
        ${chart('ch-approve', 'Approvals and overrides', 'Share of decided lines, per run', 'Approval and override rate per run')}
        ${chart('ch-exc', 'Exceptions by type', 'Count per run', 'Exceptions by type per run')}
        ${chart('ch-mismatch', 'Gemini vs rules mismatch', 'Share of SKUs where the answers differed', 'Mismatch rate per run')}
        ${chart('ch-review', 'Review time', 'Minutes spent reviewing, per run', 'Review minutes per run')}
        ${chart('ch-age', 'Data age at decision', `Days from stock date to first decision${ageLimit ? ` · limit ${ageLimit} days` : ''}`, 'Data age at decision per run')}
        <div class="panel"><div class="panel-head"><h2>Most common override reasons</h2><p>Judgment the rules do not yet capture</p></div><div class="panel-body">
          ${m.top_override_reasons.length ? `<div class="hbar-list">${m.top_override_reasons.map(r => `<div class="hbar"><span>${esc(r.reason)}</span><span class="v">${r.count}</span><span class="t"><span style="width:${(r.count / maxReason) * 100}%"></span></span></div>`).join('')}</div>` : emptyState('None yet', 'No overrides yet', 'Reasons appear here once quantities are changed or lines rejected.')}
        </div></div>
      </section>` : `<div class="block panel">${emptyState('No data yet', 'No runs to measure yet', 'Metrics appear after the first run is reviewed.')}</div>`}
      <section class="block"><div class="block-head"><h2>Business results</h2><p>Against the quarterly baseline before this system</p></div>
        <div class="chart-grid">
          <div class="panel"><div class="panel-head"><h2>Stockout lost sales per quarter</h2><p>Baseline ${fmt.inr(base.stockout_lost_sales_per_quarter?.[0])}–${fmt.inr(base.stockout_lost_sales_per_quarter?.[1])}</p></div><div class="panel-body"><div class="chart-box">${b.quarters.length ? '<canvas id="ch-stockout" role="img" aria-label="Stockout lost sales per quarter versus baseline"></canvas>' : emptyState('No results yet', 'Nothing uploaded', 'Add monthly figures below.')}</div></div></div>
          <div class="panel"><div class="panel-head"><h2>Write-offs per quarter</h2><p>Baseline ${fmt.inr(base.writeoffs_per_quarter?.[0])}–${fmt.inr(base.writeoffs_per_quarter?.[1])}</p></div><div class="panel-body"><div class="chart-box">${b.quarters.length ? '<canvas id="ch-writeoff" role="img" aria-label="Write-offs per quarter versus baseline"></canvas>' : emptyState('No results yet', 'Nothing uploaded', 'Add monthly figures below.')}</div></div></div>
        </div>
        ${b.quarters.some(q => q.months < 3) ? '<p class="muted small" style="margin-top:10px">Quarters with fewer than three months uploaded are partial and will look lower than they are.</p>' : ''}
      </section>
      <section class="block panel">
        <div class="panel-head"><h2>Add business results</h2><div style="display:flex;gap:16px;align-items:center"><a class="text-btn" href="/api/business-results/template.csv" download>Download template</a><label class="btn btn-sm" for="br-file">${icon('upload')}Upload CSV<input id="br-file" type="file" accept=".csv,text/csv" hidden></label></div></div>
        <div class="panel-body"><div class="form-row">
          <div class="field"><label for="br-month">Month</label><input class="input" id="br-month" type="month"></div>
          <div class="field"><label for="br-stock">Stockout lost sales (₹)</label><input class="input mono" id="br-stock" type="number" min="0" step="1000" placeholder="650000"></div>
          <div class="field"><label for="br-wo">Write-offs (₹)</label><input class="input mono" id="br-wo" type="number" min="0" step="1000" placeholder="350000"></div>
          <button class="btn btn-primary" type="button" data-action="save-br" style="height:38px">Save month</button>
        </div></div>
      </section>`;
    animateNumbers(page);

    if (runs.length) {
      const pctTicks = { callback: v => fmt.pct(v) };
      makeChart('ch-approve', {
        type: 'line',
        data: { labels, datasets: [
          { label: 'Approved unchanged', data: runs.map(r => r.approved_unchanged_pct), borderColor: SERIES[0], backgroundColor: SERIES[0], borderWidth: 2, pointRadius: 4, pointStyle: 'rect', spanGaps: true },
          { label: 'Override rate', data: runs.map(r => r.override_rate), borderColor: SERIES[1], backgroundColor: SERIES[1], borderWidth: 2, pointRadius: 4, pointStyle: 'rect', spanGaps: true },
        ] },
        options: { scales: { y: yAxis({ max: 1, ticks: pctTicks }), x: xAxis }, plugins: { legend: { labels: { usePointStyle: true, pointStyle: 'rect' } }, tooltip: { callbacks: { label: c => `${c.dataset.label}: ${fmt.pct(c.parsed.y)}` } } } },
      });
      const types = EXC_ORDER.filter(t => runs.some(r => r.exceptions_by_type[t]));
      makeChart('ch-exc', {
        type: 'bar',
        data: { labels, datasets: types.map(t => ({ label: EXC_INFO[t].title, data: runs.map(r => r.exceptions_by_type[t] || 0), backgroundColor: SERIES[EXC_ORDER.indexOf(t)], borderColor: '#fff', borderWidth: { top: 2 }, borderSkipped: false, maxBarThickness: 36 })) },
        options: { scales: { x: { ...xAxis, stacked: true }, y: yAxis({ stacked: true, ticks: { precision: 0 } }) } },
      });
      makeChart('ch-mismatch', {
        type: 'line',
        keepEmpty: true,
        data: { labels, datasets: [{ label: 'Mismatch rate', data: runs.map(r => r.mismatch_rate), borderColor: C.ink, backgroundColor: C.ink, borderWidth: 2, pointRadius: 4, pointStyle: 'rect', spanGaps: false }] },
        options: { scales: { y: yAxis({ suggestedMax: 0.3, ticks: pctTicks }), x: xAxis }, plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `Mismatch: ${fmt.pct(c.parsed.y)}` } } } },
      });
      makeChart('ch-review', {
        type: 'bar',
        data: { labels, datasets: [{ label: 'Review minutes', data: runs.map(r => r.review_minutes), backgroundColor: C.accent, maxBarThickness: 36 }] },
        options: { scales: { y: yAxis({ title: { display: true, text: 'minutes' } }), x: xAxis }, plugins: { legend: { display: false } } },
      });
      const ageSets = [{ label: 'Data age (days)', data: runs.map(r => r.data_age_days), backgroundColor: C.accent, maxBarThickness: 36 }];
      if (ageLimit) ageSets.push({ type: 'line', label: `Limit (${ageLimit} days)`, data: runs.map(() => ageLimit), borderColor: '#a3352b', borderDash: [4, 4], borderWidth: 1.5, pointRadius: 0 });
      makeChart('ch-age', {
        type: 'bar',
        data: { labels, datasets: ageSets },
        options: { scales: { y: yAxis({ title: { display: true, text: 'days' } }), x: xAxis }, plugins: { legend: { display: !!ageLimit } } },
      });
    }
    if (b.quarters.length) {
      const ql = b.quarters.map(q => q.quarter.replace('-', ' ') + (q.months < 3 ? ' (partial)' : ''));
      bandChart('ch-stockout', ql, b.quarters.map(q => q.stockout_lost_sales), base.stockout_lost_sales_per_quarter || [0, 0], 'Stockout lost sales');
      bandChart('ch-writeoff', ql, b.quarters.map(q => q.writeoffs), base.writeoffs_per_quarter || [0, 0], 'Write-offs');
    }
  }

  async function saveBusinessResults(body) {
    try {
      const r = await post('/api/business-results', body);
      toast(`Saved ${plural(r.saved, 'month')} of results.`, 'ok');
      await route(false);
    } catch (e) { toast(e.message, 'error'); }
  }

  // ---------------------------------------------------------------------------
  // Rules
  // ---------------------------------------------------------------------------
  // Defaults the brief left open; listed for Raghav to confirm, with the current value.
  function toConfirm(p) {
    if (!p.high_demand) return [];
    return [
      ['"Average weekly sales" means the 12-week average.', p.average_weekly_sales === 'avg_4w' ? '4-week average' : '12-week average'],
      ['Festival uplift multiplies average weekly sales for the weeks-of-cover checks.', `×${p.festival_uplift.multiplier}`],
      ['The high-demand check compares raw sales, without the uplift.', p.high_demand.apply_festival_uplift ? 'uplift applied' : 'raw sales'],
      ['How flags combine into an action (table opposite).', `${(p.flag_combinations || []).length} combinations`],
      ['Sudden swing: the latest week this far from the 4-week average is an exception.', fmt.pct(p.exceptions?.sudden_swing_threshold)],
    ];
  }

  async function renderRules(page) {
    page.innerHTML = skeletonPage();
    const r = await get('/api/rules');
    const p = r.parsed || {};
    const items = p.high_demand ? [
      ['01', 'High demand', `4-week average more than ${fmt.pct(p.high_demand.above_12w_average_by)} above the 12-week average`, `${p.high_demand.reorder_multiplier}× standard`],
      ['02', 'Stockout risk', 'Stock below this many weeks of average weekly sales', `< ${p.stockout_risk.min_weeks_of_cover} wk`],
      ['03', 'Overstock risk', 'Stock above this many weeks of average weekly sales', `> ${p.overstock_risk.max_weeks_of_cover} wk`],
      ['04', 'Festival uplift', 'Average weekly sales multiplied in festival months (calendar.csv)', `×${p.festival_uplift.multiplier}${p.festival_uplift.enabled === false ? ' (off)' : ''}`],
      ['05', 'Perishables', `"${p.perishables.perishability_value}" perishability uses tighter cover limits`, `${p.perishables.min_weeks_of_cover}–${p.perishables.max_weeks_of_cover} wk`],
      ['—', 'Average weekly sales', 'Which average the stock-cover checks use', p.average_weekly_sales === 'avg_4w' ? '4-week' : '12-week'],
      ['—', 'New launch', 'Less history than this goes to Raghav', `< ${p.exceptions?.new_launch_min_weeks} wk`],
      ['—', 'Sudden swing', 'Latest week this far from the 4-week average goes to Raghav', fmt.pct(p.exceptions?.sudden_swing_threshold)],
    ] : [];
    page.innerHTML = `
      <p class="block lede">${r.source === 'database' ? "Raghav's planning rules, saved online from this page." : `Raghav's planning rules, kept in <span class="mono">${esc(r.path)}</span>.`} Edit the numbers here${S.app?.cloud ? '' : ' or in the file'}; changes apply from the next run, with no code changes.</p>
      ${r.problems.length ? `<div class="block note-line is-error">${icon('alert')}<div class="grow"><b>The rules file has a problem.</b> ${esc(r.problems.join(' '))}</div></div>` : ''}
      <div class="block rules-layout">
        <div>
          <section class="panel"><div class="panel-head"><h2>Rules in force</h2><p>Applied to every SKU by the rule checker</p></div>
            ${items.map(([n, t, d, v]) => `<div class="rule-row"><span class="no">${n}</span><div><div class="t">${esc(t)}</div><div class="d">${esc(d)}</div></div><span class="v">${esc(v)}</span></div>`).join('')}</section>
          <section class="panel" style="margin-top:22px"><div class="panel-head"><h2>Flag combinations</h2><p>How flags become an action</p></div><div class="table-wrap"><table class="ledger"><thead><tr><th>Flags</th><th>Action</th><th class="num">× standard</th></tr></thead><tbody>
            ${(p.flag_combinations || []).map(c => `<tr><td>${c.flags.length ? `<div class="flags">${c.flags.map(flagChip).join('')}</div>` : '<span class="flag flag-NONE">None</span>'}</td><td>${c.action === 'EXCEPTION' ? '<span class="st violet"><span class="marker m-violet"></span>Exception for Raghav</span>' : `<span class="rec">${actionText(c.action)}</span>`}</td><td class="num">${c.quantity_multiplier}</td></tr>`).join('')}
          </tbody></table></div></section>
          <section class="panel" style="margin-top:22px"><div class="panel-head"><h2>To confirm with Raghav</h2><p>Defaults chosen where the brief was not specific</p></div>
            <ul class="confirm">${toConfirm(p).map(([q, v]) => `<li><span>${esc(q)}</span><span class="now">${esc(v)}</span></li>`).join('')}</ul></section>
        </div>
        <section class="panel"><div class="panel-head"><h2>rules.yaml</h2><div style="display:flex;gap:8px"><button class="btn btn-sm" type="button" data-action="reset-rules">Undo edits</button><button class="btn btn-sm btn-primary" type="button" data-action="save-rules">Save rules</button></div></div>
          <textarea class="textarea editor" id="rules-text" spellcheck="false" aria-label="rules.yaml contents">${esc(r.text)}</textarea>
          <div class="panel-foot">Only change the numbers and words after the colons.${S.app?.cloud ? '' : ' The previous version is kept as rules.yaml.bak.'}<div class="field-error" id="rules-err" hidden style="margin-top:6px"></div></div>
        </section>
      </div>`;
    S.rulesText = r.text;
  }

  // ---------------------------------------------------------------------------
  // Modal
  // ---------------------------------------------------------------------------
  let lastFocus = null;
  function openModal(title, html, narrow = false) {
    lastFocus = document.activeElement;
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = html;
    $('#modal .modal').classList.toggle('narrow', narrow);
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
    const rows = [['J or ↓', 'Next row'], ['K or ↑', 'Previous row'], ['Enter', 'Open the detail panel'], ['A', 'Approve the selected row'], ['E', 'Change quantity'], ['R', 'Reject (a reason is required)'], ['Esc', 'Close the panel or dialog'], ['/', 'Search SKUs'], ['G then R / X / P / M', 'Go to Review / Exceptions / POs / Metrics'], ['?', 'Show this list']];
    openModal('Keyboard shortcuts', `<table class="shortcuts"><tbody>${rows.map(([k, d]) => `<tr><td>${k.split(' ').map(x => (x.length <= 6 && x !== 'or' && x !== 'then' && x !== '/' ? `<kbd>${esc(x)}</kbd>` : esc(x))).join(' ')}</td><td>${esc(d)}</td></tr>`).join('')}</tbody></table>`, true);
  }

  // ---------------------------------------------------------------------------
  // Router
  // ---------------------------------------------------------------------------
  const PAGES = { review: renderReview, exceptions: renderExceptions, pos: renderPOs, runs: renderRuns, metrics: renderMetrics, rules: renderRules };
  let firstRoute = true;
  async function route(animate = true) {
    const name = (location.hash.replace(/^#\/?/, '') || 'review').split('?')[0];
    S.page = PAGES[name] ? name : 'review';
    const fn = PAGES[S.page];
    $$('#tabs .tab').forEach(a => { const on = a.dataset.route === S.page; a.classList.toggle('active', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    moveTabInk(!firstRoute);
    if (S.page !== 'review') closePanel();
    S.charts.forEach(c => c.destroy()); S.charts = [];
    const page = $('#page');
    if (animate && !S.run && ['review', 'exceptions', 'pos'].includes(S.page)) page.innerHTML = skeletonPage();
    try {
      await Promise.all([loadState(), firstRoute ? loadRunList() : Promise.resolve()]);
      if (['review', 'exceptions', 'pos'].includes(S.page) || (!S.run && S.runId)) await loadRun();
      renderHeader();
      await fn(page);
    } catch (e) {
      page.innerHTML = `<div class="block panel">${emptyState('Something went wrong', 'This page could not be loaded', esc(e.message), '<button class="btn" type="button" data-action="retry">Try again</button>')}</div>`;
    }
    if (animate) { Motion.page(page); window.scrollTo(0, 0); }
    firstRoute = false;
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------
  document.addEventListener('click', async (ev) => {
    const t = ev.target.closest('button, a, tr.clickable, label.opt');
    if (!t) return;
    const act = t.dataset.action;
    if (act === 'run-now' || t.id === 'run-now') return runNow();
    if (act === 'retry') return route();
    if (act === 'cleaning-log') return showCleaningLog(S.run.id);
    if (act === 'close-panel') return closePanel();
    if (act === 'approve-all') {
      const n = reviewRecs().filter(r => r.status === 'pending').length;
      if (!confirm(`Approve all ${n} pending recommendations as they are?`)) return;
      try { await post(`/api/runs/${S.run.id}/approve-all`); toast(`${plural(n, 'recommendation')} approved.`, 'ok'); pingReview(); await loadRun(); renderRecTable(false); refreshAfterDecision(-1); Motion.rows($$('#rec-table tbody tr')); } catch (e) { toast(e.message, 'error'); }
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
    if (t.dataset.filter) {
      S.filter = t.dataset.filter; S.sel = -1;
      $$('[data-filter]').forEach(b => b.setAttribute('aria-pressed', b === t));
      Motion.ink($('#ftab-ink'), t, true);
      renderRecTable(true);
      return;
    }
    if (t.dataset.sort) { const k = t.dataset.sort; S.sort = { key: k, dir: S.sort.key === k ? -S.sort.dir : 1 }; renderRecTable(false); return; }
    if (t.matches('tr.clickable')) { selectRow(Number(t.dataset.i), { scroll: false }); openPanel(Number(t.dataset.id)); return; }
    if (t.dataset.decideExc) return decideException(Number(t.dataset.decideExc));
    if (t.dataset.reopen) {
      const e = S.excs.find(x => x.id === Number(t.dataset.reopen)); e.status = 'open';
      const card = $(`[data-exc="${e.id}"]`); const no = $$('.case').indexOf(card) + 1;
      card.outerHTML = caseHtml(e, no); Motion.fade($(`[data-exc="${e.id}"]`)); return;
    }
    if (act === 'create-pos') return createPOs();
    if (t.dataset.openRun) { S.runId = Number(t.dataset.openRun); S.run = null; location.hash = '#/review'; return; }
    if (t.dataset.logRun) return showCleaningLog(Number(t.dataset.logRun));
    if (t.dataset.unupload) {
      if (!confirm(`Stop using the uploaded ${t.dataset.unupload}? The next run will use the built-in file instead.`)) return;
      try { await api('DELETE', `/api/data-files/${encodeURIComponent(t.dataset.unupload)}`); toast('Upload removed.', 'ok'); } catch (e) { toast(e.message, 'error'); }
      return route(false);
    }
    if (t.id === 'signout-btn') { try { await post('/api/logout'); } catch { /* ignore */ } location.replace('/login.html'); return; }
    if (t.id === 'shortcuts-btn') return showShortcuts();
    if (act === 'save-br') {
      const month = $('#br-month').value; const s = $('#br-stock').value; const w = $('#br-wo').value;
      if (!month || s === '' || w === '') { toast('Fill in the month and both amounts.', 'error'); return; }
      return saveBusinessResults({ rows: [{ month, stockout_lost_sales: s, writeoffs: w }] });
    }
    if (act === 'save-rules') {
      const err = $('#rules-err');
      try { await put('/api/rules', { text: $('#rules-text').value }); err.hidden = true; toast('Rules saved. They apply from the next run.', 'ok'); await route(false); } catch (e) { err.hidden = false; err.innerHTML = icon('alert') + esc(e.message); }
      return;
    }
    if (act === 'reset-rules') { $('#rules-text').value = S.rulesText; $('#rules-err').hidden = true; return; }
    if (t.matches('label.opt')) {
      const card = t.closest('.case');
      $$('label.opt', card).forEach(l => l.classList.toggle('checked', l.querySelector('input[type=radio]').checked));
    }
  });

  document.addEventListener('change', (ev) => {
    if (ev.target.id === 'run-picker') { S.runId = Number(ev.target.value); S.run = null; S.sel = -1; route(); return; }
    if (ev.target.id === 'sap-upload' && ev.target.files.length) { uploadSapFiles([...ev.target.files]); return; }
    if (ev.target.id === 'br-file') {
      const f = ev.target.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => saveBusinessResults({ csv: String(reader.result) });
      reader.onerror = () => toast('The file could not be read.', 'error');
      reader.readAsText(f);
    }
    if (ev.target.matches('.opt input[type=radio]')) {
      const card = ev.target.closest('.case');
      $$('label.opt', card).forEach(l => l.classList.toggle('checked', l.querySelector('input[type=radio]').checked));
      if (ev.target.dataset.choice === 'custom') $('[data-custom-qty]', card)?.focus();
    }
  });

  // Drag and drop for the SAP export files
  document.addEventListener('dragover', (ev) => { const dz = ev.target.closest?.('#dropzone'); if (dz) { ev.preventDefault(); dz.classList.add('over'); } });
  document.addEventListener('dragleave', (ev) => { const dz = ev.target.closest?.('#dropzone'); if (dz && !dz.contains(ev.relatedTarget)) dz.classList.remove('over'); });
  document.addEventListener('drop', (ev) => {
    const dz = ev.target.closest?.('#dropzone');
    if (!dz) return;
    ev.preventDefault();
    dz.classList.remove('over');
    const files = [...(ev.dataTransfer?.files || [])].filter(f => /\.csv$/i.test(f.name));
    if (files.length) uploadSapFiles(files); else toast('Please drop .csv files.', 'error');
  });

  document.addEventListener('input', (ev) => {
    if (ev.target.id === 'rec-search') { S.search = ev.target.value; S.sel = -1; renderRecTable(false); }
    if (ev.target.classList.contains('invalid')) ev.target.classList.remove('invalid');
    if (ev.target.matches('[data-custom-qty]')) { const radio = ev.target.closest('.opt').querySelector('input[type=radio]'); radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); }
  });

  $('#panel-backdrop').addEventListener('click', closePanel);
  $('#modal-close').addEventListener('click', closeModal);
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  window.addEventListener('hashchange', () => route());
  window.addEventListener('resize', () => { moveTabInk(false); Motion.ink($('#ftab-ink'), $('#ftabs .ftab[aria-pressed="true"]'), false); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pingReview(); });
  if (document.fonts?.ready) document.fonts.ready.then(() => { moveTabInk(false); Motion.ink($('#ftab-ink'), $('#ftabs .ftab[aria-pressed="true"]'), false); });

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
      if (S.app.latest_run && S.app.latest_run.id !== before) { toast(`A new run (${S.app.latest_run.id}) is ready. Choose it from the run picker.`); await loadRunList(); }
      renderHeader();
    } catch { /* ignore */ }
  }, 60000);
})();
