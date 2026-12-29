(function () {
  'use strict';

  const RawStore = window.ExpenseStore;
  let suppressSyncPush = false;
  let syncConfig = RawStore.loadSyncConfig();
  let syncRuntimeStatus = syncConfig.enabled ? 'syncing' : 'local';
  let syncTimer = null;
  let syncInFlight = false;
  let lastPullAt = 0;

  const S = {
    ...RawStore,
    saveState(st) {
      RawStore.saveState(st);
      if (!suppressSyncPush && syncConfig.enabled) {
        scheduleCloudPush();
      }
    }
  };
  const C = window.ExpenseCharts;
  const Cards = window.CardAnalyzer;

  let state = S.loadState();
  let activeView = 'dashboard';
  let selectedMonth = S.getCurrentMonthKey();
  let selectedCardMonth = '';
  let selectedCardBrand = 'ALL';
  let selectedCardCatFilter = 'ALL';
  let pendingCardImport = null;
  let editingMovement = null;
  let dashCardMonth = '';
  let dashCardBrand = 'ALL';

  const EDIT_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>';

  const VIEW_TITLES = {
    dashboard: 'Panel Central',
    ingresos: 'Módulo de Ingresos',
    egresos: 'Módulo de Egresos',
    tarjetas: 'Resúmenes de Tarjetas',
    historial: 'Historial de Movimientos'
  };

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message, actionLabel, onAction) {
    const container = $('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'toast';
    const textSpan = document.createElement('span');
    textSpan.textContent = message;
    el.appendChild(textSpan);

    if (actionLabel && typeof onAction === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = actionLabel;
      btn.addEventListener('click', () => {
        onAction();
        el.remove();
      });
      el.appendChild(btn);
    }

    container.appendChild(el);
    setTimeout(() => {
      if (el.parentElement) el.remove();
    }, 4500);
  }

  function applyTheme(theme, skipSync = false) {
    const t = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    state.theme = t;
    if (skipSync) {
      suppressSyncPush = true;
      S.saveState(state);
      suppressSyncPush = false;
    } else {
      S.saveState(state);
    }
    renderActiveCharts();
  }

  function syncAutoDates() {
    const todayIso = S.getTodayISO();
    const todayAR = S.formatDateAR(todayIso);
    $('sidebar-today').textContent = todayAR;
    $('mobile-today').textContent = todayAR;
    document.querySelectorAll('.auto-date-text').forEach((el) => {
      el.textContent = todayAR;
    });
  }

  function switchView(viewName) {
    if (!VIEW_TITLES[viewName]) return;
    activeView = viewName;
    $('page-title').textContent = VIEW_TITLES[viewName];

    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    const target = $(`view-${viewName}`);
    if (target) target.classList.add('active');

    document.querySelectorAll('.nav-item, .bottom-nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    renderAll();
  }

  // ==================== FIXED CATALOG DROPDOWN ====================
  function renderFixedCatalog() {
    const selects = [$('fijo-desc-select'), $('q-fijo-desc')];
    selects.forEach((sel) => {
      if (!sel) return;
      const prevVal = sel.value;
      sel.innerHTML = state.fixedCatalog
        .map((item) => `<option value="${escapeHtml(item)}">${escapeHtml(item)}</option>`)
        .join('');
      if (prevVal && state.fixedCatalog.includes(prevVal)) {
        sel.value = prevVal;
      }
    });

    const chips = $('fixed-catalog-chips');
    if (chips) {
      chips.innerHTML = state.fixedCatalog
        .map(
          (item) =>
            `<span class="chip">${escapeHtml(item)}<button type="button" data-del-catalog="${escapeHtml(
              item
            )}" title="Quitar de la lista">&times;</button></span>`
        )
        .join('');
    }
  }

  function addCatalogDescription(rawDesc) {
    const clean = String(rawDesc || '').trim();
    if (!clean) return;
    const exists = state.fixedCatalog.some((x) => x.toLowerCase() === clean.toLowerCase());
    if (!exists) {
      state.fixedCatalog.push(clean);
      S.saveState(state);
      renderFixedCatalog();
      showToast(`"${clean}" agregado a la lista desplegable`);
    }
    const sel = $('fijo-desc-select');
    if (sel) sel.value = state.fixedCatalog.find((x) => x.toLowerCase() === clean.toLowerCase()) || clean;
  }

  function renderCardCatalog() {
    const sel = $('card-name-input');
    if (sel) {
      const prevVal = sel.value;
      sel.innerHTML = state.cardCatalog
        .map((item) => `<option value="${escapeHtml(item)}">${escapeHtml(item)}</option>`)
        .join('');
      if (prevVal && state.cardCatalog.includes(prevVal)) {
        sel.value = prevVal;
      }
    }

    const chips = $('card-catalog-chips');
    if (chips) {
      chips.innerHTML = state.cardCatalog
        .map(
          (item) =>
            `<span class="chip">${escapeHtml(item)}<button type="button" data-del-card-catalog="${escapeHtml(
              item
            )}" title="Quitar de la lista">&times;</button></span>`
        )
        .join('');
    }
  }

  function addCardCatalogItem(rawName) {
    const clean = String(rawName || '').trim();
    if (!clean) return;
    const exists = state.cardCatalog.some((x) => x.toLowerCase() === clean.toLowerCase());
    if (!exists) {
      state.cardCatalog.push(clean);
      S.saveState(state);
      renderCardCatalog();
      showToast(`"${clean}" agregada a la lista de tarjetas`);
    }
    const sel = $('card-name-input');
    if (sel) sel.value = state.cardCatalog.find((x) => x.toLowerCase() === clean.toLowerCase()) || clean;
  }

  // ==================== CARD CATEGORY CATALOG ====================
  const CAT_PALETTE = [
    '#10b981','#f59e0b','#3b82f6','#8b5cf6','#ec4899','#06b6d4',
    '#64748b','#94a3b8','#ef4444','#f97316','#84cc16','#14b8a6',
    '#a855f7','#e879f9','#fb923c','#4ade80'
  ];

  function pickCatColor(index) {
    return CAT_PALETTE[index % CAT_PALETTE.length];
  }

  function addCardCategory(rawName) {
    const clean = String(rawName || '').trim();
    if (!clean) return;
    if (!state.cardCategories) state.cardCategories = Cards.getCategories(state).map((c) => ({ ...c }));
    const exists = state.cardCategories.some((c) => c.name.toLowerCase() === clean.toLowerCase());
    if (exists) {
      showToast('Esa categoría ya existe');
      return;
    }
    const color = pickCatColor(state.cardCategories.length);
    state.cardCategories.push({ name: clean, color });
    S.saveState(state);
    renderCardCategoryChips();
    updateCategorySelects();
    showToast(`Categoría "${clean}" agregada`);
  }

  function deleteCardCategory(idx) {
    if (!state.cardCategories) state.cardCategories = Cards.getCategories(state).map((c) => ({ ...c }));
    if (state.cardCategories.length <= 1) {
      showToast('Debe quedar al menos una categoría');
      return;
    }
    const removed = state.cardCategories[idx];
    state.cardCategories.splice(idx, 1);
    S.saveState(state);
    renderCardCategoryChips();
    updateCategorySelects();
    showToast(`Categoría "${removed ? removed.name : ''}" eliminada`);
  }

  function renameCardCategory(idx) {
    if (!state.cardCategories) state.cardCategories = Cards.getCategories(state).map((c) => ({ ...c }));
    const target = state.cardCategories[idx];
    if (!target) return;
    const oldName = target.name;
    const rawNew = window.prompt('Nuevo nombre para la categoría:', oldName);
    if (rawNew === null) return;
    const newName = rawNew.trim();
    if (!newName || newName === oldName) return;
    const duplicate = state.cardCategories.some((c, i) => i !== idx && c.name.toLowerCase() === newName.toLowerCase());
    if (duplicate) {
      showToast('Ya existe una categoría con ese nombre');
      return;
    }
    target.name = newName;
    // Propagate rename to existing transactions and merchant rules
    state.cardStatements.forEach((st) => {
      st.transactions.forEach((tx) => {
        if (tx.category === oldName) tx.category = newName;
      });
    });
    Object.keys(state.merchantRules).forEach((k) => {
      if (state.merchantRules[k] === oldName) state.merchantRules[k] = newName;
    });
    if (selectedCardCatFilter === oldName) selectedCardCatFilter = newName;
    S.saveState(state);
    renderCardCategoryChips();
    renderAll();
    showToast(`Categoría renombrada a "${newName}"`);
  }

  function renderCardCategoryChips() {
    const chips = $('card-category-chips');
    if (!chips) return;
    const cats = Cards.getCategories(state);
    chips.innerHTML = cats
      .map(
        (cat, idx) =>
          `<span class="chip" style="border-left:3px solid ${cat.color}"><button type="button" data-rename-cat-idx="${idx}" title="Clic para renombrar" style="background:none;border:0;color:inherit;font:inherit;padding:0;cursor:pointer;">${escapeHtml(cat.name)}</button><button type="button" data-del-cat-idx="${idx}" title="Quitar categoría">&times;</button></span>`
      )
      .join('');
  }

  function updateCategorySelects() {
    // Refresh category filter dropdown and tx table
    if (activeView === 'tarjetas') renderTarjetasView();
  }

  // ==================== CRUD ACTIONS ====================
  function addIncome(description, amount) {
    const desc = String(description || '').trim();
    const val = Number(amount);
    if (!desc || !Number.isFinite(val) || val <= 0) return false;
    state.incomes.unshift({
      id: S.uid('inc'),
      description: desc,
      amount: Math.round(val * 100) / 100,
      date: S.getTodayISO() // Siempre fecha del día, no seleccionable
    });
    S.saveState(state);
    renderAll();
    showToast(`Ingreso "${desc}" registrado`);
    return true;
  }

  function addFixedExpense(description, amount, dueDate, paid) {
    const desc = String(description || '').trim();
    const val = Number(amount);
    if (!desc || !Number.isFinite(val) || val <= 0 || !dueDate) return false;
    const today = S.getTodayISO();
    state.fixedExpenses.unshift({
      id: S.uid('fix'),
      description: desc,
      amount: Math.round(val * 100) / 100,
      dueDate,
      date: today, // Siempre fecha del día, no seleccionable
      paid: Boolean(paid),
      paidDate: paid ? today : null
    });
    S.saveState(state);
    renderAll();
    showToast(`Gasto fijo "${desc}" registrado`);
    return true;
  }

  function addVariableExpense(description, amount) {
    const desc = String(description || '').trim();
    const val = Number(amount);
    if (!desc || !Number.isFinite(val) || val <= 0) return false;
    state.variableExpenses.unshift({
      id: S.uid('var'),
      description: desc,
      amount: Math.round(val * 100) / 100,
      date: S.getTodayISO() // Siempre fecha del día, no seleccionable
    });
    S.saveState(state);
    renderAll();
    showToast(`Gasto variable "${desc}" registrado`);
    return true;
  }

  function toggleFixedPaid(id, markPaid) {
    const item = state.fixedExpenses.find((f) => f.id === id);
    if (!item) return;
    const prevPaid = item.paid;
    const prevPaidDate = item.paidDate;
    item.paid = Boolean(markPaid);
    item.paidDate = item.paid ? S.getTodayISO() : null;
    S.saveState(state);
    renderAll();

    if (item.paid) {
      showToast(`"${item.description}" marcado como pagado`, 'Deshacer', () => {
        item.paid = prevPaid;
        item.paidDate = prevPaidDate;
        S.saveState(state);
        renderAll();
      });
    }
  }

  function deleteMovement(type, id) {
    if (type === 'ingreso') {
      state.incomes = state.incomes.filter((x) => x.id !== id);
    } else if (type === 'fijo') {
      state.fixedExpenses = state.fixedExpenses.filter((x) => x.id !== id);
    } else if (type === 'variable') {
      state.variableExpenses = state.variableExpenses.filter((x) => x.id !== id);
    }
    S.saveState(state);
    renderAll();
    showToast('Movimiento eliminado');
  }

  function findMovement(type, id) {
    if (type === 'ingreso') return state.incomes.find((x) => x.id === id);
    if (type === 'fijo') return state.fixedExpenses.find((x) => x.id === id);
    if (type === 'variable') return state.variableExpenses.find((x) => x.id === id);
    return null;
  }

  function openEditModal(type, id) {
    const item = findMovement(type, id);
    if (!item) return;
    editingMovement = { type, id };

    const titleMap = {
      ingreso: 'Editar Ingreso',
      fijo: 'Editar Gasto Fijo',
      variable: 'Editar Gasto Variable'
    };
    $('edit-modal-title').textContent = titleMap[type] || 'Editar Movimiento';
    $('edit-reg-date').textContent = S.formatDateAR(item.date);
    $('edit-amount').value = Number(item.amount || 0).toFixed(2);

    const isFixed = type === 'fijo';
    $('edit-desc-text-wrap').classList.toggle('hidden', isFixed);
    $('edit-desc-select-wrap').classList.toggle('hidden', !isFixed);
    $('edit-due-wrap').classList.toggle('hidden', !isFixed);
    $('edit-desc-input').required = !isFixed;
    $('edit-desc-select').required = isFixed;
    $('edit-due-date').required = isFixed;

    if (isFixed) {
      const options = state.fixedCatalog.includes(item.description)
        ? state.fixedCatalog
        : [item.description, ...state.fixedCatalog];
      $('edit-desc-select').innerHTML = options
        .map((opt) => `<option value="${escapeHtml(opt)}">${escapeHtml(opt)}</option>`)
        .join('');
      $('edit-desc-select').value = item.description;
      $('edit-due-date').value = item.dueDate || item.date || S.getTodayISO();
    } else {
      $('edit-desc-input').value = item.description;
    }

    $('edit-modal').classList.remove('hidden');
    $('edit-amount').focus();
    $('edit-amount').select();
  }

  function closeEditModal() {
    editingMovement = null;
    $('edit-modal').classList.add('hidden');
  }

  // ==================== RENDER: DASHBOARD ====================
  function renderDashboard() {
    const summary = S.getMonthSummary(state, selectedMonth);
    const pendingDue = S.getPendingDueExpenses(state);
    const overdueItems = pendingDue.filter((x) => x.isOverdue || x.isDueToday);
    const upcomingItems = pendingDue.filter((x) => !x.isOverdue && !x.isDueToday);
    const dueTotal = pendingDue.reduce((s, x) => s + Number(x.amount || 0), 0);

    // KPI Cards
    $('kpi-income').textContent = S.formatMoney(summary.totalIncome);
    $('kpi-income-count').textContent = `${summary.incomes.length} movimiento${summary.incomes.length === 1 ? '' : 's'}`;

    $('kpi-expense').textContent = S.formatMoney(summary.totalExpense);
    $('kpi-expense-breakdown').textContent = `Fijos: ${S.formatMoney(summary.totalFixed)} · Variables: ${S.formatMoney(
      summary.totalVariable
    )}`;

    $('kpi-balance').textContent = S.formatMoney(summary.balance);
    $('kpi-balance').className = `kpi-value ${summary.balance >= 0 ? 'text-success' : 'text-danger'}`;
    const balBadge = $('kpi-balance-badge');
    balBadge.textContent = summary.balance >= 0 ? 'Positivo' : 'Déficit';
    balBadge.className = `kpi-pill ${summary.balance >= 0 ? 'pill-green' : 'pill-red'}`;
    $('kpi-savings-rate').textContent = `Tasa de ahorro: ${summary.savingsRate}%`;

    $('kpi-due-total').textContent = S.formatMoney(dueTotal);
    const overdueCount = pendingDue.filter((x) => x.isOverdue).length;
    const dueTodayCount = pendingDue.filter((x) => x.isDueToday).length;
    const redCount = overdueCount + dueTodayCount;
    $('kpi-due-summary').textContent = `${overdueCount} vencido${overdueCount === 1 ? '' : 's'} · ${
      upcomingItems.length + dueTodayCount
    } por vencer`;

    const dueCard = $('kpi-due-card');
    const overduePill = $('kpi-overdue-pill');
    dueCard.classList.toggle('has-overdue', redCount > 0);
    overduePill.classList.toggle('hidden', redCount === 0);
    if (redCount > 0) {
      overduePill.textContent = `${redCount} urgente${redCount === 1 ? '' : 's'}`;
    }

    // Nav badges
    const navBadge = $('nav-overdue-badge');
    const mobDot = $('mobile-overdue-dot');
    navBadge.classList.toggle('hidden', redCount === 0);
    navBadge.textContent = String(redCount);
    mobDot.classList.toggle('hidden', redCount === 0);

    // Due Counters & List
    $('badge-vencidos').textContent = `${overdueCount} vencido${overdueCount === 1 ? '' : 's'}`;
    $('badge-proximos').textContent = `${upcomingItems.length + dueTodayCount} próximo${
      upcomingItems.length + dueTodayCount === 1 ? '' : 's'
    }`;

    const dueListEl = $('due-list');
    if (!pendingDue.length) {
      dueListEl.innerHTML =
        '<div class="empty-state">No tenés gastos fijos pendientes de pago. ¡Todo al día!</div>';
    } else {
      dueListEl.innerHTML = pendingDue
        .map((item) => {
          let rowClass = 'due-item';
          let badgeHtml = `<span class="badge badge-blue">En ${item.daysRemaining} días</span>`;
          if (item.isOverdue) {
            rowClass += ' is-overdue';
            const d = Math.abs(item.daysRemaining);
            badgeHtml = `<span class="badge badge-red">VENCIDO hace ${d} día${d === 1 ? '' : 's'}</span>`;
          } else if (item.isDueToday) {
            rowClass += ' is-overdue';
            badgeHtml = '<span class="badge badge-red">VENCE HOY</span>';
          } else if (item.isSoon) {
            rowClass += ' is-soon';
            badgeHtml = `<span class="badge badge-amber">Vence en ${item.daysRemaining} día${
              item.daysRemaining === 1 ? '' : 's'
            }</span>`;
          }

          return `
            <div class="${rowClass}">
              <div class="due-left">
                <button type="button" class="due-check" data-pay-id="${escapeHtml(
                  item.id
                )}" title="Marcar como pagado" aria-label="Marcar ${escapeHtml(item.description)} como pagado">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>
                </button>
                <div class="due-info">
                  <div class="due-title">${escapeHtml(item.description)}</div>
                  <div class="due-meta">
                    <span>Vence: <strong>${S.formatDateAR(item.dueDate)}</strong></span>
                    ${badgeHtml}
                  </div>
                </div>
              </div>
              <div class="due-right">
                <span class="due-amount">${S.formatMoney(item.amount)}</span>
                <button type="button" class="btn-icon-edit" data-edit-type="fijo" data-edit-id="${escapeHtml(
                  item.id
                )}" title="Editar">${EDIT_ICON_SVG}</button>
                <button type="button" class="btn-pay" data-pay-id="${escapeHtml(item.id)}">Marcar pagado</button>
              </div>
            </div>
          `;
        })
        .join('');
    }

    // Monthly Metrics List
    $('stats-month-label').textContent = S.formatMonthLabel(selectedMonth);
    const [yr, mo] = selectedMonth.split('-').map(Number);
    const daysInMonth = new Date(yr, mo, 0).getDate();
    const avgDailyVar = summary.totalVariable / daysInMonth;

    const allExpensesMonth = [
      ...summary.fixed.map((f) => ({ desc: f.description, amount: Number(f.amount || 0) })),
      ...summary.variables.map((v) => ({ desc: v.description, amount: Number(v.amount || 0) }))
    ].sort((a, b) => b.amount - a.amount);
    const topExpense = allExpensesMonth[0];

    const fixedPaidPct = summary.totalFixed > 0 ? Math.round((summary.fixedPaid / summary.totalFixed) * 100) : 100;
    const cardTxsMonth = Cards.getFilteredCardTransactions(state, selectedMonth, 'ALL');
    const cardMonthTotal = cardTxsMonth.reduce((s, t) => s + Number(t.amount || 0), 0);

    $('monthly-metrics-list').innerHTML = `
      <div class="metric-row">
        <span>Promedio diario (Gastos Variables)</span>
        <strong>${S.formatMoney(avgDailyVar)} / día</strong>
      </div>
      <div class="metric-row">
        <span>Mayor gasto del mes</span>
        <strong>${topExpense ? `${escapeHtml(topExpense.desc)} (${S.formatMoney(topExpense.amount)})` : 'Sin gastos'}</strong>
      </div>
      <div class="metric-row">
        <span>Cumplimiento de Gastos Fijos</span>
        <strong>${fixedPaidPct}% pagado (${S.formatMoney(summary.fixedPaid)})</strong>
      </div>
      <div class="metric-row">
        <span>Resumen de Tarjetas (${S.formatMonthLabel(selectedMonth)})</span>
        <strong>${cardMonthTotal > 0 ? S.formatMoney(cardMonthTotal) : 'Sin resumen cargado'}</strong>
      </div>
    `;

    renderDashboardCharts(summary);
    renderDashboardCardSummary();
  }

  function renderDashboardCharts(summary) {
    const months = [];
    for (let i = -5; i <= 0; i++) {
      months.push(S.shiftMonth(selectedMonth, i));
    }
    const labels = months.map((m) => S.formatMonthLabel(m));
    const summaries = months.map((m) => S.getMonthSummary(state, m));

    const barSeries = [
      { label: 'Ingresos', color: '#10b981', values: summaries.map((s) => s.totalIncome) },
      { label: 'Egresos', color: '#ef4444', values: summaries.map((s) => s.totalExpense) }
    ];
    C.drawGroupedBarChart($('chart-monthly-bar'), labels, barSeries);
    C.renderLegend($('legend-monthly-bar'), barSeries);

    const donutSlices = [
      { label: 'Fijos pagados', value: summary.fixedPaid, color: '#2563eb' },
      { label: 'Fijos pendientes', value: summary.fixedPending, color: '#ef4444' },
      { label: 'Variables', value: summary.totalVariable, color: '#f59e0b' }
    ];
    C.drawDonutChart($('chart-expense-donut'), donutSlices, 'Egresos');
    C.renderLegend(
      $('legend-expense-donut'),
      donutSlices.map((s) => ({ label: `${s.label}: ${S.formatMoney(s.value)}`, color: s.color }))
    );

    C.drawLineChart(
      $('chart-balance-line'),
      labels,
      summaries.map((s) => s.balance),
      '#2563eb'
    );
  }

  // ==================== RENDER: DASHBOARD CARD SUMMARY ====================
  function renderDashboardCardSummary() {
    const months = Cards.getAvailableCardMonths(state);
    const monthSel = $('dash-card-month');
    const brandSel = $('dash-card-brand');
    if (!monthSel || !brandSel) return;

    // Populate month selector
    if (!months.length) {
      monthSel.innerHTML = '<option value="">Sin resúmenes cargados</option>';
      dashCardMonth = '';
    } else {
      if (!dashCardMonth || !months.includes(dashCardMonth)) {
        dashCardMonth = months[months.length - 1];
      }
      monthSel.innerHTML = months
        .slice()
        .reverse()
        .map((m) => `<option value="${m}">${S.formatMonthLabel(m)}</option>`)
        .join('');
      monthSel.value = dashCardMonth;
    }

    // Populate brand selector
    const brands = Array.from(new Set(state.cardStatements.map((s) => s.cardName)));
    brandSel.innerHTML =
      '<option value="ALL">Todas las tarjetas</option>' +
      brands.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('');
    if (dashCardBrand !== 'ALL' && !brands.includes(dashCardBrand)) dashCardBrand = 'ALL';
    brandSel.value = dashCardBrand;

    // Get transactions
    const curTxs = dashCardMonth
      ? Cards.getFilteredCardTransactions(state, dashCardMonth, dashCardBrand)
      : [];
    const cats = Cards.getCategories(state);
    const curSummary = Cards.summarizeByCategory(curTxs, cats);

    // Prev month for MoM
    let prevMonth = dashCardMonth ? S.shiftMonth(dashCardMonth, -1) : '';
    let prevTxs = prevMonth ? Cards.getFilteredCardTransactions(state, prevMonth, dashCardBrand) : [];
    if (dashCardMonth && !prevTxs.length) {
      const earlier = months.filter((m) => m < dashCardMonth);
      if (earlier.length) {
        prevMonth = earlier[earlier.length - 1];
        prevTxs = Cards.getFilteredCardTransactions(state, prevMonth, dashCardBrand);
      }
    }
    const prevSummary = Cards.summarizeByCategory(prevTxs, cats);

    // KPI strip
    $('dash-card-total').textContent = S.formatMoney(curSummary.grandTotal);
    $('dash-card-count').textContent = String(curTxs.length);
    const momEl = $('dash-card-mom');
    if (!dashCardMonth || !prevTxs.length) {
      momEl.textContent = 'Sin mes previo';
      momEl.className = '';
    } else {
      const diff = curSummary.grandTotal - prevSummary.grandTotal;
      const pct = prevSummary.grandTotal > 0 ? Math.round((diff / prevSummary.grandTotal) * 100) : 0;
      momEl.textContent = `${diff >= 0 ? '+' : ''}${S.formatMoney(diff)} (${pct >= 0 ? '+' : ''}${pct}%)`;
      momEl.className = diff > 0 ? 'text-danger' : 'text-success';
    }

    // Donut
    C.drawDonutChart(
      $('chart-dash-card-donut'),
      curSummary.list.map((x) => ({ label: x.category, value: x.total, color: x.color })),
      'Tarjetas'
    );

    // Category bars
    const catListEl = $('dash-card-category-list');
    if (!curSummary.list.length) {
      catListEl.innerHTML = '<div class="empty-state">Subí un resumen de tarjeta para ver las categorías aquí.</div>';
    } else {
      catListEl.innerHTML = curSummary.list
        .map(
          (item) => `
          <div class="cat-bar-item">
            <div class="cat-bar-top">
              <span><strong>${escapeHtml(item.category)}</strong> (${item.count})</span>
              <span class="tabular">${S.formatMoney(item.total)} · ${item.percent.toFixed(1)}%</span>
            </div>
            <div class="cat-bar-track">
              <div class="cat-bar-fill" style="width:${Math.max(3, item.percent)}%;background:${item.color}"></div>
            </div>
          </div>
        `
        )
        .join('');
    }
  }

  // ==================== RENDER: INGRESOS & EGRESOS ====================
  function renderIngresosView() {
    const summary = S.getMonthSummary(state, selectedMonth);
    $('ingresos-list-sub').textContent = `Total en ${S.formatMonthLabel(selectedMonth)}: ${S.formatMoney(
      summary.totalIncome
    )}`;

    const container = $('ingresos-list');
    if (!summary.incomes.length) {
      container.innerHTML = `<div class="empty-state">No hay ingresos cargados en ${S.formatMonthLabel(selectedMonth)}.</div>`;
      return;
    }

    container.innerHTML = summary.incomes
      .map(
        (item) => `
        <div class="entry-row">
          <div class="entry-main">
            <div class="entry-title">${escapeHtml(item.description)}</div>
            <div class="entry-sub"><span>Fecha registro: ${S.formatDateAR(item.date)}</span></div>
          </div>
          <div class="entry-actions">
            <span class="entry-amount text-success">+ ${S.formatMoney(item.amount)}</span>
            <button type="button" class="btn-icon-edit" data-edit-type="ingreso" data-edit-id="${escapeHtml(
              item.id
            )}" title="Editar">${EDIT_ICON_SVG}</button>
            <button type="button" class="btn-icon-del" data-del-type="ingreso" data-del-id="${escapeHtml(
              item.id
            )}" title="Eliminar">&times;</button>
          </div>
        </div>
      `
      )
      .join('');
  }

  function renderEgresosView() {
    const summary = S.getMonthSummary(state, selectedMonth);
    const today = S.getTodayISO();

    // Fijos
    const paidCount = summary.fixed.filter((f) => f.paid).length;
    const pendCount = summary.fixed.length - paidCount;
    $('fijos-list-sub').textContent = `${pendCount} pendientes · ${paidCount} pagados (${S.formatMonthLabel(
      selectedMonth
    )})`;

    const fijosContainer = $('fijos-list');
    if (!summary.fixed.length) {
      fijosContainer.innerHTML = `<div class="empty-state">No hay gastos fijos en ${S.formatMonthLabel(selectedMonth)}.</div>`;
    } else {
      const sorted = summary.fixed.slice().sort((a, b) => Number(a.paid) - Number(b.paid));
      fijosContainer.innerHTML = sorted
        .map((f) => {
          const diff = S.getDaysDiff(today, f.dueDate || today);
          const isOverdue = !f.paid && diff < 0;
          let statusBadge = '<span class="badge badge-green">Pagado</span>';
          if (!f.paid) {
            if (diff < 0) statusBadge = `<span class="badge badge-red">VENCIDO</span>`;
            else if (diff === 0) statusBadge = `<span class="badge badge-red">VENCE HOY</span>`;
            else if (diff <= 5) statusBadge = `<span class="badge badge-amber">Próximo (${diff}d)</span>`;
            else statusBadge = `<span class="badge badge-blue">Pendiente</span>`;
          }

          return `
            <div class="entry-row ${isOverdue ? 'is-overdue' : ''}">
              <div class="entry-main">
                <div class="entry-title">${escapeHtml(f.description)}</div>
                <div class="entry-sub">
                  <span>Cargado: ${S.formatDateAR(f.date)}</span>
                  <span>Vence: <strong>${S.formatDateAR(f.dueDate)}</strong></span>
                  ${statusBadge}
                </div>
              </div>
              <div class="entry-actions">
                <span class="entry-amount ${isOverdue ? 'text-danger' : ''}">${S.formatMoney(f.amount)}</span>
                <button type="button" class="btn btn-outline btn-sm" data-toggle-paid="${escapeHtml(
                  f.id
                )}" data-next-paid="${!f.paid}">${f.paid ? 'Reabrir' : 'Pagar'}</button>
                <button type="button" class="btn-icon-edit" data-edit-type="fijo" data-edit-id="${escapeHtml(
                  f.id
                )}" title="Editar">${EDIT_ICON_SVG}</button>
                <button type="button" class="btn-icon-del" data-del-type="fijo" data-del-id="${escapeHtml(
                  f.id
                )}" title="Eliminar">&times;</button>
              </div>
            </div>
          `;
        })
        .join('');
    }

    // Variables
    $('variables-list-sub').textContent = `Total en ${S.formatMonthLabel(selectedMonth)}: ${S.formatMoney(
      summary.totalVariable
    )}`;
    const varContainer = $('variables-list');
    if (!summary.variables.length) {
      varContainer.innerHTML = `<div class="empty-state">No hay gastos variables en ${S.formatMonthLabel(
        selectedMonth
      )}.</div>`;
    } else {
      varContainer.innerHTML = summary.variables
        .map(
          (v) => `
          <div class="entry-row">
            <div class="entry-main">
              <div class="entry-title">${escapeHtml(v.description)}</div>
              <div class="entry-sub"><span>Fecha registro: ${S.formatDateAR(v.date)}</span></div>
            </div>
            <div class="entry-actions">
              <span class="entry-amount">- ${S.formatMoney(v.amount)}</span>
              <button type="button" class="btn-icon-edit" data-edit-type="variable" data-edit-id="${escapeHtml(
                v.id
              )}" title="Editar">${EDIT_ICON_SVG}</button>
              <button type="button" class="btn-icon-del" data-del-type="variable" data-del-id="${escapeHtml(
                v.id
              )}" title="Eliminar">&times;</button>
            </div>
          </div>
        `
        )
        .join('');
    }
  }

  // ==================== RENDER: TARJETAS ====================
  function renderTarjetasView() {
    const months = Cards.getAvailableCardMonths(state);
    const monthSelect = $('card-analysis-month');
    const brandSelect = $('card-analysis-brand');
    const catFilterSelect = $('card-tx-cat-filter');

    // Populate month selector
    if (!months.length) {
      monthSelect.innerHTML = `<option value="">Sin resúmenes</option>`;
      selectedCardMonth = '';
    } else {
      if (!selectedCardMonth || !months.includes(selectedCardMonth)) {
        selectedCardMonth = months[months.length - 1];
      }
      monthSelect.innerHTML = months
        .slice()
        .reverse()
        .map((m) => `<option value="${m}">${S.formatMonthLabel(m)}</option>`)
        .join('');
      monthSelect.value = selectedCardMonth;
    }

    // Populate brands
    const brands = Array.from(new Set(state.cardStatements.map((s) => s.cardName)));
    brandSelect.innerHTML =
      '<option value="ALL">Todas las tarjetas</option>' +
      brands.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('');
    if (selectedCardBrand !== 'ALL' && !brands.includes(selectedCardBrand)) {
      selectedCardBrand = 'ALL';
    }
    brandSelect.value = selectedCardBrand;

    // Populate category filter
    const cats = Cards.getCategories(state);
    catFilterSelect.innerHTML =
      '<option value="ALL">Todas las categorías</option>' +
      cats.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('');
    if (selectedCardCatFilter !== 'ALL' && !cats.some((c) => c.name === selectedCardCatFilter)) {
      selectedCardCatFilter = 'ALL';
    }
    catFilterSelect.value = selectedCardCatFilter;

    // Compute current and previous month transactions
    const curTxs = selectedCardMonth
      ? Cards.getFilteredCardTransactions(state, selectedCardMonth, selectedCardBrand)
      : [];
    const curSummary = Cards.summarizeByCategory(curTxs, cats);

    // Determine comparison month (previous calendar month or nearest earlier loaded month)
    let prevMonth = selectedCardMonth ? S.shiftMonth(selectedCardMonth, -1) : '';
    let prevTxs = prevMonth ? Cards.getFilteredCardTransactions(state, prevMonth, selectedCardBrand) : [];
    if (selectedCardMonth && !prevTxs.length) {
      const earlier = months.filter((m) => m < selectedCardMonth);
      if (earlier.length) {
        prevMonth = earlier[earlier.length - 1];
        prevTxs = Cards.getFilteredCardTransactions(state, prevMonth, selectedCardBrand);
      }
    }
    const prevSummary = Cards.summarizeByCategory(prevTxs, cats);

    // KPI strip
    $('card-total-month').textContent = S.formatMoney(curSummary.grandTotal);
    $('card-tx-count').textContent = String(curTxs.length);
    const diffEl = $('card-mom-diff');
    if (!selectedCardMonth || !prevTxs.length) {
      diffEl.textContent = 'Sin mes previo';
      diffEl.className = '';
    } else {
      const diff = curSummary.grandTotal - prevSummary.grandTotal;
      const pct = prevSummary.grandTotal > 0 ? Math.round((diff / prevSummary.grandTotal) * 100) : 0;
      diffEl.textContent = `${diff >= 0 ? '+' : ''}${S.formatMoney(diff)} (${pct >= 0 ? '+' : ''}${pct}%)`;
      diffEl.className = diff > 0 ? 'text-danger' : 'text-success';
    }

    // Category bars
    const catListEl = $('card-category-list');
    if (!curSummary.list.length) {
      catListEl.innerHTML = '<div class="empty-state">Subí un resumen CSV, TXT o PDF para ver las categorías.</div>';
    } else {
      catListEl.innerHTML = curSummary.list
        .map(
          (item) => `
          <div class="cat-bar-item">
            <div class="cat-bar-top">
              <span><strong>${escapeHtml(item.category)}</strong> (${item.count})</span>
              <span class="tabular">${S.formatMoney(item.total)} · ${item.percent.toFixed(1)}%</span>
            </div>
            <div class="cat-bar-track">
              <div class="cat-bar-fill" style="width:${Math.max(3, item.percent)}%;background:${item.color}"></div>
            </div>
          </div>
        `
        )
        .join('');
    }

    // Charts
    C.drawDonutChart(
      $('chart-card-categories'),
      curSummary.list.map((x) => ({ label: x.category, value: x.total, color: x.color })),
      'Tarjetas'
    );

    const compSub = prevMonth && prevTxs.length
      ? `${S.formatMonthLabel(selectedCardMonth)} vs. ${S.formatMonthLabel(prevMonth)}`
      : 'Cargá más de un mes para comparar';
    $('card-comp-sub').textContent = compSub;

    const compCats = cats.filter(
      (c) => (curSummary.map.get(c.name)?.total || 0) > 0 || (prevSummary.map.get(c.name)?.total || 0) > 0
    );
    const compLabels = compCats.map((c) => c.name.split(' ')[0]);
    const compSeries = [
      {
        label: prevMonth ? S.formatMonthLabel(prevMonth) : 'Mes anterior',
        color: '#94a3b8',
        values: compCats.map((c) => prevSummary.map.get(c.name)?.total || 0)
      },
      {
        label: selectedCardMonth ? S.formatMonthLabel(selectedCardMonth) : 'Mes actual',
        color: '#2563eb',
        values: compCats.map((c) => curSummary.map.get(c.name)?.total || 0)
      }
    ];
    C.drawGroupedBarChart($('chart-card-comparison'), compLabels, compSeries);
    C.renderLegend($('legend-card-comparison'), compSeries);

    // Trend across all uploaded months
    const trendLabels = months.map((m) => S.formatMonthLabel(m));
    const trendValues = months.map((m) =>
      Cards.getFilteredCardTransactions(state, m, selectedCardBrand).reduce((s, t) => s + Number(t.amount || 0), 0)
    );
    C.drawLineChart($('chart-card-trend'), trendLabels, trendValues, '#8b5cf6');

    // Comparison Table
    const compTbody = $('card-comparison-tbody');
    if (!compCats.length) {
      compTbody.innerHTML = '<tr><td colspan="5" class="muted">Sin datos de tarjetas para comparar.</td></tr>';
    } else {
      compTbody.innerHTML = compCats
        .map((c) => {
          const curVal = curSummary.map.get(c.name)?.total || 0;
          const prevVal = prevSummary.map.get(c.name)?.total || 0;
          const diff = curVal - prevVal;
          const pct = prevVal > 0 ? ((diff / prevVal) * 100).toFixed(1) + '%' : curVal > 0 ? 'Nuevo' : '0%';
          const cls = diff > 0 ? 'text-danger' : diff < 0 ? 'text-success' : '';
          return `
            <tr>
              <td><span class="legend-swatch" style="display:inline-block;margin-right:6px;background:${c.color}"></span>${escapeHtml(
                c.name
              )}</td>
              <td class="text-right tabular">${S.formatMoney(prevVal)}</td>
              <td class="text-right tabular"><strong>${S.formatMoney(curVal)}</strong></td>
              <td class="text-right tabular ${cls}">${diff >= 0 ? '+' : ''}${S.formatMoney(diff)}</td>
              <td class="text-right tabular ${cls}">${pct}</td>
            </tr>
          `;
        })
        .join('');
    }

    // Editable Transactions Table
    const txTbody = $('card-tx-tbody');
    const filteredTxs = curTxs.filter(
      (tx) => selectedCardCatFilter === 'ALL' || tx.category === selectedCardCatFilter
    );
    if (!filteredTxs.length) {
      txTbody.innerHTML = '<tr><td colspan="6" class="muted">No hay consumos para mostrar.</td></tr>';
    } else {
      txTbody.innerHTML = filteredTxs
        .map((tx) => {
          const txCats = cats.some((c) => c.name === tx.category)
            ? cats
            : [...cats, { name: tx.category || 'Otros', color: '#94a3b8' }];
          const opts = txCats.map(
            (c) => `<option value="${escapeHtml(c.name)}" ${c.name === tx.category ? 'selected' : ''}>${escapeHtml(
              c.name
            )}</option>`
          ).join('');
          return `
            <tr>
              <td>${S.formatDateAR(tx.date)}</td>
              <td>${escapeHtml(tx.description)}</td>
              <td>${escapeHtml(tx.cardName)}</td>
              <td>
                <select class="select-sm" data-recat-st="${escapeHtml(tx.statementId)}" data-recat-tx="${escapeHtml(
            tx.id
          )}">${opts}</select>
              </td>
              <td class="text-right tabular">
                <input type="number" step="0.01" min="0.01" class="preview-amount-input" value="${Number(
                  tx.amount
                ).toFixed(2)}" data-edit-tx-st="${escapeHtml(tx.statementId)}" data-edit-tx-id="${escapeHtml(
            tx.id
          )}" aria-label="Editar monto" />
              </td>
              <td class="text-right">
                <button type="button" class="btn-icon-del" style="display:inline-grid" data-del-tx-st="${escapeHtml(
                  tx.statementId
                )}" data-del-tx-id="${escapeHtml(tx.id)}" title="Quitar consumo">&times;</button>
              </td>
            </tr>
          `;
        })
        .join('');
    }

    // Saved Statements List
    const savedEl = $('saved-statements-list');
    if (!state.cardStatements.length) {
      savedEl.innerHTML = '<div class="empty-state">Todavía no subiste resúmenes de tarjetas.</div>';
    } else {
      savedEl.innerHTML = state.cardStatements
        .slice()
        .sort((a, b) => b.monthKey.localeCompare(a.monthKey))
        .map((st) => {
          const total = st.transactions.reduce((s, t) => s + Number(t.amount || 0), 0);
          return `
            <div class="entry-row">
              <div class="entry-main">
                <div class="entry-title">${escapeHtml(st.cardName)} · ${S.formatMonthLabel(st.monthKey)}</div>
                <div class="entry-sub">
                  <span>${escapeHtml(st.fileName || 'Resumen')}</span>
                  <span>${st.transactions.length} consumos</span>
                </div>
              </div>
              <div class="entry-actions">
                <span class="entry-amount">${S.formatMoney(total)}</span>
                <button type="button" class="btn-icon-del" data-del-statement="${escapeHtml(
                  st.id
                )}" title="Eliminar resumen">&times;</button>
              </div>
            </div>
          `;
        })
        .join('');
    }
    renderCardCategoryChips();
  }

  // ==================== RENDER: HISTORIAL ====================
  function renderHistorialView() {
    const query = ($('history-search').value || '').trim().toLowerCase();
    const typeFilter = $('history-type-filter').value;

    const unified = [
      ...state.incomes.map((i) => ({ ...i, type: 'ingreso', typeLabel: 'Ingreso' })),
      ...state.fixedExpenses.map((f) => ({ ...f, type: 'fijo', typeLabel: 'Gasto Fijo' })),
      ...state.variableExpenses.map((v) => ({ ...v, type: 'variable', typeLabel: 'Gasto Variable' }))
    ]
      .filter((item) => (typeFilter === 'ALL' || item.type === typeFilter) && (!query || item.description.toLowerCase().includes(query)))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    const tbody = $('history-tbody');
    if (!unified.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="muted">No se encontraron movimientos en el historial.</td></tr>';
      return;
    }

    const today = S.getTodayISO();
    tbody.innerHTML = unified
      .map((item) => {
        let extra = '-';
        if (item.type === 'fijo') {
          if (item.paid) {
            extra = `<span class="badge badge-green">Pagado (${S.formatDateAR(item.paidDate || item.date)})</span>`;
          } else {
            const diff = S.getDaysDiff(today, item.dueDate || today);
            extra =
              diff < 0
                ? `<span class="badge badge-red">Vencido (${S.formatDateAR(item.dueDate)})</span>`
                : `<span class="badge badge-amber">Vence ${S.formatDateAR(item.dueDate)}</span>`;
          }
        }
        const badgeType =
          item.type === 'ingreso'
            ? '<span class="badge badge-green">Ingreso</span>'
            : item.type === 'fijo'
            ? '<span class="badge badge-blue">Fijo</span>'
            : '<span class="badge badge-amber">Variable</span>';

        return `
          <tr>
            <td><strong>${S.formatDateAR(item.date)}</strong></td>
            <td>${badgeType}</td>
            <td>${escapeHtml(item.description)}</td>
            <td>${extra}</td>
            <td class="text-right tabular ${item.type === 'ingreso' ? 'text-success' : ''}">
              ${item.type === 'ingreso' ? '+' : '-'} ${S.formatMoney(item.amount)}
            </td>
            <td class="text-right">
              <button type="button" class="btn-icon-edit" style="display:inline-grid" data-edit-type="${item.type}" data-edit-id="${escapeHtml(
          item.id
        )}" title="Editar">${EDIT_ICON_SVG}</button>
              <button type="button" class="btn-icon-del" style="display:inline-grid" data-del-type="${item.type}" data-del-id="${escapeHtml(
          item.id
        )}" title="Eliminar">&times;</button>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function renderActiveCharts() {
    if (activeView === 'dashboard') {
      renderDashboardCharts(S.getMonthSummary(state, selectedMonth));
      renderDashboardCardSummary();
    } else if (activeView === 'tarjetas') {
      renderTarjetasView();
    }
  }

  function renderAll() {
    syncAutoDates();
    renderFixedCatalog();
    renderCardCatalog();
    renderCardCategoryChips();
    if (activeView === 'dashboard') renderDashboard();
    else if (activeView === 'ingresos') renderIngresosView();
    else if (activeView === 'egresos') renderEgresosView();
    else if (activeView === 'tarjetas') renderTarjetasView();
    else if (activeView === 'historial') renderHistorialView();

    // Always keep overdue badge updated across views
    const today = S.getTodayISO();
    const urgentCount = state.fixedExpenses.filter((f) => !f.paid && S.getDaysDiff(today, f.dueDate || today) <= 0).length;
    $('nav-overdue-badge').classList.toggle('hidden', urgentCount === 0);
    $('nav-overdue-badge').textContent = String(urgentCount);
    $('mobile-overdue-dot').classList.toggle('hidden', urgentCount === 0);
  }

  // ==================== CARD IMPORT FLOW ====================
  function renderPreviewTable() {
    if (!pendingCardImport) return;
    const txs = pendingCardImport.transactions;
    const total = txs.reduce((s, t) => s + Number(t.amount || 0), 0);
    $('preview-summary-text').textContent = `${txs.length} consumos listos (${pendingCardImport.cardName} · ${S.formatMonthLabel(
      pendingCardImport.monthKey
    )}) · Total: ${S.formatMoney(total)}`;

    const cats = Cards.getCategories(state);
    $('preview-tbody').innerHTML = txs
      .map((tx, idx) => {
        const txCats = cats.some((c) => c.name === tx.category)
          ? cats
          : [...cats, { name: tx.category || 'Otros', color: '#94a3b8' }];
        const catOpts = txCats.map(
          (c) => `<option value="${escapeHtml(c.name)}" ${c.name === tx.category ? 'selected' : ''}>${escapeHtml(
            c.name
          )}</option>`
        ).join('');
        return `
          <tr>
            <td>${S.formatDateAR(tx.date)}</td>
            <td>${escapeHtml(tx.description)}</td>
            <td><select class="select-sm" data-preview-cat="${idx}">${catOpts}</select></td>
            <td class="text-right tabular">
              <input type="number" step="0.01" min="0.01" class="preview-amount-input" value="${Number(
                tx.amount
              ).toFixed(2)}" data-preview-amt="${idx}" aria-label="Monto del consumo" />
            </td>
            <td class="text-right">
              <button type="button" class="btn-icon-del" style="display:inline-grid" data-preview-del="${idx}" title="Quitar fila">&times;</button>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function showCardPreview(transactions, fileName) {
    if (!transactions.length) {
      showToast('No se detectaron consumos válidos en el archivo o texto.');
      return;
    }

    const detectedMonth = transactions[0].date ? transactions[0].date.slice(0, 7) : $('card-month-input').value;
    const monthKey = $('card-month-input').value || detectedMonth || S.getCurrentMonthKey();

    pendingCardImport = {
      cardName: $('card-name-input').value || 'Tarjeta',
      monthKey,
      fileName: fileName || 'texto_pegado.txt',
      transactions
    };

    renderPreviewTable();
    $('card-import-preview').classList.remove('hidden');
  }

  async function handleCardFile(file) {
    if (!file) return;
    const fallbackMonth = $('card-month-input').value || S.getCurrentMonthKey();
    const isPdf = file.name.toLowerCase().endsWith('.pdf');
    try {
      let rawText = '';
      if (isPdf) {
        showToast('Leyendo archivo PDF...');
        rawText = await Cards.extractTextFromPDF(file);
      } else {
        rawText = await file.text();
      }
      const txs = Cards.parseStatementText(rawText, fallbackMonth, state.merchantRules, {
        isPdf,
        categories: Cards.getCategories(state)
      });
      showCardPreview(txs, file.name);
    } catch (err) {
      showToast(err.message || 'No se pudo procesar el archivo');
    }
  }

  // ==================== BACKUP & DEMO ====================
  function exportBackup() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `respaldo_gastos_${S.getTodayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Respaldo JSON descargado');
  }

  function importBackup(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (!Array.isArray(parsed.incomes) || !Array.isArray(parsed.fixedExpenses)) {
          throw new Error('Formato de respaldo inválido');
        }
        state = {
          ...S.createEmptyState(),
          ...parsed
        };
        S.saveState(state);
        renderAll();
        showToast('Datos importados correctamente');
      } catch (e) {
        showToast('El archivo seleccionado no es un respaldo válido');
      }
    };
    reader.readAsText(file);
  }

  function loadFullDemo() {
    const demo = S.buildDemoState(state);
    demo.cardStatements = Cards.buildSampleCardStatements(demo.merchantRules);
    state = demo;
    S.saveState(state);
    selectedMonth = S.getCurrentMonthKey();
    $('global-month-select').value = selectedMonth;
    selectedCardMonth = selectedMonth;
    renderAll();
    showToast('Datos de prueba cargados (incluye vencidos, próximos y 3 meses de tarjeta)');
  }

  function clearAllData() {
    if (!window.confirm('¿Seguro que querés borrar todos los ingresos, gastos y resúmenes guardados?')) return;
    const theme = state.theme;
    state = S.createEmptyState();
    state.theme = theme;
    S.saveState(state);
    pendingCardImport = null;
    $('card-import-preview').classList.add('hidden');
    renderAll();
    showToast('Todos los datos fueron borrados');
  }

  // ==================== EVENT BINDINGS ====================
  function bindEvents() {
    // Navigation (Sidebar + Mobile bottom nav)
    document.querySelectorAll('.nav-item, .bottom-nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // Global month selector
    const monthInput = $('global-month-select');
    monthInput.value = selectedMonth;
    monthInput.addEventListener('change', () => {
      if (monthInput.value) {
        selectedMonth = monthInput.value;
        renderAll();
      }
    });

    // Theme toggle
    $('btn-theme-toggle').addEventListener('click', () => {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    });

    // Mobile utility drawer
    $('btn-mobile-menu').addEventListener('click', () => $('mobile-drawer').classList.remove('hidden'));
    $('btn-close-drawer').addEventListener('click', () => $('mobile-drawer').classList.add('hidden'));
    $('mobile-drawer').addEventListener('click', (e) => {
      if (e.target === $('mobile-drawer')) $('mobile-drawer').classList.add('hidden');
    });

    // Quick Panel Tabs
    document.querySelectorAll('.quick-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const target = tab.dataset.quick;
        document.querySelectorAll('.quick-tab').forEach((t) => t.classList.remove('active'));
        document.querySelectorAll('.quick-form').forEach((f) => f.classList.remove('active'));
        tab.classList.add('active');
        $(`quick-form-${target}`).classList.add('active');
      });
    });

    // Egresos sub-tabs
    document.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = btn.dataset.egresoTab;
        document.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.egreso-panel').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        $(`panel-${t}`).classList.add('active');
      });
    });

    // Forms: Quick
    $('quick-form-ingreso').addEventListener('submit', (e) => {
      e.preventDefault();
      if (addIncome($('q-ing-desc').value, $('q-ing-val').value)) e.target.reset();
    });
    $('quick-form-variable').addEventListener('submit', (e) => {
      e.preventDefault();
      if (addVariableExpense($('q-var-desc').value, $('q-var-val').value)) e.target.reset();
    });
    $('quick-form-fijo').addEventListener('submit', (e) => {
      e.preventDefault();
      if (addFixedExpense($('q-fijo-desc').value, $('q-fijo-val').value, $('q-fijo-due').value, false)) {
        $('q-fijo-val').value = '';
      }
    });

    // Forms: Dedicated Modules
    $('form-ingreso').addEventListener('submit', (e) => {
      e.preventDefault();
      if (addIncome($('ing-desc').value, $('ing-val').value)) e.target.reset();
    });
    $('form-fijo').addEventListener('submit', (e) => {
      e.preventDefault();
      if (
        addFixedExpense(
          $('fijo-desc-select').value,
          $('fijo-val').value,
          $('fijo-due').value,
          $('fijo-already-paid').checked
        )
      ) {
        $('fijo-val').value = '';
        $('fijo-already-paid').checked = false;
      }
    });
    $('form-variable').addEventListener('submit', (e) => {
      e.preventDefault();
      if (addVariableExpense($('var-desc').value, $('var-val').value)) e.target.reset();
    });

    // Fixed Catalog add & remove
    $('btn-add-fixed-desc').addEventListener('click', () => {
      addCatalogDescription($('new-fixed-desc').value);
      $('new-fixed-desc').value = '';
    });
    $('new-fixed-desc').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addCatalogDescription($('new-fixed-desc').value);
        $('new-fixed-desc').value = '';
      }
    });
    $('fixed-catalog-chips').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-del-catalog]');
      if (!btn) return;
      const target = btn.dataset.delCatalog;
      if (state.fixedCatalog.length <= 1) {
        showToast('Debe quedar al menos una descripción en la lista');
        return;
      }
      state.fixedCatalog = state.fixedCatalog.filter((x) => x !== target);
      S.saveState(state);
      renderFixedCatalog();
    });

    // Card Catalog add & remove
    $('btn-add-card-name').addEventListener('click', () => {
      addCardCatalogItem($('new-card-name').value);
      $('new-card-name').value = '';
    });
    $('new-card-name').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addCardCatalogItem($('new-card-name').value);
        $('new-card-name').value = '';
      }
    });
    $('card-catalog-chips').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-del-card-catalog]');
      if (!btn) return;
      const target = btn.dataset.delCardCatalog;
      if (state.cardCatalog.length <= 1) {
        showToast('Debe quedar al menos una tarjeta en la lista');
        return;
      }
      state.cardCatalog = state.cardCatalog.filter((x) => x !== target);
      S.saveState(state);
      renderCardCatalog();
    });

    // Card Categories add, rename & remove
    $('btn-add-card-category').addEventListener('click', () => {
      addCardCategory($('new-card-category').value);
      $('new-card-category').value = '';
    });
    $('new-card-category').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addCardCategory($('new-card-category').value);
        $('new-card-category').value = '';
      }
    });
    $('card-category-chips').addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-del-cat-idx]');
      if (delBtn) {
        deleteCardCategory(Number(delBtn.dataset.delCatIdx));
        return;
      }
      const renameBtn = e.target.closest('[data-rename-cat-idx]');
      if (renameBtn) {
        renameCardCategory(Number(renameBtn.dataset.renameCatIdx));
      }
    });

    // Dashboard Card Summary filters
    $('dash-card-month').addEventListener('change', (e) => {
      dashCardMonth = e.target.value;
      renderDashboardCardSummary();
    });
    $('dash-card-brand').addEventListener('change', (e) => {
      dashCardBrand = e.target.value;
      renderDashboardCardSummary();
    });

    // Delegated clicks: Pay due, Toggle paid, Edit item, Delete item, Delete statement
    document.addEventListener('click', (e) => {
      const payBtn = e.target.closest('[data-pay-id]');
      if (payBtn) {
        toggleFixedPaid(payBtn.dataset.payId, true);
        return;
      }
      const toggleBtn = e.target.closest('[data-toggle-paid]');
      if (toggleBtn) {
        toggleFixedPaid(toggleBtn.dataset.togglePaid, toggleBtn.dataset.nextPaid === 'true');
        return;
      }
      const editBtn = e.target.closest('[data-edit-id]');
      if (editBtn) {
        openEditModal(editBtn.dataset.editType, editBtn.dataset.editId);
        return;
      }
      const delBtn = e.target.closest('[data-del-type]');
      if (delBtn) {
        deleteMovement(delBtn.dataset.delType, delBtn.dataset.delId);
        return;
      }
      const delStBtn = e.target.closest('[data-del-statement]');
      if (delStBtn) {
        state.cardStatements = state.cardStatements.filter((s) => s.id !== delStBtn.dataset.delStatement);
        S.saveState(state);
        renderAll();
        showToast('Resumen de tarjeta eliminado');
      }
    });

    // Edit Modal Events
    $('btn-close-edit-modal').addEventListener('click', closeEditModal);
    $('btn-cancel-edit-modal').addEventListener('click', closeEditModal);
    $('edit-modal').addEventListener('click', (e) => {
      if (e.target === $('edit-modal')) closeEditModal();
    });
    $('form-edit-movement').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!editingMovement) return;
      const item = findMovement(editingMovement.type, editingMovement.id);
      if (!item) {
        closeEditModal();
        return;
      }
      const amountVal = Number($('edit-amount').value);
      if (!Number.isFinite(amountVal) || amountVal <= 0) {
        showToast('Ingresá un valor válido mayor a 0');
        return;
      }

      if (editingMovement.type === 'fijo') {
        const desc = ($('edit-desc-select').value || '').trim();
        const due = $('edit-due-date').value;
        if (!desc || !due) return;
        item.description = desc;
        item.amount = Math.round(amountVal * 100) / 100;
        item.dueDate = due;
      } else {
        const desc = ($('edit-desc-input').value || '').trim();
        if (!desc) return;
        item.description = desc;
        item.amount = Math.round(amountVal * 100) / 100;
      }

      S.saveState(state);
      closeEditModal();
      renderAll();
      showToast('Valor y datos actualizados');
    });

    // Card statement upload & paste
    $('card-month-input').value = S.getCurrentMonthKey();

    const dropzone = $('card-dropzone');
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleCardFile(e.dataTransfer.files[0]);
      }
    });
    $('card-file-input').addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        handleCardFile(e.target.files[0]);
        e.target.value = '';
      }
    });
    $('btn-parse-paste').addEventListener('click', () => {
      const text = $('card-paste-textarea').value;
      const fallbackMonth = $('card-month-input').value || S.getCurrentMonthKey();
      const txs = Cards.parseStatementText(text, fallbackMonth, state.merchantRules, {
        categories: Cards.getCategories(state)
      });
      showCardPreview(txs, 'resumen_pegado.txt');
    });

    $('btn-cancel-import').addEventListener('click', () => {
      pendingCardImport = null;
      $('card-import-preview').classList.add('hidden');
    });
    $('btn-confirm-import').addEventListener('click', () => {
      if (!pendingCardImport) return;
      state.cardStatements.push({
        id: S.uid('st'),
        cardName: pendingCardImport.cardName,
        monthKey: pendingCardImport.monthKey,
        fileName: pendingCardImport.fileName,
        uploadedAt: S.getTodayISO(),
        transactions: pendingCardImport.transactions
      });
      S.saveState(state);
      selectedCardMonth = pendingCardImport.monthKey;
      pendingCardImport = null;
      $('card-import-preview').classList.add('hidden');
      $('card-paste-textarea').value = '';
      renderTarjetasView();
      showToast('Resumen de tarjeta guardado y categorizado');
    });

    $('btn-download-sample-csv').addEventListener('click', () => {
      const csv = Cards.generateSampleCSV($('card-month-input').value || S.getCurrentMonthKey());
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ejemplo_resumen_tarjeta.csv';
      a.click();
      URL.revokeObjectURL(url);
    });

    $('btn-load-sample-cards').addEventListener('click', () => {
      const samples = Cards.buildSampleCardStatements(state.merchantRules);
      state.cardStatements.push(...samples);
      S.saveState(state);
      selectedCardMonth = samples[samples.length - 1].monthKey;
      renderTarjetasView();
      showToast('3 meses de resúmenes de ejemplo cargados');
    });

    // Card filters & recategorization
    $('card-analysis-month').addEventListener('change', (e) => {
      selectedCardMonth = e.target.value;
      renderTarjetasView();
    });
    $('card-analysis-brand').addEventListener('change', (e) => {
      selectedCardBrand = e.target.value;
      renderTarjetasView();
    });
    $('card-tx-cat-filter').addEventListener('change', (e) => {
      selectedCardCatFilter = e.target.value;
      renderTarjetasView();
    });
    $('preview-tbody').addEventListener('change', (e) => {
      if (!pendingCardImport) return;
      const catSel = e.target.closest('[data-preview-cat]');
      if (catSel) {
        const idx = Number(catSel.dataset.previewCat);
        if (pendingCardImport.transactions[idx]) {
          pendingCardImport.transactions[idx].category = catSel.value;
        }
        return;
      }
      const amtInp = e.target.closest('[data-preview-amt]');
      if (amtInp) {
        const idx = Number(amtInp.dataset.previewAmt);
        const val = Number(amtInp.value);
        if (pendingCardImport.transactions[idx] && Number.isFinite(val) && val > 0) {
          pendingCardImport.transactions[idx].amount = Math.round(val * 100) / 100;
          const total = pendingCardImport.transactions.reduce((s, t) => s + Number(t.amount || 0), 0);
          $('preview-summary-text').textContent = `${pendingCardImport.transactions.length} consumos listos (${pendingCardImport.cardName} · ${S.formatMonthLabel(
            pendingCardImport.monthKey
          )}) · Total: ${S.formatMoney(total)}`;
        }
      }
    });

    $('preview-tbody').addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-preview-del]');
      if (!delBtn || !pendingCardImport) return;
      const idx = Number(delBtn.dataset.previewDel);
      pendingCardImport.transactions.splice(idx, 1);
      if (!pendingCardImport.transactions.length) {
        pendingCardImport = null;
        $('card-import-preview').classList.add('hidden');
        showToast('Se quitaron todas las filas de la vista previa');
      } else {
        renderPreviewTable();
      }
    });

    $('card-tx-tbody').addEventListener('change', (e) => {
      const sel = e.target.closest('[data-recat-tx]');
      if (sel) {
        const st = state.cardStatements.find((s) => s.id === sel.dataset.recatSt);
        if (!st) return;
        const tx = st.transactions.find((t) => t.id === sel.dataset.recatTx);
        if (!tx) return;
        tx.category = sel.value;
        const keyword = tx.description.split(/\s+/).slice(0, 2).join(' ').toLowerCase();
        if (keyword.length >= 3) state.merchantRules[keyword] = sel.value;
        S.saveState(state);
        renderTarjetasView();
        showToast('Categoría actualizada y recordada para futuros resúmenes');
        return;
      }
      const amtInp = e.target.closest('[data-edit-tx-id]');
      if (amtInp) {
        const st = state.cardStatements.find((s) => s.id === amtInp.dataset.editTxSt);
        if (!st) return;
        const tx = st.transactions.find((t) => t.id === amtInp.dataset.editTxId);
        const val = Number(amtInp.value);
        if (!tx || !Number.isFinite(val) || val <= 0) return;
        tx.amount = Math.round(val * 100) / 100;
        S.saveState(state);
        renderTarjetasView();
        showToast('Monto actualizado');
      }
    });

    $('card-tx-tbody').addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-del-tx-id]');
      if (!delBtn) return;
      const st = state.cardStatements.find((s) => s.id === delBtn.dataset.delTxSt);
      if (!st) return;
      st.transactions = st.transactions.filter((t) => t.id !== delBtn.dataset.delTxId);
      S.saveState(state);
      renderTarjetasView();
      showToast('Consumo quitado del resumen');
    });

    // History filters
    $('history-search').addEventListener('input', renderHistorialView);
    $('history-type-filter').addEventListener('change', renderHistorialView);

    // Demo, export, import, clear (desktop & mobile)
    $('btn-demo-data').addEventListener('click', loadFullDemo);
    $('btn-demo-data-mobile').addEventListener('click', () => {
      $('mobile-drawer').classList.add('hidden');
      loadFullDemo();
    });
    $('btn-export-json').addEventListener('click', exportBackup);
    $('btn-export-json-mobile').addEventListener('click', () => {
      $('mobile-drawer').classList.add('hidden');
      exportBackup();
    });
    $('input-import-json').addEventListener('change', (e) => {
      importBackup(e.target.files[0]);
      e.target.value = '';
    });
    $('input-import-json-mobile').addEventListener('change', (e) => {
      $('mobile-drawer').classList.add('hidden');
      importBackup(e.target.files[0]);
      e.target.value = '';
    });
    $('btn-clear-data').addEventListener('click', clearAllData);
    $('btn-clear-data-mobile').addEventListener('click', () => {
      $('mobile-drawer').classList.add('hidden');
      clearAllData();
    });

    // Resize chart redraw
    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(renderActiveCharts, 140);
    });

    // Cloud Sync Modal & Actions
    $('btn-cloud-sync').addEventListener('click', openSyncModal);
    $('btn-cloud-sync-sidebar').addEventListener('click', openSyncModal);
    $('btn-cloud-sync-mobile').addEventListener('click', () => {
      $('mobile-drawer').classList.add('hidden');
      openSyncModal();
    });
    $('btn-close-sync-modal').addEventListener('click', closeSyncModal);
    $('sync-modal').addEventListener('click', (e) => {
      if (e.target === $('sync-modal')) closeSyncModal();
    });
    $('btn-generate-sync-key').addEventListener('click', () => {
      $('sync-key-input').value = S.generateSyncKey();
    });
    $('form-cloud-sync').addEventListener('submit', async (e) => {
      e.preventDefault();
      const key = ($('sync-key-input').value || '').trim();
      const apiBase = ($('sync-api-url-input').value || '').trim();
      await connectAndSyncCloud(key, apiBase);
    });
    $('btn-sync-now').addEventListener('click', async () => {
      await syncNowManual();
    });
    $('btn-copy-sync-link').addEventListener('click', copyMobileSyncLink);
    $('btn-sync-disconnect').addEventListener('click', disconnectCloudSync);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && syncConfig.enabled && !syncInFlight) {
        if (Date.now() - lastPullAt > 5000) {
          pullFromCloud(true);
        }
      }
    });
  }

  // ==================== CLOUD SYNC ====================
  function updateSyncStatusUI() {
    const pill = $('btn-cloud-sync');
    const label = $('sync-status-label');
    if (pill && label) {
      pill.classList.remove('is-synced', 'is-syncing', 'is-error');
      if (!syncConfig.enabled) {
        label.textContent = 'Solo local';
      } else if (syncRuntimeStatus === 'syncing') {
        pill.classList.add('is-syncing');
        label.textContent = 'Sincronizando...';
      } else if (syncRuntimeStatus === 'error') {
        pill.classList.add('is-error');
        label.textContent = 'Error nube';
      } else {
        pill.classList.add('is-synced');
        label.textContent = 'Nube activa';
      }
    }

    const modalState = $('sync-modal-state-text');
    const modalTime = $('sync-modal-time-text');
    if (modalState && modalTime) {
      if (!syncConfig.enabled) {
        modalState.textContent = 'Estado: Solo local (sin sincronizar)';
        modalTime.textContent = '-';
      } else if (syncRuntimeStatus === 'error') {
        modalState.textContent = 'Estado: Sin conexión (guardado local activo)';
        modalTime.textContent = syncConfig.lastSyncedAt
          ? new Date(syncConfig.lastSyncedAt).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })
          : '-';
      } else {
        modalState.textContent = `Estado: Conectado (v${syncConfig.lastVersion || 0})`;
        modalTime.textContent = syncConfig.lastSyncedAt
          ? new Date(syncConfig.lastSyncedAt).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })
          : 'Ahora';
      }
    }

    const hasSession = Boolean(syncConfig.enabled && syncConfig.syncKey);
    $('btn-sync-disconnect').classList.toggle('hidden', !hasSession);
    $('btn-copy-sync-link').classList.toggle('hidden', !hasSession);
    $('btn-sync-now').classList.toggle('hidden', !hasSession);
  }

  function openSyncModal() {
    $('sync-key-input').value = syncConfig.syncKey || '';
    $('sync-api-url-input').value = syncConfig.apiBase || S.DEFAULT_CLOUD_API_BASE || '';
    const apiUrl = S.resolveSyncApiUrl(syncConfig);
    if (!apiUrl) $('sync-advanced-details').open = true;
    updateSyncStatusUI();
    $('sync-modal').classList.remove('hidden');
  }

  function closeSyncModal() {
    $('sync-modal').classList.add('hidden');
  }

  function applyRemoteState(remoteData, version, updatedAt) {
    suppressSyncPush = true;
    try {
      state = S.normalizeState(remoteData);
      S.saveState(state);
      applyTheme(state.theme, true);
      renderAll();
    } finally {
      suppressSyncPush = false;
    }
    syncConfig.lastVersion = Number(version || 0);
    syncConfig.lastSyncedAt = updatedAt || new Date().toISOString();
    S.saveSyncConfig(syncConfig);
  }

  function scheduleCloudPush() {
    if (!syncConfig.enabled) return;
    if (!S.resolveSyncApiUrl(syncConfig)) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      pushToCloud(false);
    }, 600);
  }

  async function pushToCloud(forceOverwrite) {
    const apiUrl = S.resolveSyncApiUrl(syncConfig);
    if (!syncConfig.enabled || !syncConfig.syncKey || !apiUrl) return false;
    if (syncInFlight) return false;

    syncInFlight = true;
    syncRuntimeStatus = 'syncing';
    updateSyncStatusUI();

    try {
      const resp = await fetch(apiUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Sync-Key': syncConfig.syncKey
        },
        body: JSON.stringify({
          data: state,
          baseVersion: syncConfig.lastVersion || 0,
          force: Boolean(forceOverwrite)
        })
      });

      const body = await resp.json().catch(() => ({}));
      if (resp.status === 409 && body.serverData) {
        const merged = S.mergeStates(state, body.serverData);
        suppressSyncPush = true;
        state = merged;
        S.saveState(state);
        suppressSyncPush = false;
        renderAll();

        const retry = await fetch(apiUrl, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'X-Sync-Key': syncConfig.syncKey
          },
          body: JSON.stringify({
            data: state,
            baseVersion: body.serverVersion || 0,
            force: false
          })
        });
        const retryBody = await retry.json().catch(() => ({}));
        if (!retry.ok) throw new Error(retryBody.error || 'Error de conflicto al sincronizar');
        syncConfig.lastVersion = Number(retryBody.version || 1);
        syncConfig.lastSyncedAt = retryBody.updatedAt || new Date().toISOString();
        S.saveSyncConfig(syncConfig);
        syncRuntimeStatus = 'synced';
        updateSyncStatusUI();
        return true;
      }

      if (!resp.ok) throw new Error(body.error || `HTTP ${resp.status}`);
      syncConfig.lastVersion = Number(body.version || 1);
      syncConfig.lastSyncedAt = body.updatedAt || new Date().toISOString();
      S.saveSyncConfig(syncConfig);
      syncRuntimeStatus = 'synced';
      updateSyncStatusUI();
      return true;
    } catch (err) {
      syncRuntimeStatus = 'error';
      updateSyncStatusUI();
      return false;
    } finally {
      syncInFlight = false;
    }
  }

  async function pullFromCloud(silent = false) {
    const apiUrl = S.resolveSyncApiUrl(syncConfig);
    if (!syncConfig.enabled || !syncConfig.syncKey || !apiUrl) return false;
    if (syncInFlight) return false;

    syncInFlight = true;
    syncRuntimeStatus = 'syncing';
    updateSyncStatusUI();

    try {
      const resp = await fetch(apiUrl, {
        method: 'GET',
        headers: { 'X-Sync-Key': syncConfig.syncKey }
      });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(body.error || `HTTP ${resp.status}`);

      lastPullAt = Date.now();
      if (body.exists && body.data) {
        const serverVer = Number(body.version || 0);
        if (serverVer > (syncConfig.lastVersion || 0)) {
          applyRemoteState(body.data, serverVer, body.updatedAt);
          if (!silent) showToast('Datos actualizados desde la nube');
        } else {
          syncConfig.lastSyncedAt = body.updatedAt || syncConfig.lastSyncedAt || new Date().toISOString();
          S.saveSyncConfig(syncConfig);
        }
      } else if (S.hasAnyUserData(state)) {
        syncInFlight = false;
        await pushToCloud(false);
        return true;
      }

      syncRuntimeStatus = 'synced';
      updateSyncStatusUI();
      return true;
    } catch (err) {
      syncRuntimeStatus = 'error';
      updateSyncStatusUI();
      if (!silent) showToast(`No se pudo sincronizar: ${err.message}`);
      return false;
    } finally {
      syncInFlight = false;
    }
  }

  async function connectAndSyncCloud(rawKey, rawApiBase) {
    const key = String(rawKey || '').trim();
    if (key.length < 8) {
      showToast('La clave debe tener al menos 8 caracteres');
      return;
    }
    const wasSameKey = syncConfig.enabled && syncConfig.syncKey === key;
    syncConfig = {
      enabled: true,
      syncKey: key,
      apiBase: String(rawApiBase || '').trim(),
      lastVersion: wasSameKey ? syncConfig.lastVersion : 0,
      lastSyncedAt: wasSameKey ? syncConfig.lastSyncedAt : null
    };
    const apiUrl = S.resolveSyncApiUrl(syncConfig);
    if (!apiUrl) {
      syncConfig.enabled = false;
      S.saveSyncConfig(syncConfig);
      syncRuntimeStatus = 'local';
      updateSyncStatusUI();
      showToast('Ingresá la URL del Worker de Cloudflare en Configuración avanzada');
      $('sync-advanced-details').open = true;
      return;
    }

    S.saveSyncConfig(syncConfig);
    syncInFlight = true;
    syncRuntimeStatus = 'syncing';
    updateSyncStatusUI();

    try {
      const resp = await fetch(apiUrl, {
        method: 'GET',
        headers: { 'X-Sync-Key': key }
      });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(body.error || `HTTP ${resp.status}`);

      lastPullAt = Date.now();
      if (!body.exists || !body.data) {
        syncInFlight = false;
        const ok = await pushToCloud(false);
        if (ok) showToast('Nube conectada y datos subidos');
      } else if (!wasSameKey && S.hasAnyUserData(state)) {
        const merged = S.mergeStates(state, body.data);
        suppressSyncPush = true;
        state = merged;
        S.saveState(state);
        suppressSyncPush = false;
        renderAll();
        syncConfig.lastVersion = Number(body.version || 0);
        syncInFlight = false;
        const ok = await pushToCloud(false);
        if (ok) showToast('Datos combinados y sincronizados con la nube');
      } else {
        applyRemoteState(body.data, body.version, body.updatedAt);
        syncRuntimeStatus = 'synced';
        updateSyncStatusUI();
        showToast('Nube conectada y datos descargados');
      }
    } catch (err) {
      syncRuntimeStatus = 'error';
      updateSyncStatusUI();
      showToast(`Error al conectar: ${err.message}`);
    } finally {
      syncInFlight = false;
    }
  }

  async function syncNowManual() {
    const ok = await pullFromCloud(false);
    if (ok) showToast('Sincronización completada');
  }

  function disconnectCloudSync() {
    clearTimeout(syncTimer);
    syncConfig = { enabled: false, syncKey: '', apiBase: syncConfig.apiBase || '', lastVersion: 0, lastSyncedAt: null };
    S.saveSyncConfig(syncConfig);
    syncRuntimeStatus = 'local';
    updateSyncStatusUI();
    showToast('Sincronización en la nube desconectada (tus datos locales siguen guardados)');
  }

  async function copyMobileSyncLink() {
    if (!syncConfig.syncKey) return;
    const isLocalHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    const preferredOrigin =
      isLocalHost && (syncConfig.apiBase || S.DEFAULT_CLOUD_API_BASE)
        ? (syncConfig.apiBase || S.DEFAULT_CLOUD_API_BASE).replace(/\/+$/, '')
        : `${window.location.origin}${window.location.pathname}`;
    const url = `${preferredOrigin}${preferredOrigin.endsWith('/') ? '' : isLocalHost ? '/' : ''}#sync=${encodeURIComponent(
      syncConfig.syncKey
    )}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast('Link copiado. Abrilo en tu celular para sincronizar al instante');
    } catch {
      window.prompt('Copiá este enlace para abrir en tu celular:', url);
    }
  }

  function consumeHashSyncKey() {
    const hash = window.location.hash || '';
    const match = hash.match(/sync=([^&]+)/);
    if (!match) return null;
    const key = decodeURIComponent(match[1] || '').trim();
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    return key.length >= 8 ? key : null;
  }

  function init() {
    // Default due date to today for convenience
    const today = S.getTodayISO();
    $('fijo-due').value = today;
    $('q-fijo-due').value = today;

    applyTheme(state.theme, true);
    bindEvents();
    renderAll();

    const hashKey = consumeHashSyncKey();
    if (hashKey) {
      connectAndSyncCloud(hashKey, syncConfig.apiBase);
    } else {
      updateSyncStatusUI();
      if (syncConfig.enabled) {
        pullFromCloud(true);
      }
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
