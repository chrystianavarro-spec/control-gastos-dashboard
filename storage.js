(function (global) {
  'use strict';

  const STORAGE_KEY = 'control_gastos_dashboard_v1';
  const SYNC_CONFIG_KEY = 'control_gastos_sync_v1';
  const DEFAULT_CLOUD_API_BASE = 'https://control-gastos-dashboard.chrystianavarro.workers.dev';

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

  function hasAnyUserData(state) {
    if (!state) return false;
    return (
      (state.incomes && state.incomes.length > 0) ||
      (state.fixedExpenses && state.fixedExpenses.length > 0) ||
      (state.variableExpenses && state.variableExpenses.length > 0) ||
      (state.cardStatements && state.cardStatements.length > 0)
    );
  }

  function mergeById(primary, secondary) {
    const seen = new Set();
    const out = [];
    for (const item of primary || []) {
      if (item && item.id && !seen.has(item.id)) {
        seen.add(item.id);
        out.push(item);
      }
    }
    for (const item of secondary || []) {
      if (item && item.id && !seen.has(item.id)) {
        seen.add(item.id);
        out.push(item);
      }
    }
    return out;
  }

  function mergeStates(localRaw, remoteRaw) {
    const local = normalizeState(localRaw);
    const remote = normalizeState(remoteRaw);

    const catMap = new Map();
    [...remote.cardCategories, ...local.cardCategories].forEach((c) => {
      if (c && c.name && !catMap.has(c.name)) catMap.set(c.name, { ...c });
    });

    return {
      incomes: mergeById(local.incomes, remote.incomes),
      fixedExpenses: mergeById(local.fixedExpenses, remote.fixedExpenses),
      variableExpenses: mergeById(local.variableExpenses, remote.variableExpenses),
      fixedCatalog: Array.from(new Set([...remote.fixedCatalog, ...local.fixedCatalog])),
      cardCatalog: Array.from(new Set([...remote.cardCatalog, ...local.cardCatalog])),
      cardCategories: Array.from(catMap.values()),
      cardStatements: mergeById(local.cardStatements, remote.cardStatements),
      merchantRules: { ...remote.merchantRules, ...local.merchantRules },
      theme: local.theme || remote.theme || 'light'
    };
  }

  function loadSyncConfig() {
    try {
      const raw = localStorage.getItem(SYNC_CONFIG_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return {
        enabled: Boolean(parsed.enabled && parsed.syncKey),
        syncKey: typeof parsed.syncKey === 'string' ? parsed.syncKey : '',
        apiBase: typeof parsed.apiBase === 'string' ? parsed.apiBase : '',
        lastVersion: Number.isInteger(parsed.lastVersion) ? parsed.lastVersion : 0,
        lastSyncedAt: parsed.lastSyncedAt || null
      };
    } catch (e) {
      return { enabled: false, syncKey: '', apiBase: '', lastVersion: 0, lastSyncedAt: null };
    }
  }

  function saveSyncConfig(cfg) {
    localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(cfg));
  }

  function resolveSyncApiUrl(cfg) {
    const custom = ((cfg && cfg.apiBase) || '').trim().replace(/\/+$/, '');
    if (custom) return `${custom}/api/sync`;
    if (typeof window !== 'undefined' && window.location && window.location.hostname.endsWith('.workers.dev')) {
      return '/api/sync';
    }
    if (DEFAULT_CLOUD_API_BASE) return `${DEFAULT_CLOUD_API_BASE.replace(/\/+$/, '')}/api/sync`;
    return '';
  }

  function generateSyncKey() {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
    return `cg-${hex.slice(0, 6)}-${hex.slice(6, 12)}-${hex.slice(12, 18)}-${hex.slice(18, 24)}`;
  }

  function saveState(state) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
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

  global.ExpenseStore = {
    DEFAULT_FIXED_CATALOG,
    DEFAULT_CARD_CATEGORIES,
    DEFAULT_CLOUD_API_BASE,
    getTodayISO,
    getCurrentMonthKey,
    shiftMonth,
    formatDateAR,
    formatMonthLabel,
    getDaysDiff,
    formatMoney,
    uid,
    createEmptyState,
    normalizeState,
    hasAnyUserData,
    mergeStates,
    loadState,
    saveState,
    loadSyncConfig,
    saveSyncConfig,
    resolveSyncApiUrl,
    generateSyncKey,
    getMonthSummary,
    getPendingDueExpenses,
    buildDemoState
  };
})(window);
