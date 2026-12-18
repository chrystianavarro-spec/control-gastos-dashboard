(function (global) {
  'use strict';

  const STORAGE_KEY = 'control_gastos_dashboard_v1';

  const DEFAULT_FIXED_CATALOG = [
    'Alquiler',
    'Expensas',
    'Luz',
    'Gas',
    'Agua',
    'Internet',
    'Celular',
    'Seguro',
    'Prepaga / Obra Social',
    'Colegio / Facultad',
    'Suscripciones',
    'Impuestos'
  ];

  const DEFAULT_CARD_CATALOG = [
    'Visa',
    'Mastercard',
    'American Express',
    'Naranja X'
  ];

  const DEFAULT_CARD_CATEGORIES = [
    { name: 'Supermercado y Almacén', color: '#10b981' },
    { name: 'Gastronomía y Delivery', color: '#f59e0b' },
    { name: 'Transporte y Combustible', color: '#3b82f6' },
    { name: 'Servicios y Suscripciones', color: '#8b5cf6' },
    { name: 'Salud y Farmacia', color: '#ec4899' },
    { name: 'Indumentaria y Compras', color: '#06b6d4' },
    { name: 'Impuestos y Cargos', color: '#64748b' },
    { name: 'Otros', color: '#94a3b8' }
  ];

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function getTodayISO() {
    const now = new Date();
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  }

  function getCurrentMonthKey() {
    return getTodayISO().slice(0, 7);
  }

  function shiftMonth(monthKey, delta) {
    const [y, m] = monthKey.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  }

  function formatDateAR(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '--/--/----';
    const [y, m, d] = iso.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  }

  function formatMonthLabel(monthKey) {
    if (!monthKey || !/^\d{4}-\d{2}$/.test(monthKey)) return monthKey || '';
    const [y, m] = monthKey.split('-').map(Number);
    const names = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    return `${names[m - 1]} ${y}`;
  }

  function getDaysDiff(fromIso, toIso) {
    const [fy, fm, fd] = fromIso.split('-').map(Number);
    const [ty, tm, td] = toIso.split('-').map(Number);
    const a = new Date(fy, fm - 1, fd);
    const b = new Date(ty, tm - 1, td);
    return Math.round((b - a) / (1000 * 60 * 60 * 24));
  }

  function formatMoney(value) {
    const num = Number(value) || 0;
    const absFormatted = new Intl.NumberFormat('es-AR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(Math.abs(num));
    return `${num < 0 ? '-' : ''}$ ${absFormatted}`;
  }

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function createEmptyState() {
    return {
      incomes: [],
      fixedExpenses: [],
      variableExpenses: [],
      fixedCatalog: DEFAULT_FIXED_CATALOG.slice(),
      cardCatalog: DEFAULT_CARD_CATALOG.slice(),
      cardCategories: DEFAULT_CARD_CATEGORIES.map((c) => ({ ...c })),
      cardStatements: [],
      merchantRules: {},
      theme: 'light'
    };
  }

  function normalizeState(parsed) {
    const base = createEmptyState();
    if (!parsed || typeof parsed !== 'object') return base;
    return {
      incomes: Array.isArray(parsed.incomes) ? parsed.incomes : [],
      fixedExpenses: Array.isArray(parsed.fixedExpenses) ? parsed.fixedExpenses : [],
      variableExpenses: Array.isArray(parsed.variableExpenses) ? parsed.variableExpenses : [],
      fixedCatalog: Array.isArray(parsed.fixedCatalog) && parsed.fixedCatalog.length
        ? parsed.fixedCatalog
        : base.fixedCatalog,
      cardCatalog: Array.isArray(parsed.cardCatalog) && parsed.cardCatalog.length
        ? parsed.cardCatalog
        : base.cardCatalog,
      cardCategories: Array.isArray(parsed.cardCategories) && parsed.cardCategories.length
        ? parsed.cardCategories
        : base.cardCategories,
      cardStatements: Array.isArray(parsed.cardStatements) ? parsed.cardStatements : [],
      merchantRules: parsed.merchantRules && typeof parsed.merchantRules === 'object' ? parsed.merchantRules : {},
      theme: parsed.theme === 'dark' ? 'dark' : 'light'
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createEmptyState();
      return normalizeState(JSON.parse(raw));
    } catch (e) {
      return createEmptyState();
    }
  }

  function saveState(state) {
    const json = JSON.stringify(state);
    if (pendingReload) return;
    if (localStorage.getItem(STORAGE_KEY) === json) return;
    localStorage.setItem(STORAGE_KEY, json);
    markDirty();
    schedulePush();
  }

  function getMonthSummary(state, monthKey) {
    const incomes = state.incomes.filter((i) => (i.date || '').startsWith(monthKey));
    const fixed = state.fixedExpenses.filter((f) => {
      const ref = f.dueDate || f.date || '';
      return ref.startsWith(monthKey) || (f.date || '').startsWith(monthKey);
    });
    const variables = state.variableExpenses.filter((v) => (v.date || '').startsWith(monthKey));

    const totalIncome = incomes.reduce((s, x) => s + Number(x.amount || 0), 0);
    const totalFixed = fixed.reduce((s, x) => s + Number(x.amount || 0), 0);
    const fixedPaid = fixed.filter((x) => x.paid).reduce((s, x) => s + Number(x.amount || 0), 0);
    const fixedPending = fixed.filter((x) => !x.paid).reduce((s, x) => s + Number(x.amount || 0), 0);
    const totalVariable = variables.reduce((s, x) => s + Number(x.amount || 0), 0);
    const totalExpense = totalFixed + totalVariable;
    const balance = totalIncome - totalExpense;
    const savingsRate = totalIncome > 0 ? Math.round((balance / totalIncome) * 100) : 0;

    return {
      monthKey,
      incomes,
      fixed,
      variables,
      totalIncome,
      totalFixed,
      fixedPaid,
      fixedPending,
      totalVariable,
      totalExpense,
      balance,
      savingsRate
    };
  }

  function getPendingDueExpenses(state) {
    const today = getTodayISO();
    return state.fixedExpenses
      .filter((item) => !item.paid)
      .map((item) => {
        const diff = getDaysDiff(today, item.dueDate || today);
        return {
          ...item,
          daysRemaining: diff,
          isOverdue: diff < 0,
          isDueToday: diff === 0,
          isSoon: diff >= 0 && diff <= 5
        };
      })
      .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));
  }

  function buildDemoState(currentState) {
    const today = getTodayISO();
    const curMonth = getCurrentMonthKey();
    const prev1 = shiftMonth(curMonth, -1);
    const prev2 = shiftMonth(curMonth, -2);
    const prev3 = shiftMonth(curMonth, -3);

    function addDays(baseIso, delta) {
      const [y, m, d] = baseIso.split('-').map(Number);
      const dt = new Date(y, m - 1, d + delta);
      return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
    }

    const demo = createEmptyState();
    demo.theme = currentState ? currentState.theme : 'light';
    demo.fixedCatalog = currentState && currentState.fixedCatalog.length
      ? currentState.fixedCatalog.slice()
      : DEFAULT_FIXED_CATALOG.slice();
    demo.cardCatalog = currentState && currentState.cardCatalog && currentState.cardCatalog.length
      ? currentState.cardCatalog.slice()
      : DEFAULT_CARD_CATALOG.slice();
    demo.cardCategories = currentState && currentState.cardCategories && currentState.cardCategories.length
      ? currentState.cardCategories.map((c) => ({ ...c }))
      : DEFAULT_CARD_CATEGORIES.map((c) => ({ ...c }));

    demo.incomes = [
      { id: uid('inc'), description: 'Sueldo neto', amount: 1450000, date: `${prev3}-05` },
      { id: uid('inc'), description: 'Sueldo neto', amount: 1520000, date: `${prev2}-05` },
      { id: uid('inc'), description: 'Sueldo neto', amount: 1580000, date: `${prev1}-05` },
      { id: uid('inc'), description: 'Trabajo freelance', amount: 240000, date: `${prev1}-18` },
      { id: uid('inc'), description: 'Sueldo neto', amount: 1650000, date: today },
      { id: uid('inc'), description: 'Venta artículos usados', amount: 185000, date: today }
    ];

    demo.fixedExpenses = [
      { id: uid('fix'), description: 'Alquiler', amount: 520000, dueDate: `${prev2}-10`, date: `${prev2}-02`, paid: true, paidDate: `${prev2}-09` },
      { id: uid('fix'), description: 'Internet', amount: 34000, dueDate: `${prev2}-15`, date: `${prev2}-02`, paid: true, paidDate: `${prev2}-14` },
      { id: uid('fix'), description: 'Alquiler', amount: 540000, dueDate: `${prev1}-10`, date: `${prev1}-03`, paid: true, paidDate: `${prev1}-09` },
      { id: uid('fix'), description: 'Luz', amount: 46500, dueDate: `${prev1}-18`, date: `${prev1}-04`, paid: true, paidDate: `${prev1}-17` },
      { id: uid('fix'), description: 'Expensas', amount: 125000, dueDate: addDays(today, -3), date: today, paid: false, paidDate: null },
      { id: uid('fix'), description: 'Luz', amount: 51200, dueDate: addDays(today, -1), date: today, paid: false, paidDate: null },
      { id: uid('fix'), description: 'Internet', amount: 38900, dueDate: addDays(today, 2), date: today, paid: false, paidDate: null },
      { id: uid('fix'), description: 'Celular', amount: 24500, dueDate: addDays(today, 6), date: today, paid: false, paidDate: null },
      { id: uid('fix'), description: 'Alquiler', amount: 560000, dueDate: addDays(today, -5), date: today, paid: true, paidDate: today }
    ];

    demo.variableExpenses = [
      { id: uid('var'), description: 'Supermercado mensual', amount: 285000, date: `${prev3}-14` },
      { id: uid('var'), description: 'Combustible y salidas', amount: 195000, date: `${prev2}-20` },
      { id: uid('var'), description: 'Compras hogar', amount: 215000, date: `${prev1}-12` },
      { id: uid('var'), description: 'Supermercado semana', amount: 94300, date: today },
      { id: uid('var'), description: 'Farmacia', amount: 28400, date: today },
      { id: uid('var'), description: 'Cena y cafetería', amount: 41800, date: today }
    ];

    return demo;
  }


  // ---------------------------------------------------------------------
  // Sincronización entre dispositivos (Cloudflare Worker + D1)
  // Los datos siguen guardándose en el navegador (funciona sin conexión)
  // y se replican en el servidor cuando hay internet.
  // ---------------------------------------------------------------------
  const TOKEN_KEY = 'control_gastos_sync_token';
  const VERSION_KEY = 'control_gastos_sync_version';
  const DIRTY_KEY = 'control_gastos_sync_dirty';
  const POLL_MS = 15000;

  let pendingReload = false;
  let pushTimer = null;
  let syncing = false;
  let lastInteraction = 0;
  let statusEl = null;

  function getToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  }
  function getVersion() {
    return Number(localStorage.getItem(VERSION_KEY) || 0);
  }
  function setVersion(v) {
    localStorage.setItem(VERSION_KEY, String(v));
  }
  function isDirty() {
    return localStorage.getItem(DIRTY_KEY) === '1';
  }
  function markDirty() {
    localStorage.setItem(DIRTY_KEY, '1');
    setStatus('pending');
  }
  function clearDirty() {
    localStorage.removeItem(DIRTY_KEY);
  }
  function readLocal() {
    try {
      return normalizeState(JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'));
    } catch (e) {
      return createEmptyState();
    }
  }

  function setStatus(kind) {
    if (!statusEl) return;
    const map = {
      ok: ['Sincronizado', '#10b981'],
      syncing: ['Sincronizando…', '#3b82f6'],
      pending: ['Cambios pendientes', '#f59e0b'],
      offline: ['Sin conexión', '#94a3b8'],
      error: ['Error de sincronización', '#ef4444']
    };
    const [text, color] = map[kind] || map.ok;
    statusEl.textContent = text;
    statusEl.style.setProperty('--dot', color);
  }

  function createStatusEl() {
    statusEl = document.createElement('button');
    statusEl.type = 'button';
    statusEl.title = 'Tocá para sincronizar ahora';
    statusEl.style.cssText =
      'position:fixed;left:10px;bottom:10px;z-index:40;display:flex;align-items:center;gap:6px;' +
      'padding:4px 10px;border-radius:999px;border:1px solid rgba(148,163,184,.4);' +
      'background:rgba(255,255,255,.85);color:#334155;font:500 11px system-ui,sans-serif;' +
      'cursor:pointer;opacity:.8;--dot:#94a3b8';
    statusEl.addEventListener('click', () => syncNow());
    const style = document.createElement('style');
    style.textContent = '#cg-sync-status::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--dot)}';
    statusEl.id = 'cg-sync-status';
    document.head.appendChild(style);
    document.body.appendChild(statusEl);
  }

  function showLogin(message) {
    if (document.getElementById('cg-login')) return;
    const overlay = document.createElement('div');
    overlay.id = 'cg-login';
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;' +
      'background:rgba(15,23,42,.94);padding:16px;font-family:system-ui,sans-serif';
    overlay.innerHTML =
      '<form style="background:#fff;color:#0f172a;border-radius:16px;padding:24px;width:100%;max-width:340px;' +
      'box-shadow:0 20px 50px rgba(0,0,0,.4)">' +
      '<h2 style="margin:0 0 4px;font-size:20px">Control de Gastos</h2>' +
      '<p style="margin:0 0 16px;color:#64748b;font-size:14px">Ingresá tu clave para sincronizar tus datos.</p>' +
      '<input type="password" autocomplete="current-password" placeholder="Clave" required ' +
      'style="width:100%;box-sizing:border-box;padding:12px;border:1px solid #cbd5e1;border-radius:10px;font-size:16px">' +
      '<p class="cg-err" style="min-height:18px;margin:8px 0;color:#dc2626;font-size:13px"></p>' +
      '<button type="submit" style="width:100%;padding:12px;border:0;border-radius:10px;background:#2563eb;' +
      'color:#fff;font-size:16px;font-weight:600;cursor:pointer">Entrar</button></form>';
    document.body.appendChild(overlay);
    const form = overlay.querySelector('form');
    const input = overlay.querySelector('input');
    const err = overlay.querySelector('.cg-err');
    err.textContent = message || '';
    input.focus();
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      err.textContent = '';
      try {
        const res = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: input.value })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.token) {
          err.textContent = data.error || 'No se pudo iniciar sesión';
          return;
        }
        localStorage.setItem(TOKEN_KEY, data.token);
        overlay.remove();
        syncNow();
      } catch (e) {
        err.textContent = 'Sin conexión con el servidor';
      }
    });
  }

  async function api(path, options) {
    const res = await fetch(path, {
      cache: 'no-store',
      ...options,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() }
    });
    if (res.status === 401) {
      localStorage.removeItem(TOKEN_KEY);
      showLogin('La sesión venció. Ingresá la clave otra vez.');
      throw new Error('unauthorized');
    }
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, data };
  }

  function unionStrings(a, b) {
    return Array.from(new Set([].concat(a || [], b || [])));
  }
  function mergeBy(a, b, keyFn) {
    const map = new Map();
    (a || []).forEach((item) => map.set(keyFn(item), item));
    (b || []).forEach((item) => map.set(keyFn(item), item));
    return Array.from(map.values());
  }
  const idKey = (x) => (x && x.id) || JSON.stringify(x);

  // Une dos estados sin perder datos de ninguno. Ante el mismo id, gana el local.
  function mergeStates(remote, local) {
    const r = normalizeState(remote);
    const l = normalizeState(local);
    return {
      incomes: mergeBy(r.incomes, l.incomes, idKey),
      fixedExpenses: mergeBy(r.fixedExpenses, l.fixedExpenses, idKey),
      variableExpenses: mergeBy(r.variableExpenses, l.variableExpenses, idKey),
      fixedCatalog: unionStrings(r.fixedCatalog, l.fixedCatalog),
      cardCatalog: unionStrings(r.cardCatalog, l.cardCatalog),
      cardCategories: mergeBy(r.cardCategories, l.cardCategories, (c) => c.name),
      cardStatements: mergeBy(r.cardStatements, l.cardStatements, idKey),
      merchantRules: Object.assign({}, r.merchantRules, l.merchantRules),
      theme: l.theme
    };
  }

  function userIsBusy() {
    const el = document.activeElement;
    const typing = el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
    const modalOpen = !!document.querySelector('.modal-backdrop:not(.hidden)');
    return typing || modalOpen || Date.now() - lastInteraction < 3000;
  }

  function reloadWhenIdle() {
    pendingReload = true;
    const attempt = () => {
      if (userIsBusy()) { setTimeout(attempt, 1500); return; }
      location.reload();
    };
    attempt();
  }

  function schedulePush() {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => syncNow(), 800);
  }

  async function pushNow() {
    for (let attempt = 0; attempt < 3; attempt++) {
      const sent = localStorage.getItem(STORAGE_KEY) || JSON.stringify(createEmptyState());
      const res = await api('/api/state', {
        method: 'PUT',
        body: JSON.stringify({ data: JSON.parse(sent), baseVersion: getVersion() })
      });
      if (res.ok) {
        setVersion(res.data.version);
        if (localStorage.getItem(STORAGE_KEY) === sent) clearDirty();
        return true;
      }
      if (res.status === 409) {
        const merged = JSON.stringify(mergeStates(res.data.data, readLocal()));
        setVersion(res.data.version);
        const changed = merged !== sent;
        localStorage.setItem(STORAGE_KEY, merged);
        markDirty();
        if (changed) pendingReload = true;
        continue;
      }
      throw new Error('push failed');
    }
    return false;
  }

  async function syncNow() {
    if (syncing || !getToken() || pendingReload) return;
    if (!navigator.onLine) { setStatus('offline'); return; }
    syncing = true;
    setStatus('syncing');
    try {
      const res = await api('/api/state?since=' + getVersion());
      if (!res.ok) throw new Error('pull failed');
      const before = localStorage.getItem(STORAGE_KEY);
      if (res.data.unchanged) {
        if (isDirty()) await pushNow();
      } else if (res.data.data == null) {
        await pushNow();
      } else if (isDirty() || getVersion() === 0) {
        const merged = JSON.stringify(mergeStates(res.data.data, readLocal()));
        localStorage.setItem(STORAGE_KEY, merged);
        setVersion(res.data.version);
        markDirty();
        await pushNow();
      } else {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeState(res.data.data)));
        setVersion(res.data.version);
        clearDirty();
      }
      const after = localStorage.getItem(STORAGE_KEY);
      setStatus(isDirty() ? 'pending' : 'ok');
      if (after !== before || pendingReload) reloadWhenIdle();
    } catch (e) {
      if (e.message !== 'unauthorized') setStatus(navigator.onLine ? 'error' : 'offline');
    } finally {
      syncing = false;
    }
  }

  function initSync() {
    if (!/^https?:$/.test(location.protocol)) return;
    createStatusEl();
    ['pointerdown', 'keydown', 'touchstart'].forEach((evt) =>
      document.addEventListener(evt, () => { lastInteraction = Date.now(); }, { passive: true })
    );
    if (!getToken()) {
      setStatus('offline');
      showLogin();
    } else {
      setStatus(isDirty() ? 'pending' : 'ok');
      syncNow();
    }
    setInterval(() => { if (!document.hidden) syncNow(); }, POLL_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
    window.addEventListener('online', () => syncNow());
    window.addEventListener('focus', () => syncNow());
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSync);
  } else {
    initSync();
  }

  global.ExpenseStore = {
    DEFAULT_FIXED_CATALOG,
    DEFAULT_CARD_CATEGORIES,
    getTodayISO,
    getCurrentMonthKey,
    shiftMonth,
    formatDateAR,
    formatMonthLabel,
    getDaysDiff,
    formatMoney,
    uid,
    createEmptyState,
    loadState,
    saveState,
    syncNow,
    getMonthSummary,
    getPendingDueExpenses,
    buildDemoState
  };
})(window);
