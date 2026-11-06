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
    review: '<path d="M4 6h16M4 12h10M4 18h7"/><path d="M15 17l2 2 4-4"/>',
    flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
    doc: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    play: '<path d="M7 5l12 7-12 7z"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    alert: '<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
    down: '<path d="M12 4v12M6 11l6 6 6-6M5 20h14"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
    keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
    logout: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M10 16l-4-4 4-4M6 12h10"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    bolt: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
    cart: '<path d="M3 4h2l2.4 11h10.2L20 7H6.2"/><circle cx="9" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/>',
    pause: '<path d="M9 5v14M15 5v14"/>',
    minus: '<path d="M6 12h12"/>',
    sprout: '<path d="M12 21v-9"/><path d="M12 13c0-4-3-6-7-6 0 4 3 6 7 6zM12 11c0-4 3-7 8-7 0 5-3 7-8 7z"/>',
    shield: '<path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    file: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    broom: '<path d="M4 20h16M7 16l9-12 3 2-9 12H7z"/>',
    truck: '<path d="M3 6h11v10H3zM14 9h4l3 3v4h-7"/><circle cx="7" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/>',
    swing: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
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
    dateLong: (s) => (s ? new Date(s.length === 10 ? s + 'T00:00:00' : s).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) : '–'),
    dateShort: (s) => (s ? new Date(s.length === 10 ? s + 'T00:00:00' : s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '–'),
    dateTime: (s) => (s ? new Date(s).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–'),
  };

  const ACTION_TEXT = { REORDER_IMMEDIATE: 'Reorder now', REORDER: 'Reorder', PAUSE: 'Pause order', NO_ACTION: 'No action', EXCEPTION: 'Needs decision', REJECTED: 'Rejected', NO_ORDER: 'No order' };
  const ACTION_STYLE = { REORDER_IMMEDIATE: ['urgent', 'bolt'], REORDER: ['reorder', 'cart'], PAUSE: ['pause', 'pause'], NO_ACTION: ['', 'minus'], EXCEPTION: ['', 'flag'], REJECTED: ['urgent', 'x'], NO_ORDER: ['', 'minus'] };
  const FLAG_TEXT = { STOCKOUT_RISK: 'Stockout risk', OVERSTOCK_RISK: 'Overstock', HIGH_DEMAND: 'High demand' };
  const EXC_INFO = {
    DATA_ISSUE: { title: 'Data issues', why: 'Part of the data for these items had a problem that could not be fixed safely without you.', icon: 'broom' },
    LLM_RULE_MISMATCH: { title: 'Gemini and the rules disagree', why: 'Gemini and the rule checker gave different answers. Decide which one is right.', icon: 'cpu' },
    CONFLICTING_FLAGS: { title: 'Conflicting flags', why: 'The rules point in opposite directions, for example overstock and high demand together.', icon: 'sliders' },
    UNUSUAL_DISTRIBUTOR: { title: 'Unusual distributor', why: 'The distributor is inactive, unknown, or behaving unusually.', icon: 'truck' },
    SUDDEN_SWING: { title: 'Sudden sales swing', why: "The latest week's sales moved sharply away from the recent average.", icon: 'swing' },
    NEW_LAUNCH: { title: 'New launches', why: 'There is not enough sales history yet for the rules to be reliable.', icon: 'sprout' },
  };
  const EXC_ORDER = Object.keys(EXC_INFO);
  const STATUS = {
    pending: ['muted', 'Pending'],
    approved: ['green', 'Approved'],
    edited: ['blue', 'Quantity changed'],
    alternative: ['blue', 'Alternative chosen'],
    rejected: ['red', 'Rejected'],
    exception_open: ['violet', 'Needs decision'],
    exception_decided: ['green', 'Decided'],
  };
  // Categorical series colours (fixed order, never cycled) for charts with several series.
  const SERIES = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
  const MIX = { stockout: '#b83b33', overstock: '#d69a26', demand: '#2c5eae', exception: '#6648b8', none: '#d8d2c3' };

  const flagChip = (f) => `<span class="flag flag-${f}"><span class="marker"></span>${FLAG_TEXT[f] || f}</span>`;
  const flagsHtml = (flags) => (flags && flags.length ? `<div class="flags">${flags.map(flagChip).join('')}</div>` : '<span class="flag flag-NONE">—</span>');
  const statusHtml = (s) => { const [c, t] = STATUS[s] || ['muted', s]; return `<span class="st ${c}"><span class="marker"></span>${t}</span>`; };
  const recHtml = (action) => { const [cls, ic] = ACTION_STYLE[action] || ['', 'minus']; return `<span class="rec ${cls}"><span class="ri">${icon(ic)}</span>${esc(ACTION_TEXT[action] || action)}</span>`; };
  const plural = (n, one, many = one + 's') => `${fmt.int(n)} ${n === 1 ? one : many}`;
  const tileClass = (s) => 'c' + (Math.abs([...String(s || '')].reduce((a, c) => a * 31 + c.charCodeAt(0), 7)) % 6);
  const initials = (s) => {
    const words = String(s || '').split(/[\s-]+/).filter(Boolean);
    return (words.length > 1 ? words.map(w => w[0]).join('') : (words[0] || '–')).slice(0, 2).toUpperCase();
  };

  // ---------------------------------------------------------------------------
  // Motion (GSAP). Each animation 0.4s or less; everything off with "reduce motion".
  // ---------------------------------------------------------------------------
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const motionOn = () => !reduceMotion.matches && !!window.gsap;
  const MAX = 0.4;
  const Motion = {
    // Title rises from its mask, chips fade, then sections arrive in sequence.
    page(root) {
      if (!motionOn()) return;
      gsap.fromTo('#page-title', { yPercent: 108 }, { yPercent: 0, duration: 0.4, ease: 'power3.out' });
      gsap.fromTo(['#page-eyebrow', '#meta-line .chip'], { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.3, stagger: 0.02, ease: 'power2.out', clearProps: 'transform,opacity' });
      const blocks = $$(':scope > .block, :scope > .row-2, :scope > .sec-head, :scope > .kpis', root);
      if (!blocks.length) return;
      const dur = 0.35;
      const stagger = Math.min(0.05, (MAX - dur) / Math.max(1, blocks.length - 1) + 0.03);
      gsap.fromTo(blocks, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: dur, stagger, ease: 'power3.out', clearProps: 'transform,opacity' });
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
    grow(els, axis = 'x') {
      if (!motionOn() || !els.length) return;
      const dur = 0.4;
      gsap.fromTo(els, axis === 'x' ? { scaleX: 0 } : { scaleY: 0 }, { scaleX: 1, scaleY: 1, duration: dur, ease: 'power3.out', clearProps: 'transform' });
    },
    ring(circle) {
      if (!circle) return;
      const full = Number(circle.dataset.full); const off = Number(circle.dataset.offset);
      if (!motionOn()) { circle.style.strokeDashoffset = off; return; }
      gsap.fromTo(circle, { strokeDashoffset: full }, { strokeDashoffset: off, duration: MAX, ease: 'power3.out' });
    },
    // Indicators that slide to the active item (nav, segmented filter).
    slide(el, target, axis, animate = true) {
      if (!el) return;
      if (!target) { el.style.opacity = 0; return; }
      el.style.opacity = 1;
      const props = axis === 'y' ? { y: target.offsetTop, height: target.offsetHeight } : { x: target.offsetLeft - 4, y: target.offsetTop - 4, width: target.offsetWidth };
      if (!window.gsap) { el.style.transform = `translate(${props.x || 0}px, ${props.y || 0}px)`; if (props.width) el.style.width = props.width + 'px'; if (props.height) el.style.height = props.height + 'px'; return; }
      if (!motionOn() || !animate) { gsap.set(el, props); return; }
      gsap.to(el, { ...props, duration: 0.3, ease: 'power3.out' });
    },
    panelIn(el) { if (motionOn()) gsap.fromTo(el, { x: 40, opacity: 0 }, { x: 0, opacity: 1, duration: 0.3, ease: 'power3.out', clearProps: 'transform,opacity' }); },
    panelOut(el, done) { if (motionOn()) gsap.to(el, { x: 40, opacity: 0, duration: 0.2, ease: 'power2.in', onComplete: done }); else done(); },
    pop(el) { if (motionOn() && el) gsap.fromTo(el, { opacity: 0, y: -8, scale: 0.98 }, { opacity: 1, y: 0, scale: 1, duration: 0.22, ease: 'power2.out', clearProps: 'transform,opacity' }); },
    fade(el) { if (motionOn() && el) gsap.fromTo(el, { opacity: 0 }, { opacity: 1, duration: 0.2 }); },
    toastIn(el) { if (motionOn()) gsap.fromTo(el, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.3, ease: 'power3.out' }); },
    flash(el, color) {
      if (!el || !motionOn()) return;
      gsap.fromTo(el, { backgroundColor: color }, { backgroundColor: 'rgba(0,0,0,0)', duration: MAX, ease: 'power1.out', clearProps: 'backgroundColor' });
    },
    collapse(el, done) {
      if (!motionOn()) { done(); return; }
      gsap.to(el, { height: 0, opacity: 0, paddingTop: 0, paddingBottom: 0, duration: 0.3, ease: 'power2.inOut', onComplete: done });
    },
  };
  const FLASH = { approved: '#e7f4ec', override: '#ebf1fb', rejected: '#fcecea', exception: '#f2eefb' };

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
    panelRecId: null, sessions: {}, charts: [], panelChart: null, page: 'review',
    prevRecs: null, distributors: null,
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
    // The previous run's answers, for "what changed since the last run".
    S.prevRecs = null;
    if (run.previous_run) {
      try { S.prevRecs = new Map((await get(`/api/runs/${run.previous_run.id}/recommendations`)).map(r => [r.sku_id, r])); } catch { /* not critical */ }
    }
  }
  async function loadRunList() {
    try { S.runs = (await get('/api/runs')).filter(r => r.status === 'ready' || r.status === 'po_created'); } catch { S.runs = []; }
  }

  // ---------------------------------------------------------------------------
  // Shell
  // ---------------------------------------------------------------------------
  const TITLES = {
    review: ['Recommendations', 'Review'],
    exceptions: ['Exceptions', 'Exceptions'],
    pos: ['Purchase orders', 'Purchase orders'],
    runs: ['Runs <em>&amp;</em> data', 'Runs & data'],
    metrics: ['Performance', 'Performance'],
    rules: ['Planning rules', 'Rules'],
  };

  function renderHeader() {
    const run = S.run;
    const a = S.app;
    const [title, crumb] = TITLES[S.page] || TITLES.review;
    $('#page-title').innerHTML = title;
    $('#crumb').textContent = crumb;
    document.title = `${crumb} · Freshroots Demand Planner`;
    $('#page-eyebrow').textContent = run ? `Planning run ${run.id} · ${fmt.dateLong(run.run_date)}${!isLatestRun() ? ' · earlier run' : ''}` : 'Freshroots demand planning';

    const chips = [];
    if (run) {
      if (run.data_as_of) {
        // Age of the stock figures on the day of this run (an older run is judged as it was then).
        const age = Math.round((new Date(run.run_date + 'T00:00:00') - new Date(run.data_as_of + 'T00:00:00')) / 86400000);
        const fresh = age <= a.inventory_max_age_days;
        chips.push(`<span class="chip ${fresh ? 'ok' : 'warn'}" title="Stock figures were ${age} day(s) old on the run date (${fmt.date(run.run_date)}). Limit: ${a.inventory_max_age_days} days.">${icon(fresh ? 'check' : 'clock')}<span>Data as of</span><b>${fmt.date(run.data_as_of)}</b><span>· ${fresh ? 'current' : 'out of date'}, ${plural(age, 'day')}</span></span>`);
      }
      // Demo: runs planned as of a fixed date (settings.yaml plan_as_of), not today.
      if (a.run_date_setting && run.run_date === a.run_date_setting && run.run_date !== a.today) {
        chips.push(`<span class="chip brand" title="Set by plan_as_of in settings.yaml (or RUN_DATE). The run is worked out as if it were this date, so the sample export is not reported as out of date. Today is ${fmt.date(a.today)}.">${icon('clock')}<span>Planned as of</span><b>${fmt.date(run.run_date)}</b><span>· demo date</span></span>`);
      }
      chips.push(`<span class="chip">${icon('calendar')}<span class="k">Sales to</span><b class="mono">${esc(run.latest_week || '–')}</b></span>`);
      if (run.festival) chips.push(`<span class="chip brand" title="Rule 4: average weekly sales are raised for the stock-cover checks.">${icon('sprout')}<span>Festival month</span><b>+${Math.round((run.festival_multiplier - 1) * 100)}% uplift</b></span>`);
      if (run.ai_status === 'rules_only') chips.push(`<span class="chip bad" title="${esc(run.ai_note || '')}">${icon('alert')}<b>AI unavailable – rules only</b></span>`);
      else if (run.ai_status === 'partial') chips.push(`<span class="chip warn" title="${esc(run.ai_note || '')}">${icon('alert')}<b>AI partly unavailable</b></span>`);
      else if (run.ai_status === 'ok') chips.push(`<span class="chip" title="Model: ${esc(a.model)}">${icon('shield')}<span class="k">Checked by</span><b>Gemini + rule checker</b></span>`);
    } else {
      chips.push(`<span class="chip">${icon('info')}<span>No runs yet</span></span>`);
      if (!a.ai_configured) chips.push(`<span class="chip bad">${icon('alert')}<b>AI unavailable – rules only</b></span>`);
    }
    $('#meta-line').innerHTML = chips.join('');

    const pill = $('#run-pill');
    pill.hidden = !a.running;
    pill.innerHTML = a.running ? `<span class="pulse"></span>Run in progress${a.running_progress ? ` · ${esc(a.running_progress)}` : ''}` : '';

    const open = S.excs.filter(e => e.status === 'open').length;
    const nav = $('#nav-exc');
    nav.hidden = !open;
    nav.textContent = open;
    nav.setAttribute('aria-label', `${open} open exceptions`);
    $('#run-now').disabled = !!a.running;
    $('#signout-btn').hidden = !a.login;
    $('#side-mode').textContent = a.cloud ? 'Online workspace' : 'This computer';
    renderNextRun();
    renderRunPicker();
  }

  function renderNextRun() {
    const a = S.app;
    const el = $('#next-run');
    if (!a.schedule || a.schedule.enabled === false || !a.next_scheduled) { el.innerHTML = '<div class="t">Automatic runs</div><div class="when">Off</div><div class="sub">Use Run now to plan</div>'; return; }
    const next = new Date(a.next_scheduled);
    const ms = Math.max(0, next - new Date());
    const d = Math.floor(ms / 86400000); const h = Math.floor((ms % 86400000) / 3600000); const m = Math.floor((ms % 3600000) / 60000);
    const days = (a.schedule.days || []).map(x => x[0].toUpperCase() + x.slice(1, 3)).join(' & ');
    el.innerHTML = `<div class="t">Next automatic run</div><div class="when">${esc(next.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }))}, ${esc(next.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }))}</div>
      <div class="count-down"><span>${d}d</span><span>${h}h</span><span>${m}m</span></div><div class="sub">${esc(days)} at ${esc(a.schedule.time)}${a.cloud ? ' IST' : ''}</div>`;
  }

  function renderRunPicker() {
    const sel = $('#run-picker');
    if (S.runs.length < 2 || !['review', 'exceptions', 'pos'].includes(S.page)) { sel.hidden = true; return; }
    sel.hidden = false;
    sel.innerHTML = S.runs.map(r => `<option value="${r.id}" ${r.id === S.runId ? 'selected' : ''}>Run ${r.id} · ${fmt.dateShort(r.run_date)}${r.status === 'po_created' ? ' · POs created' : ''}</option>`).join('');
  }

  function renderWarnings() {
    const w = S.app.warnings || [];
    $('#warnings').innerHTML = w.map(x => `<div class="callout warn" role="alert"><span class="ci">${icon('alert')}</span><div class="grow"><b>Kill-criteria warning.</b> ${esc(x.message)} <span class="muted">(${esc(x.metric.replace(/_/g, ' '))} above ${x.above} for ${x.runs_in_a_row} reviewed runs in a row)</span></div><a class="link-btn" href="#/metrics">See performance ${icon('arrow')}</a></div>`).join('');
  }

  const moveNavInk = (animate) => Motion.slide($('#nav-ink'), $('#nav a.active'), 'y', animate);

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
  function sparkline(history, w = 76, h = 28) {
    const v = (history || []).map(p => p.units);
    if (v.length < 2) return '<span class="muted">–</span>';
    const min = Math.min(...v); const max = Math.max(...v);
    const span = max - min || 1;
    const pts = v.map((y, i) => [(i / (v.length - 1)) * (w - 6) + 3, h - 4 - ((y - min) / span) * (h - 8)]);
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const area = `${d} L ${pts[pts.length - 1][0].toFixed(1)} ${h} L ${pts[0][0].toFixed(1)} ${h} Z`;
    const last = pts[pts.length - 1];
    const up = v[v.length - 1] >= v[0];
    const col = up ? '#1b4b3b' : '#9a6a2a';
    return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="12-week sales from ${v[0]} to ${v[v.length - 1]}"><path d="${area}" fill="${col}" fill-opacity=".08"/><path d="${d}" fill="none" stroke="${col}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${last[0]}" cy="${last[1]}" r="2.6" fill="${col}" stroke="#fff" stroke-width="1.2"/></svg>`;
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
    // Inside the range but within 15% of either limit: worth a look.
    const near = !cls && (c < lim.min * 1.15 || c > lim.max * 0.85);
    const scale = lim.max * 1.8;
    const pos = Math.min(c, scale) / scale * 100;
    const days = c >= 999 ? '' : `≈ ${fmt.int(c * 7)} days`;
    const label = cls === 'low' ? 'below the minimum' : cls === 'high' ? 'above the maximum' : near ? 'close to a limit' : 'within range';
    return `<span class="gauge" title="${fmt.dec1(c)} weeks (${days || 'no sales'}) of cover, ${label} (${lim.min}–${lim.max} weeks${lim.per ? ', perishable' : ''})"><span class="v ${cls}${near ? ' near' : ''}">${fmt.dec1(c)} wk</span><span class="days">${days}</span>
      <span class="g"><span class="zone" style="left:${lim.min / scale * 100}%;width:${(lim.max - lim.min) / scale * 100}%"></span><span class="mark ${cls}${near ? ' near' : ''}" style="left:${pos}%"></span></span></span>`;
  }

  function emptyState(iconName, title, text, buttonHtml = '') {
    return `<div class="empty"><div class="em">${icon(iconName)}</div><h3>${esc(title)}</h3><p>${text}</p>${buttonHtml}</div>`;
  }
  const noRunHtml = () => `<div class="block card">${emptyState('sprout', 'Nothing to review yet', 'Click <b>Run now</b> to load the latest SAP export, clean it, and prepare recommendations. Runs also happen automatically on the scheduled days.', '<button class="btn btn-primary" type="button" data-action="run-now">' + icon('play') + 'Run now</button>')}</div>`;

  function skeletonTable(cols = 8, rows = 8) {
    return `<table class="grid"><tbody>${Array.from({ length: rows }, () => `<tr class="skel-row">${Array.from({ length: cols }, (_, i) => `<td><div class="skeleton" style="width:${[70, 50, 40, 40, 50, 40, 60, 50][i % 8]}%"></div></td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }
  function skeletonPage() {
    return `<div class="block card" style="height:220px;border-radius:20px"></div><div class="block kpis">${'<div class="card kpi"><div class="skeleton" style="width:50%;height:10px"></div><div class="skeleton" style="width:35%;height:34px;margin-top:16px"></div></div>'.repeat(4)}</div><div class="block card">${skeletonTable()}</div>`;
  }

  function kpi({ label, value, of, unit = '', note = '', bar = null, iconName = 'review', tone = '', blank = false, id = '' }) {
    return `<div class="card kpi" ${id ? `id="${id}"` : ''}>
      <div class="top"><span class="label">${label}</span><span class="badge-ico ${tone}">${icon(iconName)}</span></div>
      <div class="value">${blank ? '–' : `<span data-count="${value}">0</span>`}${!blank && unit ? `<span class="unit">${unit}</span>` : ''}${of !== undefined ? `<span class="unit">of ${fmt.int(of)}</span>` : ''}</div>
      ${bar !== null ? `<div class="track"><span style="width:${Math.round(bar * 100)}%"></span></div>` : ''}
      ${note ? `<div class="note">${note}</div>` : ''}
    </div>`;
  }
  function animateNumbers(root) {
    $$('[data-count]', root).forEach(el => Motion.countUp(el, Number(el.dataset.count)));
    Motion.grow($$('.track > span, .stack span, .bar-row .t span, .hbar .t span', root));
    $$('.ring .bar', root).forEach(c => Motion.ring(c));
  }

  // ---------------------------------------------------------------------------
  // Review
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

  // The run brief: what a planner would write at the top of the report.
  function briefHtml() {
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
    const C = 2 * Math.PI * 64;

    const parts = [];
    if (urgent.length) parts.push(`<span class="hl">${plural(urgent.length, 'SKU')} ${urgent.length === 1 ? 'needs' : 'need'} an immediate reorder</span>`);
    if (reorder.length) parts.push(`${plural(reorder.length, 'SKU')} ${reorder.length === 1 ? 'is' : 'are'} due a regular reorder`);
    let text = `Of ${plural(total, 'SKU')} measured against the rules, `;
    text += parts.length ? `${parts.join(' and ')}. ` : 'none need reordering. ';
    if (pauses) text += `<span class="warm">${plural(pauses, 'SKU')} should pause</span> while stock is high`;
    const openExc = S.excs.filter(e => e.status === 'open').length;
    if (openExc) text += `${pauses ? ', and ' : ''}<span class="soft">${plural(openExc, 'exception')}</span> ${openExc === 1 ? 'needs' : 'need'} your judgment`;
    else if (exc) text += `${pauses ? ', and ' : ''}<span class="soft">${plural(exc, 'exception')}</span> ${exc === 1 ? 'has' : 'have'} been decided`;
    text += (pauses || exc) ? '.' : '';

    return `<section class="block brief" id="brief">
      <div class="brief-main">
        <div class="eyebrow">Run brief</div>
        <p class="brief-text">${text}</p>
        <div class="brief-stats">
          <div class="s"><div class="v" data-count="${units}">0</div><div class="l">Units to order</div></div>
          <div class="s"><div class="v" data-count="${urgent.length + reorder.length}">0</div><div class="l">Reorders</div></div>
          <div class="s"><div class="v" data-count="${pauses}">0</div><div class="l">Pauses</div></div>
          <div class="s"><div class="v" data-count="${none}">0</div><div class="l">No action</div></div>
        </div>
      </div>
      <div class="brief-side">
        <div class="ring" role="img" aria-label="${Math.round(p * 100)}% reviewed">
          <svg viewBox="0 0 160 160"><circle class="track" cx="80" cy="80" r="64" fill="none" stroke-width="10"/><circle class="bar" cx="80" cy="80" r="64" fill="none" stroke-width="10" ${p === 0 ? 'stroke-opacity="0"' : ''} stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C * (1 - p)).toFixed(1)}" data-full="${C.toFixed(1)}" data-offset="${(C * (1 - p)).toFixed(1)}"/></svg>
          <div class="lbl"><div><b>${Math.round(p * 100)}%</b><span>reviewed</span></div></div>
        </div>
        <p class="caption"><b>${done} of ${total}</b> decided${exc ? ` · ${plural(S.excs.filter(e => e.status === 'open').length, 'exception')} open` : ''}</p>
      </div>
    </section>`;
  }

  function kpisHtml() {
    const recs = reviewRecs();
    const decided = recs.filter(r => r.status !== 'pending');
    const approved = recs.filter(r => r.status === 'approved').length;
    const overrides = recs.filter(r => ['edited', 'rejected', 'alternative'].includes(r.status)).length;
    const openExc = S.excs.filter(e => e.status === 'open').length;
    return `<section class="block kpis" id="kpis">
      ${kpi({ label: 'SKUs reviewed', value: decided.length, of: recs.length, bar: recs.length ? decided.length / recs.length : 0, iconName: 'review', note: S.excs.length ? `Plus ${plural(S.excs.length, 'exception')}, decided separately` : 'Every SKU is in this table' })}
      ${kpi({ label: 'Approved unchanged', value: approved, iconName: 'check', tone: 'green', note: decided.length ? `${Math.round((approved / decided.length) * 100)}% of decisions` : 'No decisions yet' })}
      ${kpi({ label: 'Overrides', value: overrides, iconName: 'sliders', tone: 'blue', note: 'Quantity changed, rejected or alternative' })}
      ${kpi({ label: 'Open exceptions', value: openExc, iconName: 'flag', tone: 'violet', note: openExc ? '<a href="#/exceptions">Decide before purchase orders</a>' : 'None waiting' })}
    </section>`;
  }

  function compositionHtml() {
    const all = S.recs;
    const total = all.length;
    const mix = mixOf(all);
    const MIX_LABEL = { stockout: 'Stockout risk', overstock: 'Overstock', demand: 'High demand only', exception: 'Exceptions', none: 'No flags' };
    const orders = reviewRecs().filter(r => ['REORDER', 'REORDER_IMMEDIATE'].includes(r.action) && r.quantity > 0);
    const units = orders.reduce((a, r) => a + r.quantity, 0);
    const byDist = new Map();
    for (const r of orders) { const d = r.sku?.Distributor_ID || '–'; byDist.set(d, (byDist.get(d) || 0) + r.quantity); }
    const dists = [...byDist].sort((a, b) => b[1] - a[1]);
    const maxD = dists.length ? dists[0][1] : 1;
    return `<div class="row-2" style="margin-top:18px">
      <section class="card"><div class="card-head"><div><h3>What the run found</h3><p>Every SKU, by its most urgent signal</p></div></div>
        <div class="card-body">
          <div class="stack" role="img" aria-label="${Object.entries(mix).map(([k, n]) => `${MIX_LABEL[k]} ${n}`).join(', ')}">${Object.entries(mix).filter(([, n]) => n).map(([k, n]) => `<span style="flex:${n};background:${MIX[k]}" title="${MIX_LABEL[k]}: ${n}"></span>`).join('')}</div>
          <div class="legend">${Object.entries(mix).map(([k, n]) => `<div class="li"><span class="sw" style="background:${MIX[k]}"></span>${MIX_LABEL[k]}<b>${n}</b><em>${total ? Math.round((n / total) * 100) : 0}%</em></div>`).join('')}</div>
        </div></section>
      <section class="card"><div class="card-head"><div><h3>Units to order</h3><p>Recommended quantity by distributor</p></div><div class="big-num" data-count="${units}">0</div></div>
        <div class="card-body">${dists.length ? `<div class="bars">${dists.map(([d, u]) => `<div class="bar-row"><span class="n">${esc(d)}</span><span class="t"><span style="width:${(u / maxD) * 100}%"></span></span><span class="v">${fmt.int(u)}</span></div>`).join('')}</div>` : '<p class="muted">Nothing to reorder in this run.</p>'}</div></section>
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
    return `<section class="block card strip">
      <div class="lead"><span class="dot-ico ${c.sent_to_raghav ? 'exc' : ''}">${icon(c.problems_found ? 'broom' : 'check')}</span><div><b>Data cleaning</b><span>${fmt.int(rowsRead)} rows read${c.problems_found ? ` · fixes proposed by ${c.fixed_by === 'gemini' ? 'Gemini' : 'default rules'}` : ' · every check passed'}</span></div></div>
      <div class="tags">${types.map(([t, n]) => `<span class="tag"><b>${n}</b>${esc(TYPE_TEXT[t] || t)}</span>`).join('')}${c.sent_to_raghav ? `<span class="tag exc"><b>${c.sent_to_raghav}</b>sent to you</span>` : ''}</div>
      ${c.problems_found ? `<button class="link-btn" type="button" data-action="cleaning-log">View every change ${icon('arrow')}</button>` : ''}
    </section>`;
  }

  // Old stock file / sales that stopped arriving: one decision for the whole run.
  function dataChecksHtml() {
    const checks = S.run?.data_checks;
    if (!checks || !checks.length) return '';
    const list = `<ul class="reasons" style="margin-top:8px">${checks.map(c => `<li>${icon('clock')}<span>${esc(c.text)}</span></li>`).join('')}</ul>`;
    if (S.run.data_ack) {
      return `<div class="block callout ok"><span class="ci">${icon('check')}</span><div class="grow"><b>Data warnings accepted for this run.</b> “${esc(S.run.data_ack.note)}”${list}</div></div>`;
    }
    return `<div class="block callout warn" id="data-checks"><span class="ci">${icon('alert')}</span><div class="grow"><b>The data for this run is out of date.</b> Upload fresh files on <a href="#/runs">Runs &amp; data</a> and run again, or accept it for this run. Purchase orders stay locked until you choose.${list}</div>
      ${runLocked() ? '' : `<button class="btn btn-sm" type="button" data-action="accept-data">Accept for this run</button>`}</div>`;
  }

  // Each SKU's answer now against the previous run's.
  function changesSincePrevious() {
    if (!S.prevRecs) return null;
    const now = r => (r.is_exception ? 'EXCEPTION' : r.action);
    const out = [];
    for (const r of S.recs) {
      const p = S.prevRecs.get(r.sku_id);
      if (!p) { out.push({ r, text: 'New in this run' }); continue; }
      const parts = [];
      if (now(p) !== now(r)) parts.push(`${ACTION_TEXT[now(p)] || now(p)} → ${ACTION_TEXT[now(r)] || now(r)}`);
      else if ((p.quantity || 0) !== (r.quantity || 0) && now(r) !== 'EXCEPTION') parts.push(`quantity ${fmt.int(p.quantity || 0)} → ${fmt.int(r.quantity || 0)}`);
      const added = r.flags.filter(f => !p.flags.includes(f)).map(f => FLAG_TEXT[f] || f);
      const removed = p.flags.filter(f => !r.flags.includes(f)).map(f => FLAG_TEXT[f] || f);
      if (added.length) parts.push(`now ${added.join(', ').toLowerCase()}`);
      if (removed.length) parts.push(`no longer ${removed.join(', ').toLowerCase()}`);
      if (parts.length) out.push({ r, text: parts.join(' · ') });
    }
    const nowIds = new Set(S.recs.map(r => r.sku_id));
    for (const p of S.prevRecs.values()) if (!nowIds.has(p.sku_id)) out.push({ r: p, text: 'Not in this run' });
    return out;
  }

  function changesHtml() {
    const prev = S.run?.previous_run;
    const changes = changesSincePrevious();
    if (!prev || !changes) return '';
    if (!changes.length) return `<div class="block callout info"><span class="ci">${icon('check')}</span><div class="grow">No changes since run ${prev.id} (${fmt.dateShort(prev.run_date)}): every SKU has the same answer.</div></div>`;
    const shown = changes.slice(0, 8);
    return `<section class="block card"><div class="card-head"><div><h3>What changed since run ${prev.id}</h3><p>${fmt.dateLong(prev.run_date)} · ${plural(changes.length, 'SKU')} with a different answer</p></div></div>
      <div class="card-body"><ul class="changes">${shown.map(c => `<li><span class="tile ${tileClass(c.r.sku?.Category)}">${initials(c.r.sku?.Category)}</span><span class="grow"><b>${esc(c.r.sku?.SKU_Name || c.r.sku_id)}</b> <span class="muted mono small">${esc(c.r.sku_id)}</span></span><span class="what">${esc(c.text)}</span></li>`).join('')}</ul>
      ${changes.length > shown.length ? `<p class="muted small" style="margin-top:10px">and ${changes.length - shown.length} more, marked "changed" in the table below.</p>` : ''}</div></section>`;
  }

  async function renderReview(page) {
    if (!S.run) { page.innerHTML = noRunHtml(); return; }
    ensureReviewSession();
    const locked = runLocked();
    const recs = reviewRecs();
    const counts = { all: recs.length, STOCKOUT_RISK: 0, OVERSTOCK_RISK: 0, HIGH_DEMAND: 0, none: 0, pending: 0 };
    for (const r of recs) { r.flags.forEach(f => counts[f]++); if (!r.flags.length) counts.none++; if (r.status === 'pending') counts.pending++; }
    const filters = [['all', 'All', null], ['STOCKOUT_RISK', 'Stockout', MIX.stockout], ['OVERSTOCK_RISK', 'Overstock', MIX.overstock], ['HIGH_DEMAND', 'High demand', MIX.demand], ['none', 'No flags', null], ['pending', 'Pending', null]];
    const openExc = S.excs.filter(e => e.status === 'open').length;
    page.innerHTML = `
      ${locked ? `<div class="block callout info"><span class="ci">${icon('lock')}</span><div class="grow">Purchase orders have been created for this run, so its decisions are locked.</div><a class="link-btn" href="#/pos">View purchase orders ${icon('arrow')}</a></div>` : ''}
      ${S.run.ai_status === 'rules_only' ? `<div class="block callout bad"><span class="ci">${icon('alert')}</span><div class="grow"><b>AI unavailable – rules only.</b> ${esc(S.run.ai_note || '')} Recommendations come from the rule checker, which applies rules.yaml exactly.</div></div>` : ''}
      ${dataChecksHtml()}
      ${briefHtml()}
      ${kpisHtml()}
      ${changesHtml()}
      ${compositionHtml()}
      ${cleaningHtml()}
      ${openExc && !locked ? `<div class="block callout exc"><span class="ci">${icon('flag')}</span><div class="grow"><b>${plural(openExc, 'item')} ${openExc === 1 ? 'needs' : 'need'} your decision.</b> Exceptions are kept out of this table and are never recommended automatically.</div><a class="btn btn-sm" href="#/exceptions">Go to exceptions ${icon('arrow')}</a></div>` : ''}
      <div class="sec-head"><h2>Recommendations</h2><p>Click a row for the full picture · <kbd>J</kbd> <kbd>K</kbd> to move, <kbd>A</kbd> to approve</p></div>
      <section class="block card" id="rec-card" style="margin-top:0">
        <div class="toolbar">
          <div class="seg" role="group" aria-label="Filter recommendations" id="seg">
            <span class="seg-thumb" id="seg-thumb" aria-hidden="true"></span>
            ${filters.map(([k, label, sw]) => `<button type="button" data-filter="${k}" aria-pressed="${S.filter === k}">${sw ? `<span class="marker" style="background:${sw}"></span>` : ''}${label}<span class="count">${counts[k]}</span></button>`).join('')}
          </div>
          <div class="toolbar-right">
            <label class="search">${icon('search')}<input class="input" id="rec-search" type="search" placeholder="Search SKU or product" value="${esc(S.search)}" aria-label="Search SKU or product"></label>
            ${locked ? '' : `<button class="btn btn-approve" type="button" data-action="approve-all" ${counts.pending ? '' : 'disabled'}>${icon('check')}Approve all pending (${counts.pending})</button>`}
          </div>
        </div>
        <div class="table-wrap" id="rec-table"></div>
        <div class="card-foot">Keyboard: <kbd>J</kbd> <kbd>K</kbd> move · <kbd>Enter</kbd> open · <kbd>A</kbd> approve · <kbd>E</kbd> change quantity · <kbd>R</kbd> reject · <kbd>Ctrl K</kbd> search · <kbd>?</kbd> all shortcuts</div>
      </section>`;
    animateNumbers(page);
    requestAnimationFrame(() => Motion.slide($('#seg-thumb'), $('#seg button[aria-pressed="true"]'), 'x', false));
    renderRecTable(true);
  }

  const COLS = [
    ['sku_id', 'Product'], [null, 'Trend', 'hide-sm'], ['avg_12w', 'Avg 12w', 'num hide-sm'], ['avg_4w', 'Avg 4w', 'num hide-md'], ['stock_on_hand', 'Stock', 'num hide-xs'],
    ['weeks_of_cover', 'Cover', 'num'], [null, 'Flags'], ['action', 'Recommendation'], ['quantity', 'Qty', 'num'], ['status', 'Decision'],
  ];

  function recRowHtml(r, i) {
    const sinceLast = S.changedSkus?.get(r.sku_id);
    const changed = ['edited', 'alternative', 'rejected'].includes(r.status);
    const qty = changed ? r.decided_qty : r.quantity;
    const act = changed ? r.decided_action : r.action;
    return `<tr class="clickable${i === S.sel ? ' selected' : ''}" data-id="${r.id}" data-i="${i}" tabindex="-1" aria-selected="${i === S.sel}">
      <td><div class="prod"><span class="tile ${tileClass(r.sku?.Category)}" title="${esc(r.sku?.Category)}">${initials(r.sku?.Category)}</span><div style="min-width:0"><div class="name" title="${esc(r.sku?.SKU_Name)}">${esc(r.sku?.SKU_Name)}</div><div class="code">${esc(r.sku_id)}${sinceLast ? `<span class="chg" title="Since the last run: ${esc(sinceLast)}">changed</span>` : ''}</div></div></div></td>
      <td class="hide-sm">${sparkline(r.history)}</td>
      <td class="num hide-sm">${fmt.dec1(r.avg_12w)}</td>
      <td class="num hide-md">${fmt.dec1(r.avg_4w)}</td>
      <td class="num hide-xs">${fmt.int(r.stock_on_hand)}</td>
      <td class="num">${coverHtml(r)}</td>
      <td>${flagsHtml(r.flags)}</td>
      <td>${recHtml(act)}${changed && (act !== r.action || qty !== r.quantity) ? `<span class="was">was ${esc(ACTION_TEXT[r.action])}${r.quantity ? ' · ' + fmt.int(r.quantity) : ''}</span>` : ''}</td>
      <td class="num">${qty > 0 ? fmt.int(qty) : '<span class="muted">–</span>'}</td>
      <td>${!runLocked() && r.status === 'pending' ? `<button class="btn btn-sm btn-approve" type="button" data-approve="${r.id}" aria-label="Approve ${esc(r.sku_id)}">${icon('check')}Approve</button>` : statusHtml(r.status)}</td>
    </tr>`;
  }

  function renderRecTable(animate) {
    S.changedSkus = new Map((changesSincePrevious() || []).map(c => [c.r.sku_id, c.text]));
    const host = $('#rec-table');
    if (!host) return;
    const rows = visibleRecs();
    if (S.sel >= rows.length) S.sel = rows.length - 1;
    if (!rows.length) {
      host.innerHTML = emptyState('search', reviewRecs().length ? 'No SKUs match this filter' : 'No SKUs to review', reviewRecs().length ? 'Try another filter or clear the search box.' : 'Every SKU in this run is an exception. Decide them on the Exceptions page.');
      return;
    }
    const th = COLS.map(([key, label, cls]) => {
      if (!key) return `<th class="${cls || ''}" scope="col">${label}</th>`;
      const sorted = S.sort.key === key;
      return `<th class="${cls || ''}" scope="col" ${sorted ? `aria-sort="${S.sort.dir > 0 ? 'ascending' : 'descending'}"` : ''}><button type="button" data-sort="${key}">${label}<span class="sort">${sorted ? (S.sort.dir > 0 ? '▲' : '▼') : '▲'}</span></button></th>`;
    }).join('');
    host.innerHTML = `<table class="grid" aria-label="Recommendations"><thead><tr>${th}</tr></thead><tbody>${rows.map(recRowHtml).join('')}</tbody></table>`;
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
    for (const [id, html] of [['kpis', kpisHtml()], ['brief', briefHtml()]]) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.outerHTML = html;
      $$(`#${id} [data-count]`).forEach(n => { n.textContent = fmt.int(Number(n.dataset.count)); });
      $$(`#${id} .ring .bar`).forEach(c => { c.style.strokeDashoffset = c.dataset.offset; });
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
  function answerCol(who, iconName, flags, action, qty, reason) {
    if (!action) return `<div class="col"><div class="who">${icon(iconName)}${who}</div><p class="why">No answer for this SKU${who.startsWith('Gemini') ? ' (Gemini was not used or was unavailable).' : '.'}</p></div>`;
    return `<div class="col"><div class="who">${icon(iconName)}${who}</div><div class="ans">${recHtml(action)}${qty ? `<span class="qty">${fmt.int(qty)}</span>` : ''}</div>${(flags || []).length ? `<div class="flags">${flags.map(flagChip).join('')}</div>` : ''}<p class="why">${esc(reason || '')}</p></div>`;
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

  // Last 12 weeks of sales, then the 4-week forecast, on one chart.
  function drawForecastChart(r) {
    if (S.panelChart) { S.panelChart.destroy(); S.panelChart = null; }
    const el = $('#fc-canvas');
    if (!el || !window.Chart) return;
    const hist = r.history || [];
    const fc = r.forecast || [];
    const labels = [...hist.map(h => h.week.replace(/^\d{4}-/, '')), ...nextWeeks(r.latest_week).map(w => w.replace(/^\d{4}-/, ''))];
    chartDefaults();
    S.panelChart = new Chart(el, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: 'Sales', data: [...hist.map(h => h.units), ...fc.map(() => null)], backgroundColor: '#1b4b3b', borderRadius: 3, maxBarThickness: 18 },
          { label: 'Forecast', data: [...hist.map(() => null), ...fc], backgroundColor: '#c7ee6b', borderColor: '#8fd158', borderWidth: 1, borderRadius: 3, maxBarThickness: 18 },
        ],
      },
      options: {
        plugins: { legend: { display: false } },
        scales: { x: { stacked: true, grid: { display: false }, border: { color: '#e6e1d5' }, ticks: { font: tickFont, autoSkip: true, maxTicksLimit: 8 } }, y: { stacked: true, beginAtZero: true, border: { display: false }, grid: { color: '#efebe2' }, ticks: { font: tickFont, maxTicksLimit: 4 } } },
      },
    });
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
      ? `<div class="decided ${r.status === 'rejected' ? 'reject' : ['edited', 'alternative'].includes(r.status) ? 'change' : ''}">${icon(r.status === 'rejected' ? 'x' : 'check')}<div><b>${st[1]}</b> — ${esc(ACTION_TEXT[r.decided_action] || r.decided_action)}${r.decided_qty ? `, <span class="mono">${fmt.int(r.decided_qty)}</span> units` : ''}${r.last_decision?.override_reason ? `<div style="margin-top:2px">Reason: ${esc(r.last_decision.override_reason)}</div>` : ''}${r.last_decision ? `<div class="small" style="opacity:.75">${fmt.dateTime(r.last_decision.decided_at)}${locked ? '' : ' · you can still change this below'}</div>` : ''}</div></div>`
      : '';
    panel.innerHTML = `
      <div class="drawer-head">
        <div class="top"><span class="tile ${tileClass(r.sku?.Category)}">${initials(r.sku?.Category)}</span>
          <div class="grow"><div class="eyebrow">${esc(r.sku_id)} · ${esc(r.sku?.Category)}</div><h2>${esc(r.sku?.SKU_Name)}</h2><div class="sub">${esc(r.sku?.Perishability)} perishability · Distributor ${esc(r.sku?.Distributor_ID)}</div></div>
          <button class="icon-btn" type="button" data-action="close-panel" aria-label="Close details (Esc)">${icon('x')}</button></div>
        <div class="verdict">${recHtml(r.action)}${r.quantity ? `<span class="mono" style="font-weight:500">${fmt.int(r.quantity)} units</span>` : ''}${statusHtml(r.status)}${(r.flags || []).map(flagChip).join('')}</div>
        ${decided}
      </div>
      <div class="drawer-body">
        <div class="d-sec"><div class="eyebrow">Sales and forecast <span>${r.llm_forecast ? 'forecast by Gemini' : '4-week average' + (S.run.festival ? ', festival uplift applied' : '')}</span></div>
          <div class="fc-box"><canvas id="fc-canvas" role="img" aria-label="Last 12 weeks of sales and the next 4 weeks forecast"></canvas></div>
          <div class="fc-legend"><span><i style="background:#1b4b3b"></i>Sales, last 12 weeks</span><span><i style="background:#c7ee6b"></i>Forecast, next 4 weeks</span></div></div>
        <div class="d-sec"><div class="eyebrow">Position</div>${numbersDl(r)}</div>
        <div class="d-sec"><div class="eyebrow">Reasoning ${r.llm_action ? `<span class="agree ${mismatch ? 'no' : 'yes'}">${icon(mismatch ? 'alert' : 'check')}${mismatch ? 'The answers differ' : 'Both answers agree'}</span>` : ''}</div>
          <div class="compare ${mismatch ? 'differ' : ''}">${answerCol('Gemini', 'cpu', r.llm_flags || [], r.llm_action, r.llm_qty, r.llm_reason)}${answerCol('Rule checker', 'shield', r.rule_flags, r.rule_action, r.rule_qty, r.rule_reason)}</div></div>
        <div class="d-sec"><div class="eyebrow">Alternatives</div>
          ${(r.alternatives || []).length ? `<div class="alts">${r.alternatives.map((a, i) => `<div class="alt"><div><div class="t">${recHtml(a.action)}<span class="qty">${fmt.int(a.quantity)}</span></div><p>${esc(a.reason)}</p></div>${locked ? '' : `<button class="btn btn-sm" type="button" data-alt="${i}">Use this</button>`}</div>`).join('')}</div>` : '<p class="muted small">No alternatives for this SKU.</p>'}
        </div>
      </div>
      ${locked ? '' : `<div class="drawer-foot">
        <div class="field"><label for="p-reason">Reason <span class="muted">· required to change the quantity, reject, or use an alternative</span></label><textarea class="textarea" id="p-reason" rows="2" placeholder="e.g. Distributor confirmed a promotion next week"></textarea><div class="field-error" id="p-reason-err" hidden></div></div>
        <div class="decision-row">
          <button class="btn btn-approve" type="button" data-action="panel-approve">${icon('check')}Approve${r.quantity ? ' ' + fmt.int(r.quantity) : ''} <kbd>A</kbd></button>
          <div class="qty-group"><input class="input" id="p-qty" type="number" min="0" step="1" value="${r.status === 'edited' ? r.decided_qty : r.quantity}" aria-label="New quantity"><button class="btn" type="button" data-action="panel-edit">Change quantity <kbd>E</kbd></button></div>
          <button class="btn btn-reject" type="button" data-action="panel-reject">${icon('x')}Reject <kbd>R</kbd></button>
        </div>
      </div>`}`;
    if (window.gsap) { gsap.killTweensOf(panel); gsap.set(panel, { clearProps: 'transform,opacity' }); }
    const wasHidden = panel.hidden;
    panel.hidden = false;
    $('#panel-backdrop').hidden = false;
    if (wasHidden && animate) Motion.panelIn(panel);
    drawForecastChart(r);
    if (focus === 'qty') { const q = $('#p-qty'); q && (q.focus(), q.select()); } else if (focus === 'reason') $('#p-reason')?.focus();
    else if (wasHidden) panel.querySelector('[data-action="close-panel"]').focus({ preventScroll: true });
  }

  function closePanel() {
    const panel = $('#side-panel');
    if (panel.hidden) return;
    S.panelRecId = null;
    // The panel may be reopened before the close animation ends; leave it open then.
    Motion.panelOut(panel, () => { if (S.panelRecId) return; panel.hidden = true; panel.innerHTML = ''; if (S.panelChart) { S.panelChart.destroy(); S.panelChart = null; } });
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
  // Exceptions
  // ---------------------------------------------------------------------------
  function excOptions(e, rec) {
    if (!rec) return [{ choice: 'acknowledge', text: 'Acknowledge – I have checked this and will fix the data at source', qty: null }];
    const opts = [];
    if (rec.rule_action && rec.rule_action !== 'EXCEPTION') opts.push({ choice: 'rules', text: `Rule checker's answer: ${ACTION_TEXT[rec.rule_action]}`, qty: rec.rule_qty });
    if (rec.llm_action && rec.llm_action !== 'EXCEPTION') opts.push({ choice: 'gemini', text: `Gemini's answer: ${ACTION_TEXT[rec.llm_action]}`, qty: rec.llm_qty });
    (rec.alternatives || []).forEach((a, i) => opts.push({ choice: 'alternative', idx: i, text: `${ACTION_TEXT[a.action] || a.action} — ${a.reason}`, qty: a.quantity }));
    if (e.types.includes('UNUSUAL_DISTRIBUTOR')) {
      const others = (S.distributors || []).filter(d => d.active && d.id !== String(rec.sku?.Distributor_ID || '').toUpperCase());
      if (others.length) opts.push({ choice: 'other_distributor', text: 'Order from a different distributor', qty: 'dist', others });
    }
    opts.push({ choice: 'custom', text: 'Order a quantity I choose', qty: 'input' });
    opts.push({ choice: 'no_order', text: 'Do not order this time', qty: 0 });
    return opts;
  }

  function caseHtml(e, no) {
    const rec = e.recommendation_id ? S.recs.find(r => r.id === e.recommendation_id) : null;
    const caseNo = `Case ${String(no).padStart(2, '0')} · ${esc(e.sku_id)}`;
    if (e.status === 'decided') {
      return `<article class="card case" data-exc="${e.id}"><div class="case-decided">
        <div><div class="case-no">${caseNo}</div><div class="what"><b>${esc(rec?.sku?.SKU_Name || e.sku_id)}</b> — ${esc(ACTION_TEXT[e.decision_action] || e.decision_action)}${e.decision_qty ? `, <span class="mono">${fmt.int(e.decision_qty)}</span> units` : ''}${e.decision_party ? ` from <b>${esc((S.distributors || []).find(d => d.id === e.decision_party)?.name || e.decision_party)}</b>` : ''}</div><div class="note">“${esc(e.note)}”</div></div>
        <div style="display:flex;gap:12px;align-items:center">${statusHtml('exception_decided')}${runLocked() ? '' : `<button class="btn btn-sm" type="button" data-reopen="${e.id}">Change</button>`}</div>
      </div></article>`;
    }
    const opts = excOptions(e, rec);
    const facts = rec ? [['Stock', fmt.int(rec.stock_on_hand)], ['Cover', fmt.dec1(rec.weeks_of_cover) + ' wk'], ['Avg 12w', fmt.dec1(rec.avg_12w)], ['Avg 4w', fmt.dec1(rec.avg_4w)], ['History', rec.weeks_of_history + ' wk']] : [];
    const mismatch = e.types.includes('LLM_RULE_MISMATCH');
    return `<article class="card case" data-exc="${e.id}">
      <header class="case-head">
        <div class="left"><span class="tile ${tileClass(rec?.sku?.Category || e.sku_id)}">${initials(rec?.sku?.Category || e.sku_id)}</span><div><div class="case-no">${caseNo}</div><h3>${esc(rec?.sku?.SKU_Name || 'SKU not in the master list')}</h3></div></div>
        ${facts.length ? `<div class="facts">${facts.map(([k, v]) => `<div>${k}<b>${v}</b></div>`).join('')}</div>` : ''}
      </header>
      <div class="case-body">
        <div>
          <div class="eyebrow">Why you are needed</div>
          <ul class="reasons">${e.details.map(d => `<li>${icon('info')}<span>${esc(d.text)}</span></li>`).join('')}</ul>
          ${rec ? `<div class="eyebrow" style="margin:20px 0 10px">The two answers</div><div class="compare ${mismatch ? 'differ' : ''}">${answerCol('Gemini', 'cpu', rec.llm_flags || [], rec.llm_action, rec.llm_qty, rec.llm_reason)}${answerCol('Rule checker', 'shield', rec.rule_flags, rec.rule_action, rec.rule_qty, rec.rule_reason)}</div>` : ''}
        </div>
        <div>${runLocked() ? '<p class="muted">This run is locked.</p>' : `
          <fieldset class="tiles"><legend class="eyebrow" style="margin-bottom:10px">Your decision</legend>
            ${opts.map((o, i) => `<label class="opt"><input type="radio" name="exc-${e.id}" value="${i}" data-choice="${o.choice}" ${o.idx !== undefined ? `data-idx="${o.idx}"` : ''}><span class="t">${esc(o.text)}</span>${o.qty === 'dist' ? `<span class="dist-pick"><select class="select" data-dist aria-label="Distributor for ${esc(e.sku_id)}"><option value="">Choose…</option>${o.others.map(d => `<option value="${esc(d.id)}">${esc(d.name)}${d.region ? ' · ' + esc(d.region) : ''}</option>`).join('')}</select><input class="input" type="number" min="1" step="1" placeholder="Qty" value="${rec?.sku?.Standard_Reorder_Qty || ''}" data-dist-qty aria-label="Quantity for ${esc(e.sku_id)}"></span>` : o.qty === 'input' ? `<input class="input" type="number" min="0" step="1" placeholder="Qty" data-custom-qty aria-label="Custom quantity for ${esc(e.sku_id)}">` : o.qty !== null ? `<span class="q">${fmt.int(o.qty)}</span>` : ''}</label>`).join('')}
          </fieldset>
          <div class="field" style="margin-top:16px"><label for="note-${e.id}">Note <span class="muted">· required</span></label><textarea class="textarea" id="note-${e.id}" rows="2" placeholder="What you decided and why"></textarea><div class="field-error" hidden></div></div>
          <div style="margin-top:14px"><button class="btn btn-primary" type="button" data-decide-exc="${e.id}">${icon('check')}Record decision</button></div>`}
        </div>
      </div>
    </article>`;
  }

  function casesOverviewHtml() {
    const total = S.excs.length;
    const decided = S.excs.filter(e => e.status === 'decided').length;
    const byType = {};
    for (const e of S.excs) for (const t of e.types) byType[t] = (byType[t] || 0) + 1;
    return `<section class="block card ex-overview" id="cases-overview">
      <div><div class="eyebrow">Decided</div><div class="kpi" style="padding:0"><div class="value">${decided}<span class="unit">of ${total}</span></div></div><div class="track"><span style="width:${total ? (decided / total) * 100 : 0}%;background:${decided === total ? 'var(--green)' : 'var(--violet)'}"></span></div></div>
      <div><div class="eyebrow">By type</div><div class="type-list">${EXC_ORDER.filter(t => byType[t]).map(t => `<span class="flag flag-EXCEPTION"><span class="marker"></span>${esc(EXC_INFO[t].title)} · ${byType[t]}</span>`).join('')}</div>
        <p class="muted small" style="margin-top:14px">${decided === total ? 'All exceptions are decided.' : 'Purchase orders unlock once every exception has a decision and a note.'}</p>
        ${bulkAcceptable().length && !runLocked() ? `<button class="btn btn-sm" type="button" data-action="bulk-accept" style="margin-top:12px">${icon('shield')}Accept the rule checker's answer for ${plural(bulkAcceptable().length, 'exception')}</button>` : ''}</div>
    </section>`;
  }

  // Open exceptions the "accept all" button can decide: the rule checker has an answer, or there is no SKU to answer for.
  function bulkAcceptable() {
    return S.excs.filter(e => {
      if (e.status !== 'open') return false;
      if (!e.recommendation_id) return true;
      const rec = S.recs.find(r => r.id === e.recommendation_id);
      return rec && rec.rule_action && rec.rule_action !== 'EXCEPTION';
    });
  }

  async function renderExceptions(page) {
    if (!S.run) { page.innerHTML = noRunHtml(); return; }
    ensureReviewSession();
    if (!S.distributors) { try { S.distributors = await get('/api/distributors'); } catch { S.distributors = []; } }
    let n = 0;
    const groups = EXC_ORDER.map(t => ({ t, items: S.excs.filter(e => e.primary_type === t) })).filter(g => g.items.length);
    page.innerHTML = S.excs.length === 0
      ? `<div class="block card">${emptyState('check', 'No exceptions in this run', 'Every SKU was handled by the rules. Review the recommendations, then create purchase orders.', '<a class="btn" href="#/review">Go to review</a>')}</div>`
      : `${dataChecksHtml()}<p class="block lede">Items the system will not recommend on its own. Each needs your decision and a short note, kept as a record of your judgment.</p>
         ${casesOverviewHtml()}
         ${groups.map(g => `<section class="block"><div class="group-head"><span class="gi">${icon(EXC_INFO[g.t].icon)}</span><div><h2>${esc(EXC_INFO[g.t].title)}</h2><p>${esc(EXC_INFO[g.t].why)}</p></div></div>${g.items.map(e => caseHtml(e, ++n)).join('')}</section>`).join('')}`;
    Motion.grow($$('.track > span', page));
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
    if (body.choice === 'other_distributor') {
      const d = $('[data-dist]', card); const q = $('[data-dist-qty]', card);
      if (!d.value) { showErr('Choose the distributor to order from.', d); return; }
      if (!(Number(q.value) > 0)) { showErr('Enter the quantity to order.', q); return; }
      body.distributorId = d.value; body.quantity = Number(q.value);
    }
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
      if (rec) Object.assign(rec, { status: 'exception_decided', decided_action: updated.decision_action, decided_qty: updated.decision_qty, decided_party: updated.decision_party });
      pingReview();
      const no = $$('.case').indexOf(card) + 1;
      Motion.collapse($('.case-body', card), () => {
        card.outerHTML = caseHtml(e, no);
        Motion.flash($(`[data-exc="${id}"] .case-decided`), FLASH.approved);
        renderHeader();
        const ov = $('#cases-overview');
        if (ov) ov.outerHTML = casesOverviewHtml();
        if (!S.excs.some(x => x.status === 'open')) toast('All exceptions decided. Purchase orders are now unlocked.', 'ok');
      });
    } catch (ex) { showErr(ex.message); }
  }

  // A small form in the modal: one note, one button.
  function noteModal(title, introHtml, confirmAction, confirmLabel) {
    openModal(title, `<div style="padding:20px 22px">${introHtml}
      <div class="field" style="margin-top:14px"><label for="modal-note">Note <span class="muted">· required, kept on record</span></label><textarea class="textarea" id="modal-note" rows="3"></textarea><div class="field-error" id="modal-err" hidden></div></div>
      <div style="margin-top:14px;display:flex;gap:8px;justify-content:flex-end"><button class="btn" type="button" data-action="modal-cancel">Cancel</button><button class="btn btn-primary" type="button" data-action="${confirmAction}">${confirmLabel}</button></div></div>`, true);
    setTimeout(() => $('#modal-note')?.focus(), 50);
  }
  function modalNote() {
    const v = ($('#modal-note')?.value || '').trim();
    if (v.length < 3) { const e = $('#modal-err'); e.hidden = false; e.innerHTML = icon('alert') + 'Please write a short note.'; $('#modal-note').focus(); return null; }
    return v;
  }

  // ---------------------------------------------------------------------------
  // Purchase orders
  // ---------------------------------------------------------------------------
  async function renderPOs(page) {
    if (!S.run) { page.innerHTML = noRunHtml(); return; }
    const [pos, all] = await Promise.all([get(`/api/runs/${S.run.id}/draft-pos`), get('/api/draft-pos')]);
    const g = S.run.gate;
    const created = S.run.status === 'po_created';
    const byPo = new Map();
    for (const p of pos) { if (!byPo.has(p.po_number)) byPo.set(p.po_number, []); byPo.get(p.po_number).push(p); }
    const blocked = g.open_exceptions > 0 || g.approved_lines === 0 || g.data_check_open;
    const step = (state, n, t, d, last) => `<div class="step ${state}"><span class="n">${state === 'done' ? icon('check') : n}</span><div><div class="t">${t}</div><div class="d">${d}</div></div>${last ? '' : '<span class="line"></span>'}</div>`;
    const hsOn = !!S.app?.hubspot_connected;
    const inHs = [...byPo.values()].filter(ls => ls[0].hubspot_deal_id).length;
    const dealLink = (id, text) => (S.app?.hubspot_deal_url ? `<a href="${esc(S.app.hubspot_deal_url + id)}" target="_blank" rel="noopener">${text}</a>` : text);
    const groupWord = S.app?.po_group_by === 'Distributor_ID' || !S.app?.po_group_by ? 'distributor' : esc(S.app.po_group_by);
    page.innerHTML = `
      <p class="block lede">Only approved lines become draft purchase orders, one per ${groupWord}. ${hsOn ? "<b>Send to HubSpot</b> creates each one as a deal for the distributor's company, with a line item per SKU, for procurement to take forward there" : "Procurement can download them as a CSV file"}. Nothing goes to a distributor from here.</p>
      <section class="block card steps">
        ${step(g.undecided_lines ? '' : 'done', 1, 'Review lines', created ? 'Locked for this run' : g.undecided_lines ? `${plural(g.undecided_lines, 'line')} undecided (not included)` : 'Every line decided')}
        ${step(g.open_exceptions || g.data_check_open ? 'block' : 'done', 2, 'Decide exceptions', g.data_check_open ? 'Data warnings to accept · <a href="#/review">see them</a>' : g.open_exceptions ? `${g.open_exceptions} open · <a href="#/exceptions">decide them</a>` : 'Nothing open')}
        ${step(created ? 'done' : '', 3, 'Create orders', created ? `${plural(byPo.size, 'order')} created` : `${plural(g.approved_lines, 'approved line')}`)}
        ${step(created && inHs === byPo.size ? 'done' : '', 4, 'Send to HubSpot', !hsOn ? 'Not connected · use the CSV' : inHs ? `${inHs} of ${byPo.size} in HubSpot as deals` : 'Creates a deal per order', true)}
        <div class="step-actions">${created
          ? `${hsOn && inHs < byPo.size ? `<button class="btn btn-primary" type="button" data-action="send-hubspot">${icon('arrow')}Send to HubSpot</button>` : ''}<a class="btn ${hsOn && inHs < byPo.size ? '' : 'btn-primary'}" href="/api/runs/${S.run.id}/draft-pos.csv" download title="Columns match Zoho Inventory's purchase order import">${icon('down')}Download CSV for Zoho</a>`
          : `<button class="btn btn-primary" type="button" data-action="create-pos" ${blocked ? 'disabled aria-disabled="true"' : ''} title="${g.data_check_open ? 'Accept the data warnings on the Review page first' : g.open_exceptions ? 'Decide every exception first' : g.approved_lines === 0 ? 'Approve at least one line with a quantity' : ''}">${icon('doc')}Create purchase orders</button>`}</div>
      </section>
      ${[...byPo].map(([po, lines]) => {
        const units = lines.reduce((a, l) => a + l.quantity, 0);
        return `<article class="block card po">
          <header class="po-top">
            <div><div class="po-kind"><span class="eyebrow">Purchase order</span><span class="stamp">Draft</span>${lines[0].hubspot_deal_id ? `<span class="st green" title="Created in HubSpot as a deal"><span class="marker"></span>${dealLink(lines[0].hubspot_deal_id, 'In HubSpot · deal ' + esc(lines[0].hubspot_deal_id))}</span>` : ''}</div><div class="po-party">${esc(lines[0].party_name)}</div><div class="muted small mono">${esc(lines[0].party_id)}</div></div>
            <dl class="po-meta"><dt>PO number</dt><dd>${esc(po)}</dd><dt>Date</dt><dd>${fmt.date(lines[0].po_date)}</dd><dt>Planning run</dt><dd>${S.run.id}</dd><dt>Lines</dt><dd>${lines.length}</dd></dl>
          </header>
          <div class="table-wrap"><table class="grid"><thead><tr><th>SKU</th><th>Item</th><th class="num">Quantity</th><th>Unit</th></tr></thead><tbody>
            ${lines.map(l => `<tr><td class="mono">${esc(l.sku_id)}</td><td>${esc(l.item_name)}</td><td class="num">${fmt.int(l.quantity)}</td><td>${esc(l.unit)}</td></tr>`).join('')}
          </tbody><tfoot><tr><td></td><td>Total</td><td class="num">${fmt.int(units)}</td><td></td></tr></tfoot></table></div>
        </article>`;
      }).join('')}
      ${!created && !pos.length ? `<div class="block card">${emptyState('doc', 'No purchase orders yet', 'When every exception is decided and you have approved the lines you want, click <b>Create purchase orders</b>.')}</div>` : ''}
      <div class="sec-head"><h2>All files</h2><p>Every draft purchase order created, across runs</p></div>
      <section class="block card" style="margin-top:0">${all.length ? `<div class="table-wrap"><table class="grid"><thead><tr><th>Run</th><th>PO number</th><th>Party</th><th>Date</th><th class="num">Lines</th><th class="num">Units</th><th>HubSpot</th><th></th></tr></thead><tbody>
        ${all.map(p => `<tr><td class="mono">${p.run_id}</td><td class="mono">${esc(p.po_number)}</td><td>${esc(p.party_name)} <span class="muted mono small">${esc(p.party_id)}</span></td><td>${fmt.date(p.po_date)}</td><td class="num">${p.lines}</td><td class="num">${fmt.int(p.units)}</td><td class="mono small">${p.hubspot_deal_id ? dealLink(p.hubspot_deal_id, 'Deal ' + esc(p.hubspot_deal_id)) : '<span class="muted">–</span>'}</td><td class="num"><a class="link-btn" href="/api/runs/${p.run_id}/draft-pos.csv" download>${icon('down')}CSV</a></td></tr>`).join('')}
      </tbody></table></div>` : emptyState('doc', 'No files yet', 'Files appear here once purchase orders are created from approved lines.')}</section>`;
  }

  async function sendToHubSpot() {
    if (!confirm('Create these purchase orders in HubSpot, one deal per distributor with the SKUs as line items?')) return;
    const btn = $('[data-action="send-hubspot"]');
    if (btn) { btn.disabled = true; btn.innerHTML = `${icon('clock')}Sending…`; }
    try {
      const r = await post(`/api/runs/${S.run.id}/hubspot`);
      if (r.problems.length) {
        openModal('Nothing was sent to HubSpot', `<div style="padding:20px 22px"><p class="muted" style="margin-bottom:14px">Some records could not be matched in HubSpot. Fix these, then click Send to HubSpot again.</p><ul class="reasons">${r.problems.map(p => `<li>${icon('alert')}<span>${esc(p)}</span></li>`).join('')}</ul></div>`);
      } else if (r.sent.length) {
        toast(`${plural(r.sent.length, 'purchase order')} created in HubSpot as deals.`, 'ok');
      } else toast('These purchase orders are already in HubSpot.');
    } catch (e) { toast(e.message, 'error'); }
    await route(false);
  }

  async function createPOs() {
    const g = S.run.gate;
    const msg = g.undecided_lines
      ? `${g.undecided_lines} line(s) are still undecided and will NOT be included. Create draft POs from the ${g.approved_lines} approved line(s)? Decisions for this run will then be locked.`
      : `Create draft POs from ${g.approved_lines} approved line(s)? Decisions for this run will then be locked.`;
    if (!confirm(msg)) return;
    try {
      const r = await post(`/api/runs/${S.run.id}/draft-pos`);
      toast(`${plural(r.poCount, 'purchase order')} created with ${plural(r.lineCount, 'line')}.`, 'ok');
      await loadRun();
      await route(false);
    } catch (e) { toast(e.message, 'error'); }
  }

  // ---------------------------------------------------------------------------
  // Runs & data
  // ---------------------------------------------------------------------------
  const RUN_STATUS = { running: ['muted', 'Running'], ready: ['violet', 'In review'], failed: ['red', 'Failed'], po_created: ['green', 'Orders created'] };

  function dataFilesHtml(files) {
    const SOURCE = { uploaded: ['green', 'Uploaded'], folder: ['muted', 'Data folder'], sample: ['muted', 'Built-in sample'], missing: ['red', 'Missing'] };
    return `<section class="block card">
      <div class="card-head"><div><h3>SAP export files</h3><p>The next run uses these files</p></div></div>
      <label class="drop" id="dropzone" for="sap-upload">
        <span class="di">${icon('upload')}</span>
        <span class="txt"><b>Drop the export files here</b>, or click to choose. Several at once is fine; they are matched by file name.<div class="small">weekly_sales.csv · sku_master.csv · distributor_master.csv · current_inventory.csv · calendar.csv</div></span>
        <span class="btn">Choose files</span>
        <input id="sap-upload" type="file" accept=".csv,text/csv" multiple hidden>
      </label>
      <div class="table-wrap" style="margin-top:12px"><table class="grid"><thead><tr><th>File</th><th class="hide-sm">Columns</th><th>Source</th><th class="num">Rows</th><th>Uploaded</th><th></th></tr></thead><tbody>
      ${files.map(f => { const missingOptional = f.optional && f.source === 'missing'; const [c, t] = missingOptional ? ['muted', 'Not provided'] : (SOURCE[f.source] || ['muted', f.source]); return `<tr><td><div class="file"><span class="fi">${icon('file')}</span><div><div class="mono">${esc(f.name)}</div>${f.optional ? '<div class="muted small">optional</div>' : ''}</div></div></td><td class="muted small hide-sm">${esc(f.columns.join(', '))}</td>
        <td><span class="st ${c}"><span class="marker"></span>${t}</span></td>
        <td class="num">${f.rows === undefined ? '–' : fmt.int(f.rows)}</td><td>${f.uploaded_at ? fmt.dateTime(f.uploaded_at) : '<span class="muted">–</span>'}</td>
        <td class="num">${f.source === 'uploaded' ? `<button class="link-btn" type="button" data-unupload="${esc(f.name)}">Remove upload</button>` : ''}</td></tr>`; }).join('')}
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
    page.innerHTML = `<div class="block card">${skeletonTable(5, 5)}</div><div class="block card">${skeletonTable(8, 4)}</div>`;
    const [runs, files] = await Promise.all([get('/api/runs'), get('/api/data-files')]);
    page.innerHTML = `${dataFilesHtml(files)}
      <div class="sec-head"><h2>Planning runs</h2><p>Each run keeps its cleaning log, numbers, recommendations and decisions</p></div>
      <section class="block card" style="margin-top:0">${runs.length ? `<div class="table-wrap"><table class="grid"><thead><tr><th>Run</th><th>Started</th><th>Trigger</th><th>Status</th><th>AI</th><th class="num">SKUs</th><th class="num">Decided</th><th class="num">Exceptions</th><th class="hide-sm">Data as of</th><th></th></tr></thead><tbody>
      ${runs.map(r => {
        const [c, t] = RUN_STATUS[r.status] || ['muted', r.status];
        const ai = r.ai_status === 'rules_only' ? '<span class="st red"><span class="marker"></span>Rules only</span>' : r.ai_status === 'partial' ? '<span class="st amber"><span class="marker"></span>Partial</span>' : r.ai_status === 'ok' ? '<span class="st muted"><span class="marker"></span>Gemini + rules</span>' : '–';
        return `<tr${r.id === S.runId ? ' class="selected"' : ''}><td><b>Run ${r.id}</b><div class="muted small">${fmt.date(r.run_date)}</div></td><td class="nowrap">${fmt.dateTime(r.started_at)}</td><td>${r.trigger === 'schedule' ? 'Scheduled' : 'Manual'}</td>
          <td><span class="st ${c}"><span class="marker"></span>${t}</span>${r.status === 'running' && r.progress ? `<div class="small muted">${esc(r.progress)}</div>` : ''}${r.error ? `<div class="small" style="color:var(--red);max-width:300px;margin-top:3px">${esc(r.error)}</div>` : ''}</td><td>${ai}</td>
          <td class="num">${r.counts.skus || 0}</td><td class="num">${(r.counts.decided || 0)}</td><td class="num">${r.counts.exceptions || 0}${r.counts.open_exceptions ? ` <span class="muted">(${r.counts.open_exceptions} open)</span>` : ''}</td><td class="hide-sm">${fmt.date(r.data_as_of)}</td>
          <td class="num nowrap">${r.status === 'ready' || r.status === 'po_created' ? `<button class="btn btn-sm" type="button" data-open-run="${r.id}">Open</button> ` : ''}${r.status !== 'running' ? `<button class="link-btn" type="button" data-log-run="${r.id}" style="margin-left:8px">Cleaning log</button>` : ''}</td></tr>`;
      }).join('')}</tbody></table></div>` : emptyState('layers', 'No runs yet', 'Click <b>Run now</b> to make the first run.')}</section>`;
    Motion.rows($$('tbody tr', page));
  }

  async function showCleaningLog(runId) {
    openModal(`Cleaning log · run ${runId}`, `<div style="padding:16px">${skeletonTable(6, 4)}</div>`);
    try {
      const rows = await get(`/api/runs/${runId}/cleaning`);
      $('#modal-body').innerHTML = rows.length ? `<div class="table-wrap"><table class="grid"><thead><tr><th>File · row</th><th>SKU · week</th><th>Problem</th><th>Original</th><th>New</th><th>Fix</th><th>Reason</th></tr></thead><tbody>
        ${rows.map(l => `<tr><td class="mono small">${esc(l.file)}${l.row_ref ? ` · ${l.row_ref}` : ''}</td><td class="mono small nowrap">${esc(l.sku_id || '–')}${l.week ? ' · ' + esc(l.week) : ''}</td><td class="small"><b style="font-weight:600">${esc(String(l.problem_type).replace(/_/g, ' ').toLowerCase())}</b><div class="muted">${esc(l.details || '')}</div></td>
        <td class="mono small">${esc(l.original_value ?? '')}</td><td class="mono small">${esc(l.new_value ?? '')}</td><td class="small nowrap">${l.fix === 'cannot_fix' ? '<span class="st violet"><span class="marker"></span>Sent to Raghav</span>' : esc(String(l.fix).replace(/_/g, ' '))}</td>
        <td class="small">${esc(l.reason || '')}<div class="muted">${l.source === 'gemini' ? 'Proposed by Gemini' : l.source === 'check' ? 'Check in code' : 'Default fix'}</div></td></tr>`).join('')}
      </tbody></table></div>` : emptyState('check', 'Nothing was changed', 'The data passed every check in this run.');
    } catch (e) { $('#modal-body').innerHTML = `<div style="padding:20px"><div class="callout bad"><span class="ci">${icon('alert')}</span><div class="grow">${esc(e.message)}</div></div></div>`; }
  }

  // ---------------------------------------------------------------------------
  // Performance (metrics)
  // ---------------------------------------------------------------------------
  const C = { ink: '#0f1a15', accent: '#1b4b3b', sprout: '#8fd158', grid: '#efebe2', axis: '#e6e1d5', text: '#6c7670', band: 'rgba(199,238,107,0.16)', bandLine: 'rgba(42,95,76,0.45)' };
  const tickFont = { family: "'Geist Mono', monospace", size: 11 };

  function chartDefaults() {
    if (!window.Chart) return;
    Chart.defaults.font.family = "'Geist', 'Segoe UI', sans-serif";
    Chart.defaults.font.size = 12;
    Chart.defaults.color = C.text;
    Chart.defaults.borderColor = C.grid;
    Chart.defaults.animation = motionOn() ? { duration: 400, easing: 'easeOutQuart' } : false;
    Chart.defaults.plugins.legend.align = 'start';
    Chart.defaults.plugins.legend.labels.boxWidth = 9;
    Chart.defaults.plugins.legend.labels.boxHeight = 9;
    Chart.defaults.plugins.legend.labels.padding = 14;
    Chart.defaults.plugins.legend.labels.useBorderRadius = true;
    Chart.defaults.plugins.legend.labels.borderRadius = 3;
    Chart.defaults.plugins.tooltip.backgroundColor = '#0b2b22';
    Chart.defaults.plugins.tooltip.padding = 10;
    Chart.defaults.plugins.tooltip.cornerRadius = 10;
    Chart.defaults.plugins.tooltip.titleFont = { family: "'Geist Mono', monospace", size: 11 };
    Chart.defaults.interaction = { mode: 'index', intersect: false };
    Chart.defaults.maintainAspectRatio = false;
  }
  function makeChart(id, cfg) {
    const el = document.getElementById(id);
    if (!el || !window.Chart) return;
    // Nothing to plot yet: say so instead of drawing empty axes.
    const hasData = cfg.data.datasets.some(d => (d.type !== 'line' || !String(d.label).startsWith('Limit')) && d.data.some(v => v !== null && v !== undefined && v !== 0));
    if (!hasData && !cfg.keepEmpty) { el.closest('.chart-box').innerHTML = emptyState('chart', 'Nothing to chart yet', 'This fills in as runs are reviewed.'); return; }
    S.charts.push(new Chart(el, cfg));
  }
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
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        for (const yy of [top, bottom]) { ctx.beginPath(); ctx.moveTo(a.left, yy); ctx.lineTo(a.right, yy); ctx.stroke(); }
        ctx.setLineDash([]);
        ctx.fillStyle = C.text;
        ctx.font = "11px 'Geist', sans-serif";
        ctx.textAlign = 'right';
        ctx.fillText('Baseline before this system', a.right - 6, top - 6);
        ctx.restore();
      },
    };
    makeChart(id, {
      type: 'bar',
      keepEmpty: true,
      data: { labels, datasets: [{ label, data: values, backgroundColor: C.accent, borderRadius: 6, maxBarThickness: 44 }] },
      options: {
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `${label}: ${fmt.inr(c.parsed.y)}` } } },
        scales: { y: yAxis({ suggestedMax: band[1] * 1.25, ticks: { callback: v => fmt.inr(v) } }), x: xAxis },
      },
      plugins: [bandPlugin],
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
    const chart = (id, title, sub, aria) => `<section class="card"><div class="card-head"><div><h3>${title}</h3><p>${sub}</p></div></div><div class="card-body"><div class="chart-box"><canvas id="${id}" role="img" aria-label="${aria}"></canvas></div></div></section>`;
    page.innerHTML = `
      ${m.warnings.length ? m.warnings.map(w => `<div class="block callout warn"><span class="ci">${icon('alert')}</span><div class="grow"><b>Warning.</b> ${esc(w.message)}</div></div>`).join('') : `<div class="block callout ok"><span class="ci">${icon('check')}</span><div class="grow">No kill-criteria limits crossed. The limits are set in settings.yaml.</div></div>`}
      ${runs.length ? `
      <section class="block kpis">
        ${kpi({ label: 'Approved unchanged', value: Math.round((last?.approved_unchanged_pct ?? 0) * 100), unit: '%', blank: last?.approved_unchanged_pct == null, iconName: 'check', tone: 'green', note: last ? `Latest reviewed run ${last.run_id} · ${plural(last.decided, 'decision')}` : '' })}
        ${kpi({ label: 'Override rate', value: Math.round((last?.override_rate ?? 0) * 100), unit: '%', blank: last?.override_rate == null, iconName: 'sliders', tone: 'blue', note: 'Changed, rejected or alternative' })}
        ${kpi({ label: 'Gemini vs rules mismatch', value: Math.round((last?.mismatch_rate ?? 0) * 100), unit: '%', blank: last?.mismatch_rate == null, iconName: 'cpu', tone: 'violet', note: last?.mismatch_rate == null ? 'Gemini not used in that run' : 'Of the SKUs Gemini answered' })}
        ${kpi({ label: 'Review time', value: Math.round(last?.review_minutes ?? 0), unit: 'min', blank: last?.review_minutes == null, iconName: 'clock', note: `Data age at decision: ${last?.data_age_days == null ? '–' : fmt.dec1(last.data_age_days) + ' days'}` })}
      </section>
      <div class="block chart-grid">
        ${chart('ch-approve', 'Approvals and overrides', 'Share of decided lines, per run', 'Approval and override rate per run')}
        ${chart('ch-exc', 'Exceptions by type', 'Count per run', 'Exceptions by type per run')}
        ${chart('ch-mismatch', 'Gemini vs rules mismatch', 'Share of SKUs where the answers differed', 'Mismatch rate per run')}
        ${chart('ch-review', 'Review time', 'Minutes spent reviewing, per run', 'Review minutes per run')}
        ${chart('ch-age', 'Data age at decision', `Days from stock date to first decision${ageLimit ? ` · limit ${ageLimit} days` : ''}`, 'Data age at decision per run')}
        <section class="card"><div class="card-head"><div><h3>Most common override reasons</h3><p>Judgment the rules do not yet capture</p></div></div><div class="card-body">
          ${m.top_override_reasons.length ? `<div class="hbars">${m.top_override_reasons.map(r => `<div class="hbar"><span>${esc(r.reason)}</span><span class="v">${r.count}</span><span class="t"><span style="width:${(r.count / maxReason) * 100}%"></span></span></div>`).join('')}</div>` : emptyState('sliders', 'No overrides yet', 'Reasons appear here once quantities are changed or lines rejected.')}
        </div></section>
      </div>` : `<div class="block card">${emptyState('chart', 'No runs to measure yet', 'Performance appears after the first run is reviewed.')}</div>`}
      <div class="sec-head"><h2>Business results</h2><p>Against the quarterly baseline before this system</p></div>
      <div class="block chart-grid" style="margin-top:0">
        <section class="card"><div class="card-head"><div><h3>Stockout lost sales per quarter</h3><p>Baseline ${fmt.inr(base.stockout_lost_sales_per_quarter?.[0])}–${fmt.inr(base.stockout_lost_sales_per_quarter?.[1])}</p></div></div><div class="card-body"><div class="chart-box">${b.quarters.length ? '<canvas id="ch-stockout" role="img" aria-label="Stockout lost sales per quarter versus baseline"></canvas>' : emptyState('chart', 'Nothing uploaded yet', 'Add monthly figures below.')}</div></div></section>
        <section class="card"><div class="card-head"><div><h3>Write-offs per quarter</h3><p>Baseline ${fmt.inr(base.writeoffs_per_quarter?.[0])}–${fmt.inr(base.writeoffs_per_quarter?.[1])}</p></div></div><div class="card-body"><div class="chart-box">${b.quarters.length ? '<canvas id="ch-writeoff" role="img" aria-label="Write-offs per quarter versus baseline"></canvas>' : emptyState('chart', 'Nothing uploaded yet', 'Add monthly figures below.')}</div></div></section>
      </div>
      ${b.quarters.some(q => q.months < 3) ? '<p class="muted small" style="margin-top:10px">Quarters with fewer than three months uploaded are partial and will look lower than they are.</p>' : ''}
      <section class="block card">
        <div class="card-head"><div><h3>Add business results</h3><p>Monthly figures in rupees</p></div><div style="display:flex;gap:14px;align-items:center"><a class="link-btn" href="/api/business-results/template.csv" download>Download template</a><label class="btn btn-sm" for="br-file">${icon('upload')}Upload CSV<input id="br-file" type="file" accept=".csv,text/csv" hidden></label></div></div>
        <div class="card-body"><div class="form-row">
          <div class="field"><label for="br-month">Month</label><input class="input" id="br-month" type="month"></div>
          <div class="field"><label for="br-stock">Stockout lost sales (₹)</label><input class="input mono" id="br-stock" type="number" min="0" step="1000" placeholder="650000"></div>
          <div class="field"><label for="br-wo">Write-offs (₹)</label><input class="input mono" id="br-wo" type="number" min="0" step="1000" placeholder="350000"></div>
          <button class="btn btn-primary" type="button" data-action="save-br">Save month</button>
        </div></div>
      </section>`;
    animateNumbers(page);

    if (runs.length) {
      const pctTicks = { callback: v => fmt.pct(v) };
      makeChart('ch-approve', {
        type: 'line',
        data: { labels, datasets: [
          { label: 'Approved unchanged', data: runs.map(r => r.approved_unchanged_pct), borderColor: SERIES[0], backgroundColor: SERIES[0], borderWidth: 2, pointRadius: 4, spanGaps: true },
          { label: 'Override rate', data: runs.map(r => r.override_rate), borderColor: SERIES[1], backgroundColor: SERIES[1], borderWidth: 2, pointRadius: 4, spanGaps: true },
        ] },
        options: { scales: { y: yAxis({ max: 1, ticks: pctTicks }), x: xAxis }, plugins: { tooltip: { callbacks: { label: c => `${c.dataset.label}: ${fmt.pct(c.parsed.y)}` } } } },
      });
      const types = EXC_ORDER.filter(t => runs.some(r => r.exceptions_by_type[t]));
      makeChart('ch-exc', {
        type: 'bar',
        data: { labels, datasets: types.map(t => ({ label: EXC_INFO[t].title, data: runs.map(r => r.exceptions_by_type[t] || 0), backgroundColor: SERIES[EXC_ORDER.indexOf(t)], borderColor: '#fff', borderWidth: { top: 2 }, borderSkipped: false, borderRadius: 4, maxBarThickness: 36 })) },
        options: { scales: { x: { ...xAxis, stacked: true }, y: yAxis({ stacked: true, ticks: { precision: 0 } }) } },
      });
      makeChart('ch-mismatch', {
        type: 'line',
        keepEmpty: true,
        data: { labels, datasets: [{ label: 'Mismatch rate', data: runs.map(r => r.mismatch_rate), borderColor: C.accent, backgroundColor: C.accent, borderWidth: 2, pointRadius: 4, spanGaps: false }] },
        options: { scales: { y: yAxis({ suggestedMax: 0.3, ticks: pctTicks }), x: xAxis }, plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `Mismatch: ${fmt.pct(c.parsed.y)}` } } } },
      });
      makeChart('ch-review', {
        type: 'bar',
        data: { labels, datasets: [{ label: 'Review minutes', data: runs.map(r => r.review_minutes), backgroundColor: C.accent, borderRadius: 6, maxBarThickness: 36 }] },
        options: { scales: { y: yAxis({ title: { display: true, text: 'minutes' } }), x: xAxis }, plugins: { legend: { display: false } } },
      });
      const ageSets = [{ label: 'Data age (days)', data: runs.map(r => r.data_age_days), backgroundColor: C.accent, borderRadius: 6, maxBarThickness: 36 }];
      if (ageLimit) ageSets.push({ type: 'line', label: `Limit (${ageLimit} days)`, data: runs.map(() => ageLimit), borderColor: '#b83b33', borderDash: [5, 4], borderWidth: 1.5, pointRadius: 0 });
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
      ['How flags combine into an action (table).', `${(p.flag_combinations || []).length} combinations`],
      ['Sudden swing: the latest week this far from the 4-week average is an exception.', fmt.pct(p.exceptions?.sudden_swing_threshold)],
    ];
  }

  async function renderRules(page) {
    page.innerHTML = skeletonPage();
    const r = await get('/api/rules');
    const p = r.parsed || {};
    const items = p.high_demand ? [
      ['Rule 01', 'High demand', `4-week average more than ${fmt.pct(p.high_demand.above_12w_average_by)} above the 12-week average`, `${p.high_demand.reorder_multiplier}×`],
      ['Rule 02', 'Stockout risk', 'Stock below this many weeks of average weekly sales', `< ${p.stockout_risk.min_weeks_of_cover} wk`],
      ['Rule 03', 'Overstock risk', 'Stock above this many weeks of average weekly sales', `> ${p.overstock_risk.max_weeks_of_cover} wk`],
      ['Rule 04', 'Festival uplift', 'Average weekly sales multiplied in festival months', `×${p.festival_uplift.multiplier}${p.festival_uplift.enabled === false ? ' (off)' : ''}`],
      ['Rule 05', 'Perishables', `"${p.perishables.perishability_value}" perishability uses tighter limits`, `${p.perishables.min_weeks_of_cover}–${p.perishables.max_weeks_of_cover} wk`],
      ['Setting', 'Average weekly sales', 'Which average the stock-cover checks use', p.average_weekly_sales === 'avg_4w' ? '4-week' : '12-week'],
      ['Exception', 'New launch', 'Less history than this goes to Raghav', `< ${p.exceptions?.new_launch_min_weeks} wk`],
      ['Exception', 'Sudden swing', 'Latest week this far from its 4-week average', fmt.pct(p.exceptions?.sudden_swing_threshold)],
    ] : [];
    page.innerHTML = `
      <p class="block lede">${r.source === 'database' ? "Raghav's planning rules, saved online from this page." : `Raghav's planning rules, kept in <span class="mono">${esc(r.path)}</span>.`} Edit the numbers here${S.app?.cloud ? '' : ' or in the file'}; changes apply from the next run, with no code changes.</p>
      ${r.problems.length ? `<div class="block callout bad"><span class="ci">${icon('alert')}</span><div class="grow"><b>The rules file has a problem.</b> ${esc(r.problems.join(' '))}</div></div>` : ''}
      <div class="block rules-layout">
        <div>
          <section class="card"><div class="card-head"><div><h3>Rules in force</h3><p>Applied to every SKU by the rule checker</p></div></div>
            <div class="rule-grid">${items.map(([n, t, d, v]) => `<div class="rule"><span class="no">${n}</span><span class="t">${esc(t)}</span><span class="d">${esc(d)}</span><span class="v">${esc(v)}</span></div>`).join('')}</div></section>
          <section class="card" style="margin-top:18px"><div class="card-head"><div><h3>Flag combinations</h3><p>How flags become an action</p></div></div><div class="table-wrap" style="margin-top:14px"><table class="grid"><thead><tr><th>Flags</th><th>Action</th><th class="num">× standard</th></tr></thead><tbody>
            ${(p.flag_combinations || []).map(c => `<tr><td>${c.flags.length ? `<div class="flags">${c.flags.map(flagChip).join('')}</div>` : '<span class="muted">None</span>'}</td><td>${c.action === 'EXCEPTION' ? '<span class="st violet"><span class="marker"></span>Exception for Raghav</span>' : recHtml(c.action)}</td><td class="num">${c.quantity_multiplier}</td></tr>`).join('')}
          </tbody></table></div></section>
          <section class="card" style="margin-top:18px"><div class="card-head"><div><h3>To confirm with Raghav</h3><p>Defaults chosen where the brief was not specific</p></div></div>
            <ul class="confirm">${toConfirm(p).map(([q, v]) => `<li><span>${esc(q)}</span><span class="now">${esc(v)}</span></li>`).join('')}</ul></section>
        </div>
        <section class="card editor-card"><div class="card-head"><div><h3>rules.yaml</h3><p>Only change the numbers and words after the colons</p></div><div style="display:flex;gap:8px"><button class="btn btn-sm btn-ghost" type="button" data-action="reset-rules" style="color:#fff">Undo edits</button><button class="btn btn-sm btn-sprout" type="button" data-action="save-rules">Save rules</button></div></div>
          <textarea class="editor" id="rules-text" spellcheck="false" aria-label="rules.yaml contents">${esc(r.text)}</textarea>
          <div class="card-foot">${S.app?.cloud ? 'Saved online; applies from the next run.' : 'The previous version is kept as rules.yaml.bak.'}<div class="field-error" id="rules-err" hidden style="margin-top:6px"></div></div>
        </section>
      </div>`;
    S.rulesText = r.text;
  }

  // ---------------------------------------------------------------------------
  // Command palette (Ctrl+K)
  // ---------------------------------------------------------------------------
  const PAGE_ITEMS = [
    ['review', 'Review recommendations', 'review'], ['exceptions', 'Exceptions', 'flag'], ['pos', 'Purchase orders', 'doc'],
    ['runs', 'Runs and source data', 'layers'], ['metrics', 'Performance', 'chart'], ['rules', 'Planning rules', 'sliders'],
  ];
  let paletteItems = []; let paletteSel = 0;
  function paletteResults(q) {
    q = q.trim().toLowerCase();
    const items = [];
    const actions = [{ group: 'Actions', label: 'Run now', sub: 'Load the latest export and prepare recommendations', icon: 'play', go: () => runNow() }];
    if (S.run && !runLocked()) actions.push({ group: 'Actions', label: 'Approve all pending', sub: 'Approve every pending line as recommended', icon: 'check', go: () => { location.hash = '#/review'; setTimeout(() => $('[data-action="approve-all"]')?.click(), 600); } });
    actions.push({ group: 'Actions', label: 'Keyboard shortcuts', sub: 'Every shortcut on one page', icon: 'keyboard', go: () => showShortcuts() });
    for (const [route, label, ic] of PAGE_ITEMS) items.push({ group: 'Go to', label, sub: '', icon: ic, go: () => { location.hash = '#/' + route; } });
    items.push(...actions);
    for (const r of S.recs) items.push({ group: 'SKUs in this run', label: r.sku?.SKU_Name || r.sku_id, sub: `${r.sku_id} · ${ACTION_TEXT[r.action] || r.action}${r.quantity ? ' · ' + fmt.int(r.quantity) : ''}`, icon: 'sprout', go: () => openSku(r) });
    return q ? items.filter(i => (i.label + ' ' + i.sub).toLowerCase().includes(q)).slice(0, 30) : items.slice(0, 14);
  }
  function renderPalette() {
    const q = $('#palette-input').value;
    paletteItems = paletteResults(q);
    paletteSel = Math.min(paletteSel, Math.max(0, paletteItems.length - 1));
    let group = '';
    $('#palette-list').innerHTML = paletteItems.length ? paletteItems.map((it, i) => {
      const head = it.group !== group ? `<div class="palette-group">${esc(it.group)}</div>` : '';
      group = it.group;
      return `${head}<div class="p-item${i === paletteSel ? ' active' : ''}" data-pi="${i}" role="option" aria-selected="${i === paletteSel}"><span class="pi">${icon(it.icon)}</span><div class="grow">${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</div>${i === paletteSel ? '<kbd>Enter</kbd>' : ''}</div>`;
    }).join('') : `<div class="empty" style="padding:28px">${esc('Nothing matches')} “${esc(q)}”</div>`;
    $('#palette-list .p-item.active')?.scrollIntoView({ block: 'nearest' });
  }
  function openPalette() {
    $('#palette').hidden = false;
    $('#palette-input').value = '';
    paletteSel = 0;
    renderPalette();
    Motion.pop($('#palette .palette'));
    $('#palette-input').focus();
  }
  function closePalette() { if ($('#palette').hidden) return false; $('#palette').hidden = true; return true; }
  function runPaletteItem(i) { const it = paletteItems[i]; if (!it) return; closePalette(); it.go(); }
  function openSku(r) {
    if (r.is_exception) { location.hash = '#/exceptions'; return; }
    const go = () => { S.filter = 'all'; S.search = ''; renderRecTable(false); const i = visibleRecs().findIndex(x => x.id === r.id); selectRow(i); openPanel(r.id); };
    if (S.page !== 'review') { location.hash = '#/review'; setTimeout(go, 700); } else go();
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
    Motion.pop($('#modal .modal'));
    $('#modal-close').focus();
  }
  function closeModal() {
    if ($('#modal').hidden) return false;
    $('#modal').hidden = true;
    if (lastFocus) lastFocus.focus();
    return true;
  }
  function showShortcuts() {
    const rows = [['Ctrl K', 'Search pages, SKUs and actions'], ['J or ↓', 'Next row'], ['K or ↑', 'Previous row'], ['Enter', 'Open the detail panel'], ['A', 'Approve the selected row'], ['E', 'Change quantity'], ['R', 'Reject (a reason is required)'], ['Esc', 'Close the panel or dialog'], ['/', 'Search the table'], ['G then R / X / P / M', 'Go to Review / Exceptions / POs / Performance'], ['?', 'Show this list']];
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
    $$('#nav a').forEach(a => { const on = a.dataset.route === S.page; a.classList.toggle('active', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    moveNavInk(!firstRoute);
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
      page.innerHTML = `<div class="block card">${emptyState('alert', 'This page could not be loaded', esc(e.message), '<button class="btn" type="button" data-action="retry">Try again</button>')}</div>`;
    }
    if (animate) { Motion.page(page); window.scrollTo(0, 0); }
    firstRoute = false;
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------
  document.addEventListener('click', async (ev) => {
    const pItem = ev.target.closest('.p-item');
    if (pItem) return runPaletteItem(Number(pItem.dataset.pi));
    if (ev.target.id === 'palette') return closePalette();
    const t = ev.target.closest('button, a, tr.clickable, label.opt');
    if (!t) return;
    const act = t.dataset.action;
    if (t.id === 'cmd-trigger') return openPalette();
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
      Motion.slide($('#seg-thumb'), t, 'x', true);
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
    if (act === 'modal-cancel') return closeModal();
    if (act === 'accept-data') return noteModal('Accept the data for this run', `<p class="muted">The recommendations were worked out from the data below. Accepting records that you checked it and want to go ahead with this run.</p><ul class="reasons" style="margin-top:12px">${S.run.data_checks.map(c => `<li>${icon('clock')}<span>${esc(c.text)}</span></li>`).join('')}</ul>`, 'accept-data-confirm', 'Accept for this run');
    if (act === 'accept-data-confirm') {
      const note = modalNote(); if (!note) return;
      try { await post(`/api/runs/${S.run.id}/data-checks/accept`, { note }); closeModal(); toast('Data accepted for this run.', 'ok'); await loadRun(); await route(false); } catch (e) { const er = $('#modal-err'); er.hidden = false; er.innerHTML = icon('alert') + esc(e.message); }
      return;
    }
    if (act === 'bulk-accept') {
      const n = bulkAcceptable().length; const left = S.excs.filter(e => e.status === 'open').length - n;
      return noteModal(`Accept the rule checker's answer for ${plural(n, 'exception')}`, `<p class="muted">Each of these gets the rule checker's answer and your note.${left ? ` ${plural(left, 'exception')} the rule checker cannot answer (for example conflicting flags) will stay open for you to decide one by one.` : ''}</p>`, 'bulk-accept-confirm', 'Accept all');
    }
    if (act === 'bulk-accept-confirm') {
      const note = modalNote(); if (!note) return;
      try { const r = await post(`/api/runs/${S.run.id}/exceptions/accept-rules`, { note }); closeModal(); toast(`${plural(r.decided, 'exception')} decided${r.left_open ? `; ${r.left_open} still ${r.left_open === 1 ? 'needs' : 'need'} you` : ''}.`, 'ok'); pingReview(); await loadRun(); await route(false); } catch (e) { const er = $('#modal-err'); er.hidden = false; er.innerHTML = icon('alert') + esc(e.message); }
      return;
    }
    if (act === 'send-hubspot') return sendToHubSpot();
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
      if (ev.target.dataset.choice === 'other_distributor') $('[data-dist]', card)?.focus();
    }
    if (ev.target.matches('[data-dist]')) {
      const radio = ev.target.closest('.opt').querySelector('input[type=radio]'); radio.checked = true;
      $$('label.opt', ev.target.closest('.case')).forEach(l => l.classList.toggle('checked', l.querySelector('input[type=radio]').checked));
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
    if (ev.target.id === 'palette-input') { paletteSel = 0; renderPalette(); return; }
    if (ev.target.id === 'rec-search') { S.search = ev.target.value; S.sel = -1; renderRecTable(false); }
    if (ev.target.classList.contains('invalid')) ev.target.classList.remove('invalid');
    if (ev.target.matches('[data-custom-qty], [data-dist-qty]')) { const radio = ev.target.closest('.opt').querySelector('input[type=radio]'); radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); }
  });

  $('#panel-backdrop').addEventListener('click', closePanel);
  $('#modal-close').addEventListener('click', closeModal);
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  window.addEventListener('hashchange', () => route());
  window.addEventListener('resize', () => { moveNavInk(false); Motion.slide($('#seg-thumb'), $('#seg button[aria-pressed="true"]'), 'x', false); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pingReview(); });
  if (document.fonts?.ready) document.fonts.ready.then(() => { moveNavInk(false); Motion.slide($('#seg-thumb'), $('#seg button[aria-pressed="true"]'), 'x', false); });

  let gPending = false;
  document.addEventListener('keydown', (ev) => {
    // Command palette
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') { ev.preventDefault(); if (!closePalette()) openPalette(); return; }
    if (!$('#palette').hidden) {
      if (ev.key === 'Escape') { closePalette(); ev.preventDefault(); }
      else if (ev.key === 'ArrowDown') { paletteSel = Math.min(paletteItems.length - 1, paletteSel + 1); renderPalette(); ev.preventDefault(); }
      else if (ev.key === 'ArrowUp') { paletteSel = Math.max(0, paletteSel - 1); renderPalette(); ev.preventDefault(); }
      else if (ev.key === 'Enter') { runPaletteItem(paletteSel); ev.preventDefault(); }
      return;
    }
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
  // Refresh the header and countdown now and then (e.g. after a scheduled run).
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
