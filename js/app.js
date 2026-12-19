/*
 * 家庭冰箱 · 页面交互（阶段 6 页面整合）
 *
 * 负责页面与数据层之间的连接：
 * - 库存首页：统计、列表、临期状态、未来预览、编辑 / 删除、导出 / 导入、加载样例；
 * - 库存首页：消耗录入、库存扣减、消耗历史倒序展示；时间戳取真实当前时间；
 * - 添加 / 编辑食材：表单校验、保质期推荐展示、到期日自动计算与手动覆盖；
 * - 菜谱推荐页：使用 App.matching 纯函数，按当前库存匹配、排序与筛选；
 *   不读取 previewDate，不调用在线 AI。
 * - 阶段 6 整合：主导航只保留库存首页 / 菜谱推荐；添加编辑是库存子视图（编辑中仍高亮库存导航）；
 *   页面与标题统一，未来预览仍只作用于库存首页；写入后同时刷新库存与匹配。
 *
 * 规则计算全部复用 js/rules.js；数据校验 / 导入导出 / 统计口径全部复用 js/inventory.js。
 */
(function (root, doc) {
  'use strict';

  const App = root.FridgeKeeper;
  if (!App || !App.rules || !App.inventory || !App.storage || !App.sampleData ||
      !App.recipeLibrary || !App.matching) {
    throw new Error('请按顺序加载数据模型、规则、库存操作、菜谱库、匹配、样例数据、存储与 app.js。');
  }

  const VIEW_IDS = ['inventory', 'ingredient-editor', 'recipes'];
  const VIEW_TITLES = {
    inventory: '库存首页',
    'ingredient-editor': '添加/编辑食材',
    recipes: '菜谱推荐'
  };
  // 添加 / 编辑食材是库存首页的子视图：主导航只保留两个一级入口，子视图高亮所属的库存首页。
  const NAV_PARENT_VIEW = {
    inventory: 'inventory',
    'ingredient-editor': 'inventory',
    recipes: 'recipes'
  };
  const FIELD_ORDER = [
    'name', 'category', 'quantity', 'unit',
    'purchaseDate', 'shelfLifeDays', 'expiryDate', 'note'
  ];
  const FIELD_CONTROL_IDS = {
    name: 'ingredient-name',
    category: 'ingredient-category',
    quantity: 'ingredient-quantity',
    unit: 'ingredient-unit',
    purchaseDate: 'ingredient-purchase-date',
    shelfLifeDays: 'ingredient-shelf-life',
    expiryDate: 'ingredient-expiry-date',
    note: 'ingredient-note'
  };
  const STATUS_LEVELS = ['expired', 'urgent', 'near', 'normal'];

  function byId(id) {
    const node = doc.getElementById(id);
    if (!node) {
      throw new Error('页面缺少必要元素：#' + id);
    }
    return node;
  }

  const dom = {
    main: byId('main-content'),
    views: Array.from(doc.querySelectorAll('.view[data-view]')),
    navLinks: Array.from(doc.querySelectorAll('[data-nav]')),

    previewDate: byId('preview-date'),
    previewReset: byId('preview-reset'),
    previewBadge: byId('preview-badge'),
    previewBanner: byId('preview-banner'),
    previewBannerText: byId('preview-banner-text'),
    previewError: byId('preview-error'),

    statTotal: byId('stat-total'),
    statExpiring: byId('stat-expiring'),
    statExpired: byId('stat-expired'),
    statTotalHint: byId('stat-total-hint'),
    statExpiringHint: byId('stat-expiring-hint'),
    statExpiredHint: byId('stat-expired-hint'),
    storageAlert: byId('storage-alert'),

    heroSampleList: byId('hero-sample-list'),
    ingredientCount: byId('ingredient-count'),
    listStatusPill: byId('list-status-pill'),
    inventoryFeedback: byId('inventory-feedback'),
    ingredientGrid: byId('ingredient-grid'),
    historyCount: byId('history-count'),
    consumptionHistoryList: byId('consumption-history-list'),
    exportButton: byId('export-button'),
    importButton: byId('import-button'),
    loadSamplesButton: byId('load-samples-button'),
    importFile: byId('import-file'),

    editorModeLabel: byId('editor-mode-label'),
    ingredientForm: byId('ingredient-form'),
    formErrors: byId('form-errors'),
    recommendationBox: byId('recommendation-box'),
    recommendationBadge: byId('recommendation-badge'),
    recommendationTitle: byId('recommendation-title'),
    recommendationMessage: byId('recommendation-message'),
    recommendationNote: byId('recommendation-note'),
    overridePanel: byId('override-panel'),
    overrideMessage: byId('override-message'),
    restoreExpiryButton: byId('restore-expiry-button'),
    editorInventoryCount: byId('editor-inventory-count'),
    saveIngredientButton: byId('save-ingredient-button'),

    recipeList: byId('recipe-list'),
    recipeFilters: byId('recipe-filters'),
    recipeSummary: byId('recipe-summary'),
    recipeStorageAlert: byId('recipe-storage-alert'),

    confirmDialog: byId('confirm-dialog'),
    confirmKicker: byId('confirm-kicker'),
    confirmTitle: byId('confirm-title'),
    confirmMessage: byId('confirm-message'),
    confirmCancel: byId('confirm-cancel'),
    confirmOk: byId('confirm-ok'),

    consumeDialog: byId('consume-dialog'),
    consumeForm: byId('consume-form'),
    consumeTitle: byId('consume-title'),
    consumeCurrent: byId('consume-current'),
    consumeUnitLabel: byId('consume-unit-label'),
    consumeQuantity: byId('consume-quantity'),
    consumeNote: byId('consume-note'),
    consumeError: byId('consume-error'),
    consumeCancel: byId('consume-cancel'),
    consumeSubmit: byId('consume-submit')
  };

  const fieldControls = {};
  const fieldErrorNodes = {};
  const fieldWrappers = {};
  FIELD_ORDER.forEach(function (field) {
    fieldControls[field] = byId(FIELD_CONTROL_IDS[field]);
    fieldErrorNodes[field] = doc.querySelector('[data-error-for="' + field + '"]');
    fieldWrappers[field] = fieldControls[field].closest('.form-field');
  });

  let appState = null;
  let storageGuard = { blocked: false, message: '' };
  let currentView = null;
  let pendingConfirmAction = null;
  let feedbackState = null;
  let consumeTargetId = null;
  let recipeFilter = 'all';
  const editorState = {
    mode: 'add',
    id: null,
    daysAuto: false,
    expiryOverridden: false
  };

  /* ── 通用 DOM / 文本辅助 ─────────────────────────────────────── */

  function make(tagName, className, text) {
    const node = doc.createElement(tagName);
    if (className) {
      node.className = className;
    }
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    return node;
  }

  function setText(node, text) {
    node.textContent = String(text);
  }

  function setHidden(node, hidden) {
    node.hidden = Boolean(hidden);
  }

  /* ── 路由：hash 只保存当前视图与可选编辑 id ─────────────────── */

  function parseRoute() {
    const raw = String(root.location.hash || '').replace(/^#/, '');
    if (!raw) {
      return { view: 'inventory', editId: null };
    }

    const questionIndex = raw.indexOf('?');
    const pathPart = questionIndex >= 0 ? raw.slice(0, questionIndex) : raw;
    const queryPart = questionIndex >= 0 ? raw.slice(questionIndex + 1) : '';

    if (pathPart === 'recipes') {
      return { view: 'recipes', editId: null };
    }

    if (pathPart === 'ingredient-editor') {
      let editId = null;
      try {
        editId = new URLSearchParams(queryPart).get('id');
      } catch (error) {
        editId = null;
      }
      return { view: 'ingredient-editor', editId: editId || null };
    }

    return { view: 'inventory', editId: null };
  }

  function applyView(view, options) {
    const next = VIEW_IDS.includes(view) ? view : 'inventory';
    currentView = next;

    dom.views.forEach(function (section) {
      section.hidden = section.dataset.view !== next;
    });

    dom.navLinks.forEach(function (link) {
      const isActive = link.dataset.nav === NAV_PARENT_VIEW[next];
      link.classList.toggle('is-active', isActive);
      if (isActive) {
        // 编辑页不是导航里的独立页面，用 aria-current="true" 表示位于该导航分区内。
        link.setAttribute('aria-current', next === NAV_PARENT_VIEW[next] ? 'page' : 'true');
      } else {
        link.removeAttribute('aria-current');
      }
    });

    doc.title = VIEW_TITLES[next] + ' · 家庭冰箱';

    if (options && options.moveFocus) {
      root.scrollTo(0, 0);
      dom.main.focus({ preventScroll: true });
    }
  }

  function handleLocation(initial) {
    const rawHash = String(root.location.hash || '').replace(/^#/, '');

    if (!initial && rawHash === 'main-content') {
      return;
    }

    const route = parseRoute();

    if (route.view === 'ingredient-editor' && route.editId) {
      const ingredient = App.inventory.getIngredientById(appState, route.editId);
      if (!ingredient) {
        showInventoryFeedback('error', '未找到要编辑的食材', [
          '它可能已被删除；已返回库存首页，当前数据未改动。'
        ]);
        if (rawHash !== 'inventory') {
          root.location.hash = '#inventory';
          return;
        }
        applyView('inventory', { moveFocus: false });
        renderInventoryView();
        return;
      }
    }

    applyView(route.view, { moveFocus: !initial });

    if (route.view === 'inventory') {
      renderInventoryView();
    } else if (route.view === 'recipes') {
      renderRecipesView();
    } else {
      openEditor(route.editId || null);
    }
  }

  /* ── 库存反馈条（保存 / 删除 / 导入 / 导出 / 样例） ──────────── */

  function renderInventoryFeedback() {
    const node = dom.inventoryFeedback;
    node.replaceChildren();

    if (!feedbackState) {
      node.hidden = true;
      node.removeAttribute('role');
      node.removeAttribute('aria-live');
      return;
    }

    const isError = feedbackState.kind === 'error';
    node.className = 'inventory-feedback inventory-feedback--' + feedbackState.kind;
    node.hidden = false;
    node.setAttribute('role', isError ? 'alert' : 'status');
    node.setAttribute('aria-live', isError ? 'assertive' : 'polite');

    const icon = make('span', 'feedback-icon', isError ? '!' : feedbackState.kind === 'success' ? '✓' : 'i');
    icon.setAttribute('aria-hidden', 'true');

    const body = make('div', 'feedback-body');
    body.append(make('p', 'feedback-title', feedbackState.title));
    if (feedbackState.details && feedbackState.details.length > 0) {
      const list = make('ul', 'feedback-list');
      feedbackState.details.forEach(function (detail) {
        list.append(make('li', '', detail));
      });
      body.append(list);
    }

    const close = make('button', 'feedback-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', '关闭提示');
    close.addEventListener('click', clearInventoryFeedback);

    node.append(icon, body, close);
  }

  function showInventoryFeedback(kind, title, details) {
    feedbackState = {
      kind: kind,
      title: title,
      details: Array.isArray(details) ? details.slice() : []
    };
    renderInventoryFeedback();
  }

  function clearInventoryFeedback() {
    feedbackState = null;
    renderInventoryFeedback();
  }

  function showStorageGuardFeedback() {
    showInventoryFeedback('error', '当前处于数据保护模式，未写入本地存储。', [
      storageGuard.message
    ]);
  }

  /* ── 二次确认对话框（删除 / 导入覆盖共用） ──────────────────── */

  function openConfirm(options) {
    pendingConfirmAction = options.onConfirm;
    dom.confirmKicker.textContent = options.kicker || '请确认';
    dom.confirmTitle.textContent = options.title;
    dom.confirmMessage.textContent = options.message;
    dom.confirmOk.textContent = options.confirmLabel || '确认';
    dom.confirmOk.classList.toggle('btn-danger', options.danger !== false);
    dom.confirmOk.classList.toggle('btn-primary', options.danger === false);

    if (typeof dom.confirmDialog.showModal === 'function') {
      dom.confirmDialog.showModal();
      dom.confirmCancel.focus();
    } else if (root.confirm(options.title + '\n\n' + options.message)) {
      const action = pendingConfirmAction;
      pendingConfirmAction = null;
      if (typeof action === 'function') {
        action();
      }
    }
  }

  function closeConfirmDialog() {
    if (dom.confirmDialog.open) {
      dom.confirmDialog.close();
    }
  }

  function handleConfirmOk() {
    const action = pendingConfirmAction;
    pendingConfirmAction = null;
    closeConfirmDialog();
    if (typeof action === 'function') {
      action();
    }
  }

  /* ── 库存首页渲染 ────────────────────────────────────────────── */

  function renderPreviewControls() {
    const today = App.getRealToday();
    const preview = App.getEffectiveDate();
    const isPreviewing = preview !== today;

    dom.previewDate.min = today;
    dom.previewDate.value = preview;
    setText(dom.previewBadge, isPreviewing ? '预览中' : '今天');
    dom.previewBadge.classList.toggle('is-previewing', isPreviewing);

    dom.previewBanner.classList.toggle('is-previewing', isPreviewing);
    if (isPreviewing) {
      setText(
        dom.previewBannerText,
        '未来预览中：当前统计与临期状态按 ' + preview + ' 计算；库存数据未改变，刷新后恢复今天。'
      );
    } else {
      setText(dom.previewBannerText, '当前统计与临期状态按今天（' + today + '）计算。');
    }

    setText(dom.listStatusPill, isPreviewing ? '预览 ' + preview : '按今天统计');

    // 任何重绘都先收起旧的预览错误；只有下一次非法输入才重新显示。
    dom.previewError.hidden = true;
    dom.previewError.textContent = '';
  }

  function renderHeroPreview(ingredients) {
    dom.heroSampleList.replaceChildren();
    const preview = ingredients.slice(0, 3);

    if (preview.length === 0) {
      dom.heroSampleList.append(make('li', 'note-empty', '暂无库存'));
      return;
    }

    preview.forEach(function (ingredient) {
      const item = make('li');
      const dot = make('span', 'note-dot');
      dot.dataset.category = ingredient.category || '其他';
      item.append(
        dot,
        make('span', 'note-name', ingredient.name),
        make('span', 'note-qty', ingredient.quantity + ' ' + ingredient.unit)
      );
      dom.heroSampleList.append(item);
    });
  }

  function renderStats(previewDate) {
    const stats = App.inventory.computeInventoryStats(appState.ingredients, previewDate);
    setText(dom.statTotal, stats.total);
    setText(dom.statExpiring, stats.expiring);
    setText(dom.statExpired, stats.expired);
    setText(dom.statTotalHint, '本地库存记录');
    setText(dom.statExpiringHint, '1—7 天内 · 不含已过期');
    setText(dom.statExpiredHint, '≤ 0 天 · 含到期日当天');
    setText(dom.ingredientCount, stats.total);
  }

  function formatStatusText(status) {
    if (!status) {
      return '日期异常';
    }
    if (status.level === 'expired') {
      return status.daysLeft === 0
        ? '已过期 · 今日到期'
        : '已过期 · 超期 ' + Math.abs(status.daysLeft) + ' 天';
    }
    const prefix = status.label + ' · 还剩 ' + status.daysLeft + ' 天';
    return prefix;
  }

  function createFact(label, content) {
    const wrap = make('div', 'ingredient-fact');
    wrap.append(make('dt', '', label), content);
    return wrap;
  }

  function createTimeNode(value) {
    const time = make('time');
    time.dateTime = value === undefined || value === null ? '' : String(value);
    time.textContent = value === undefined || value === null ? '—' : String(value);
    return time;
  }

  function formatQuantityValue(value) {
    const number = Number(value);
    return Number.isFinite(number) ? String(Number(number.toPrecision(12))) : String(value);
  }

  function createIngredientCard(ingredient, previewDate) {
    const status = App.inventory.getIngredientStatus(ingredient, previewDate);
    const level = status ? status.level : 'unknown';
    const stockIsEmpty = Number.isFinite(ingredient.quantity) && ingredient.quantity <= 0;
    const card = make('article', 'ingredient-card ingredient-card--managed');
    card.dataset.category = ingredient.category || '其他';
    card.dataset.id = ingredient.id;
    card.dataset.status = level;
    card.dataset.daysLeft = status ? String(status.daysLeft) : '';
    if (stockIsEmpty) {
      card.classList.add('is-out-of-stock');
    }

    const head = make('div', 'ingredient-head');
    const category = make('span', 'category-badge', ingredient.category || '未分类');
    const badge = make('span', 'status-badge status-badge--' + level);
    badge.append(make('span', 'status-dot'), make('span', '', formatStatusText(status)));
    badge.setAttribute('title', status ? '按 ' + previewDate + ' 计算：' + status.label : '到期日期不可用');
    head.append(category, badge);

    const titleRow = make('div', 'ingredient-title-row');
    titleRow.append(make('h3', 'ingredient-name', ingredient.name || '未命名食材'));
    const amount = make('p', 'ingredient-amount');
    if (stockIsEmpty) {
      amount.classList.add('is-zero');
    }
    amount.append(
      make('strong', '', ingredient.quantity),
      make('span', 'amount-unit', ingredient.unit || '')
    );
    titleRow.append(amount);

    const facts = make('dl', 'ingredient-facts');
    facts.append(
      createFact('购买日期', createTimeNode(ingredient.purchaseDate)),
      createFact('保质期', make('dd', '', ingredient.shelfLifeDays + ' 天')),
      createFact('到期日期', createTimeNode(ingredient.expiryDate))
    );

    const noteText = typeof ingredient.note === 'string' && ingredient.note.trim()
      ? ingredient.note
      : '暂无备注';
    const note = make('p', 'ingredient-note' + (noteText === '暂无备注' ? ' is-empty' : ''), noteText);

    const foot = make('div', 'ingredient-card-foot');
    const actions = make('div', 'ingredient-actions');
    const consumeButton = make('button', 'ingredient-action ingredient-action--consume', '消耗');
    consumeButton.type = 'button';
    consumeButton.dataset.action = 'consume';
    consumeButton.dataset.id = ingredient.id;
    consumeButton.setAttribute('aria-label', '消耗 ' + (ingredient.name || '食材'));
    if (stockIsEmpty) {
      consumeButton.setAttribute('aria-disabled', 'true');
      consumeButton.classList.add('is-disabled');
      consumeButton.title = '库存为 0，无法消耗';
    }
    const editLink = make('a', 'ingredient-action', '编辑');
    editLink.href = '#ingredient-editor?id=' + encodeURIComponent(ingredient.id);
    editLink.dataset.action = 'edit';
    editLink.dataset.id = ingredient.id;
    editLink.setAttribute('aria-label', '编辑 ' + (ingredient.name || '食材'));
    const deleteButton = make('button', 'ingredient-action ingredient-action--danger', '删除');
    deleteButton.type = 'button';
    deleteButton.dataset.action = 'delete';
    deleteButton.dataset.id = ingredient.id;
    deleteButton.setAttribute('aria-label', '删除 ' + (ingredient.name || '食材'));
    actions.append(consumeButton, editLink, deleteButton);
    foot.append(actions);

    card.append(head, titleRow, facts, note, foot);
    return card;
  }

  function createEmptyInventoryState() {
    const wrap = make('div', 'empty-state empty-state--rich');
    const mark = make('div', 'empty-state-mark', '空');
    mark.setAttribute('aria-hidden', 'true');
    const title = make('h3', 'empty-state-title', '冰箱里还没有食材。');
    const text = make('p', 'empty-state-text', '先添加一份食材，或加载 7 条内置样例数据看看。加载样例不会覆盖已有记录。');
    const actions = make('div', 'empty-state-actions');
    const add = make('a', 'btn btn-primary btn-small', '＋ 添加食材');
    add.href = '#ingredient-editor';
    const samples = make('button', 'btn btn-secondary btn-small', '加载样例数据');
    samples.type = 'button';
    samples.dataset.action = 'load-samples';
    actions.append(add, samples);
    wrap.append(mark, title, text, actions);
    return wrap;
  }

  function renderIngredientCards(ingredients, previewDate) {
    dom.ingredientGrid.replaceChildren();

    if (ingredients.length === 0) {
      dom.ingredientGrid.append(createEmptyInventoryState());
      return;
    }

    ingredients.forEach(function (ingredient) {
      dom.ingredientGrid.append(createIngredientCard(ingredient, previewDate));
    });
  }

  /* ── 消耗历史展示（阶段 4） ─────────────────────────────────── */

  function formatConsumedTime(isoString) {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) {
      return '时间未知';
    }
    function pad(value) {
      return String(value).padStart(2, '0');
    }
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
      ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  }

  function createEmptyHistoryState() {
    const wrap = make('div', 'history-empty');
    const mark = make('div', 'empty-state-mark', '史');
    mark.setAttribute('aria-hidden', 'true');
    const title = make('h3', 'empty-state-title', '还没有消耗记录。');
    const text = make('p', 'empty-state-text', '在食材卡片上点“消耗”并确认，减少的库存就会留下一条记录；记录只增不改，不能撤销。');
    wrap.append(mark, title, text);
    return wrap;
  }

  function createHistoryItem(record) {
    const item = make('article', 'history-item');
    item.dataset.id = record.id || '';

    const timeWrap = make('div', 'history-time');
    const time = make('time', '', formatConsumedTime(record.consumedAt));
    time.dateTime = record.consumedAt || '';
    time.title = record.consumedAt || '';
    timeWrap.append(time);

    const body = make('div', 'history-body');
    const main = make('div', 'history-main');
    main.append(
      make('h3', 'history-name', record.ingredientName || '未命名食材'),
      make('span', 'history-amount', '消耗 ' + formatQuantityValue(record.quantity) + ' ' + (record.unit || ''))
    );
    body.append(main);

    const noteText = typeof record.note === 'string' && record.note.trim()
      ? record.note
      : '未填写备注';
    body.append(make('p', 'history-note' + (noteText === '未填写备注' ? ' is-empty' : ''), noteText));

    // 食材已删除时仍显示快照；不再要求 ingredientId 能找回当前食材。
    if (!App.inventory.getIngredientById(appState, record.ingredientId)) {
      body.append(make('span', 'history-tag', '食材已删除 · 快照保留'));
    }

    item.append(timeWrap, body);
    return item;
  }

  function renderConsumptionHistory() {
    const history = appState && Array.isArray(appState.consumptionHistory)
      ? appState.consumptionHistory
      : [];
    const sorted = App.inventory.sortConsumptionHistory(history);
    setText(dom.historyCount, sorted.length);
    dom.consumptionHistoryList.replaceChildren();

    if (sorted.length === 0) {
      dom.consumptionHistoryList.append(createEmptyHistoryState());
      return;
    }

    sorted.forEach(function (record) {
      dom.consumptionHistoryList.append(createHistoryItem(record));
    });
  }

  function renderInventoryView() {
    const previewDate = App.getEffectiveDate();
    renderPreviewControls();
    renderStats(previewDate);
    renderHeroPreview(appState.ingredients);
    renderIngredientCards(appState.ingredients, previewDate);
    renderConsumptionHistory();
  }

  /* ── 样例数据 ───────────────────────────────────────────────── */

  function loadSampleData() {
    if (storageGuard.blocked) {
      showStorageGuardFeedback();
      return;
    }

    const samples = App.sampleData.createSampleIngredients(App.getRealToday());
    const merged = App.inventory.addMissingSampleIngredients(appState, samples);

    if (merged.addedCount === 0) {
      showInventoryFeedback('info', '样例食材已经存在，未重复添加。', [
        '已有记录不会被覆盖；按 id 或同名跳过，避免重复初始化。'
      ]);
      return;
    }

    if (!App.storage.saveState(merged.state)) {
      showInventoryFeedback('error', '加载样例失败：无法写入浏览器本地存储。', [
        '当前数据未改动，请检查浏览器隐私设置或存储空间后重试。'
      ]);
      return;
    }

    appState = merged.state;
    renderInventoryView();
    renderRecipesView();
    showInventoryFeedback('success', '已加载 ' + merged.addedCount + ' 条样例食材。', [
      '已写入本机；已有食材没有被覆盖。'
    ]);
  }

  /* ── 删除 ───────────────────────────────────────────────────── */

  function requestDeleteIngredient(ingredientId) {
    if (storageGuard.blocked) {
      showStorageGuardFeedback();
      return;
    }

    const ingredient = App.inventory.getIngredientById(appState, ingredientId);
    if (!ingredient) {
      showInventoryFeedback('error', '未找到要删除的食材。', ['列表已刷新，请重试。']);
      renderInventoryView();
      return;
    }

    openConfirm({
      kicker: '删除食材',
      title: '确定删除「' + ingredient.name + '」？',
      message: '删除后会立即从本机库存移除并更新统计；此操作不可撤销。',
      confirmLabel: '删除',
      danger: true,
      onConfirm: function () {
        removeIngredientAndPersist(ingredientId);
      }
    });
  }

  function removeIngredientAndPersist(ingredientId) {
    if (storageGuard.blocked) {
      showStorageGuardFeedback();
      return;
    }

    const ingredient = App.inventory.getIngredientById(appState, ingredientId);
    if (!ingredient) {
      renderInventoryView();
      return;
    }

    const nextState = App.inventory.removeIngredient(appState, ingredientId);
    if (!App.storage.saveState(nextState)) {
      showInventoryFeedback('error', '删除失败：无法写入浏览器本地存储。', [
        '当前数据未改动，请检查浏览器隐私设置或存储空间后重试。'
      ]);
      return;
    }

    appState = nextState;
    renderInventoryView();
    renderRecipesView();
    showInventoryFeedback('success', '已删除「' + ingredient.name + '」。', [
      '库存与统计已更新，并已写入本机。'
    ]);
  }

  /* ── 消耗（阶段 4） ─────────────────────────────────────────── */

  function clearConsumeError() {
    dom.consumeError.hidden = true;
    dom.consumeError.textContent = '';
    dom.consumeQuantity.removeAttribute('aria-invalid');
    dom.consumeNote.removeAttribute('aria-invalid');
  }

  function setConsumeError(message, fieldName) {
    dom.consumeError.textContent = message;
    dom.consumeError.hidden = false;
    dom.consumeQuantity.removeAttribute('aria-invalid');
    dom.consumeNote.removeAttribute('aria-invalid');
    if (fieldName === 'quantity') {
      dom.consumeQuantity.setAttribute('aria-invalid', 'true');
      dom.consumeQuantity.focus();
    } else if (fieldName === 'note') {
      dom.consumeNote.setAttribute('aria-invalid', 'true');
      dom.consumeNote.focus();
    }
  }

  function openConsumeDialog(ingredient) {
    consumeTargetId = ingredient.id;
    clearConsumeError();
    setText(dom.consumeTitle, '消耗「' + (ingredient.name || '食材') + '」');
    setText(dom.consumeCurrent, formatQuantityValue(ingredient.quantity) + ' ' + (ingredient.unit || ''));
    setText(dom.consumeUnitLabel, ingredient.unit || '—');
    dom.consumeQuantity.value = '';
    dom.consumeQuantity.max = String(ingredient.quantity);
    dom.consumeNote.value = '';
    dom.consumeSubmit.disabled = false;
    if (!dom.consumeDialog.open) {
      dom.consumeDialog.showModal();
    }
    dom.consumeQuantity.focus();
  }

  function closeConsumeDialog() {
    if (dom.consumeDialog.open) {
      dom.consumeDialog.close();
    }
  }

  function requestConsumeIngredient(ingredientId) {
    if (storageGuard.blocked) {
      showStorageGuardFeedback();
      return;
    }

    const ingredient = App.inventory.getIngredientById(appState, ingredientId);
    if (!ingredient) {
      showInventoryFeedback('error', '未找到要消耗的食材。', ['列表已刷新，请重试。']);
      renderInventoryView();
      return;
    }

    if (!Number.isFinite(ingredient.quantity) || ingredient.quantity <= 0) {
      showInventoryFeedback('error', '库存为 0，无法消耗「' + ingredient.name + '」。', [
        '请先编辑该食材补充库存；0 库存食材仍保留在列表中。'
      ]);
      return;
    }

    openConsumeDialog(ingredient);
  }

  function handleConsumeSubmit(event) {
    event.preventDefault();

    if (storageGuard.blocked) {
      setConsumeError('当前处于数据保护模式，无法记录消耗：' + storageGuard.message);
      return;
    }

    const ingredient = App.inventory.getIngredientById(appState, consumeTargetId);
    if (!ingredient) {
      setConsumeError('未找到要消耗的食材，请关闭后刷新列表。');
      return;
    }

    // 真实当前时间；绝不读取库存首页的 previewDate。
    const consumedAt = new Date().toISOString();
    const result = App.inventory.consumeIngredient(appState, ingredient.id, {
      quantity: dom.consumeQuantity.value,
      note: dom.consumeNote.value
    }, consumedAt);

    if (!result.ok) {
      const errors = result.errors || {};
      const messages = Object.keys(errors).map(function (key) { return errors[key]; });
      const fieldName = errors.quantity ? 'quantity' : (errors.note ? 'note' : null);
      setConsumeError(messages.join(' ') || '消耗输入无效，请检查后重试。', fieldName);
      return;
    }

    if (!App.storage.saveState(result.state)) {
      setConsumeError('无法写入浏览器本地存储，本次消耗没有保存。请检查隐私模式或存储空间后重试。');
      return;
    }

    appState = result.state;
    const record = result.record;
    const remaining = result.remainingQuantity;
    closeConsumeDialog();
    renderInventoryView();
    renderRecipesView();

    const quantityText = formatQuantityValue(record.quantity) + ' ' + record.unit;
    const details = [];
    if (remaining === 0) {
      details.push('库存已为 0，食材仍保留在列表中；补充库存前不能再次消耗。');
    } else {
      details.push('剩余库存 ' + formatQuantityValue(remaining) + ' ' + record.unit + '。');
    }
    details.push('已写入本机 localStorage；消耗历史已更新。');
    showInventoryFeedback('success', '已记录消耗：' + record.ingredientName + ' ' + quantityText + '。', details);
  }

  /* ── 导出 / 导入 ────────────────────────────────────────────── */

  function buildExportFileName() {
    return 'fridge-keeper-export-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
  }

  function handleExport() {
    if (storageGuard.blocked) {
      showStorageGuardFeedback();
      return;
    }

    let text;
    let envelope;
    try {
      envelope = App.inventory.createExportEnvelope(appState);
      text = JSON.stringify(envelope, null, 2);
    } catch (error) {
      showInventoryFeedback('error', '导出失败：无法生成 JSON 文件。', [String(error && error.message || error)]);
      return;
    }

    try {
      const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = doc.createElement('a');
      anchor.href = url;
      anchor.download = buildExportFileName();
      anchor.style.display = 'none';
      doc.body.append(anchor);
      anchor.click();
      anchor.remove();
      root.setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 1000);
    } catch (error) {
      showInventoryFeedback('error', '导出失败：当前浏览器无法下载文件。', [String(error && error.message || error)]);
      return;
    }

    showInventoryFeedback('success', '已生成导出文件，正在下载。', [
      '包含 ' + envelope.ingredients.length + ' 条食材、' + envelope.recipes.length +
        ' 道菜谱、' + envelope.consumptionHistory.length + ' 条消耗记录。',
      '导出内容不包含未来预览日期；可以把该文件带到另一台设备导入。'
    ]);
  }

  function resetImportInput() {
    dom.importFile.value = '';
  }

  async function handleImportFileChange() {
    const file = dom.importFile.files && dom.importFile.files[0];
    if (!file) {
      return;
    }

    dom.importButton.disabled = true;
    let text = '';
    try {
      text = await file.text();
    } catch (error) {
      resetImportInput();
      dom.importButton.disabled = false;
      showInventoryFeedback('error', '导入失败：无法读取所选文件，当前数据未改动。', [
        String(error && error.message || error)
      ]);
      return;
    }

    dom.importButton.disabled = false;
    resetImportInput();

    let payload;
    try {
      payload = JSON.parse(text);
    } catch (error) {
      showInventoryFeedback('error', '导入失败：JSON 解析错误，当前数据未改动。', [
        String(error && error.message || error)
      ]);
      return;
    }

    const validation = App.inventory.validateImportPayload(payload);
    if (!validation.valid) {
      showInventoryFeedback('error', '导入失败：文件未通过校验，当前数据未改动。', validation.errors);
      return;
    }

    if (storageGuard.blocked) {
      showStorageGuardFeedback();
      return;
    }

    let importedState = validation.state;
    const importWarnings = Array.isArray(validation.warnings) ? validation.warnings : [];
    const recipeUpgrade = App.recipeLibrary.upgradeLegacyRecipes(importedState);
    if (recipeUpgrade.migrated) {
      importedState = recipeUpgrade.state;
      importWarnings.push('检测到旧版 2 道占位菜谱，已升级为 18 道内置菜谱初稿。');
    }
    const warningText = importWarnings.length > 0 ? ' 注意：' + importWarnings.join(' ') : '';
    openConfirm({
      kicker: '导入并覆盖',
      title: '用导入文件覆盖当前本地数据？',
      message: '文件包含 ' + importedState.ingredients.length + ' 条食材、' +
        importedState.recipes.length + ' 道菜谱、' + importedState.consumptionHistory.length +
        ' 条消耗记录。确认后将覆盖当前本地数据；此操作不可撤销。导入不会修改当前会话的预览日期。' +
        warningText,
      confirmLabel: '覆盖并导入',
      danger: true,
      onConfirm: function () {
        applyImportedState(importedState, importWarnings);
      }
    });
  }

  function applyImportedState(importedState, importWarnings) {
    if (storageGuard.blocked) {
      showStorageGuardFeedback();
      return;
    }

    if (!App.storage.saveState(importedState)) {
      showInventoryFeedback('error', '导入失败：无法写入浏览器本地存储。', [
        '当前数据未改动，请检查隐私设置或存储空间后重试。'
      ]);
      return;
    }

    appState = importedState;
    renderInventoryView();
    renderRecipesView();
    const details = [
      '当前共有 ' + appState.ingredients.length + ' 条食材、' + appState.recipes.length +
        ' 道菜谱、' + appState.consumptionHistory.length + ' 条消耗记录。',
      '预览日期仍只来自当前会话内存，不会被导入文件修改。'
    ];
    if (Array.isArray(importWarnings) && importWarnings.length > 0) {
      details.push.apply(details, importWarnings);
    }
    showInventoryFeedback('success', '导入成功，已覆盖当前本地数据。', details);
  }

  /* ── 未来预览日期（仅库存首页） ─────────────────────────────── */

  function handlePreviewChange() {
    const result = App.setPreviewDate(dom.previewDate.value);
    if (!result.ok) {
      setText(dom.previewError, result.error);
      dom.previewError.hidden = false;
      dom.previewDate.value = App.getEffectiveDate();
      return;
    }

    renderInventoryView();
  }

  function handlePreviewReset() {
    App.resetPreviewDate();
    renderInventoryView();
  }

  /* ── 菜谱推荐页：基于当前库存的规则匹配（阶段 5） ───────────── */

  function createRecipeRequirementChip(detail, stateClass) {
    const chip = make('li', 'recipe-match-chip ' + stateClass + (detail.required ? ' is-required' : ''));
    chip.append(
      make('span', 'recipe-match-chip-name', detail.name),
      make('span', 'recipe-match-kind', detail.required ? '必需' : '可选')
    );
    return chip;
  }

  function createRecipeRequirementGroup(title, details, stateClass) {
    const group = make('section', 'recipe-match-group');
    const head = make('div', 'recipe-match-group-head');
    head.append(
      make('h3', 'recipe-match-group-title', title),
      make('span', 'recipe-match-group-count', details.length + ' 样')
    );
    group.append(head);
    if (details.length === 0) {
      group.append(make('p', 'recipe-match-none', stateClass === 'is-hit' ? '没有命中的食材。' : '没有缺少的食材。'));
    } else {
      const list = make('ul', 'recipe-match-chips');
      details.forEach(function (detail) {
        list.append(createRecipeRequirementChip(detail, stateClass));
      });
      group.append(list);
    }
    return group;
  }

  function createRecipeMatchCard(match, displayIndex) {
    const recipe = match.recipe;
    const card = make('article', 'recipe-card recipe-match-card ' +
      (match.missingRequired ? 'is-missing-required' : 'is-cookable'));
    card.dataset.recipeId = recipe.id || '';
    card.dataset.matchPercent = String(match.matchPercent);
    card.dataset.matchedCount = String(match.matchedCount);
    card.dataset.totalCount = String(match.totalCount);
    card.dataset.missingCount = String(match.missingCount);
    card.dataset.missingRequired = match.missingRequired ? 'true' : 'false';

    const titleId = 'recipe-match-title-' + String(displayIndex + 1).padStart(2, '0');
    const title = make('h2', 'recipe-name', recipe.name || '未命名菜谱');
    title.id = titleId;
    card.setAttribute('aria-labelledby', titleId);

    const head = make('header', 'recipe-head');
    const heading = make('div', 'recipe-heading');
    heading.append(
      make('p', 'recipe-index', '匹配结果 ' + String(displayIndex + 1).padStart(2, '0')),
      title
    );
    const scoreCluster = make('div', 'recipe-score-cluster');
    scoreCluster.append(
      make('span', 'recipe-match-badge', match.totalCount === 0 ? '匹配度 —' : '匹配度 ' + match.matchPercent + '%'),
      make('span', 'recipe-cook-badge ' + (match.missingRequired ? 'is-missing-required' : 'is-cookable'),
        match.missingRequired ? '缺少必需食材' : '可做')
    );
    head.append(heading, scoreCluster);

    const overview = make('div', 'recipe-match-overview');
    const meter = make('div', 'recipe-match-meter');
    meter.setAttribute('role', 'img');
    meter.setAttribute('aria-label', match.totalCount === 0
      ? '没有列出所需食材，匹配度不适用'
      : '匹配度 ' + match.matchPercent + '%，命中 ' + match.matchedCount + ' / ' + match.totalCount + ' 种所需食材');
    const fill = make('span', 'recipe-match-meter-fill');
    fill.style.width = (match.totalCount === 0 ? 0 : match.matchPercent) + '%';
    meter.append(fill);
    overview.append(meter);

    const metaText = match.totalCount === 0
      ? '未列出所需食材（匹配度按 0% 处理，不视为缺少必需食材）。'
      : '命中 ' + match.matchedCount + ' / ' + match.totalCount + ' 种所需食材 · 缺少 ' + match.missingCount +
        ' 样' + (match.missingRequired ? '（其中必需 ' + match.missingRequiredIngredients.length + ' 样）' : '');
    overview.append(make('p', 'recipe-match-meta', metaText));

    if (match.missingRequired) {
      overview.append(make('p', 'recipe-required-note is-missing',
        '缺少必需食材：' + match.missingRequiredIngredients.join('、')));
    } else if (match.missingCount > 0) {
      overview.append(make('p', 'recipe-required-note is-ready',
        '必需食材已备齐，可做；另有 ' + match.missingCount + ' 样可选食材暂缺。'));
    } else {
      overview.append(make('p', 'recipe-required-note is-ready', '所需食材已备齐，可做。'));
    }

    const lists = make('div', 'recipe-match-lists');
    lists.append(
      createRecipeRequirementGroup('已命中食材', match.matchedIngredientDetails, 'is-hit'),
      createRecipeRequirementGroup('缺少食材', match.missingIngredientDetails, 'is-missing')
    );

    const stepsPanel = make('section', 'recipe-match-steps');
    stepsPanel.append(make('h3', 'recipe-section-title', '做法'));
    const steps = make('ol', 'recipe-steps');
    const recipeSteps = Array.isArray(recipe.steps) ? recipe.steps : [];
    if (recipeSteps.length === 0) {
      steps.append(make('li', '', '暂无步骤信息'));
    } else {
      recipeSteps.forEach(function (step) {
        steps.append(make('li', '', step));
      });
    }
    stepsPanel.append(steps);

    const notes = make('footer', 'recipe-notes');
    notes.append(
      make('span', 'recipe-notes-label', '备注'),
      make('p', '', recipe.notes || '暂无备注')
    );

    card.append(head, overview, lists, stepsPanel, notes);
    return card;
  }

  function createRecipeEmptyState(titleText, text, markText, actionHref, actionLabel) {
    const wrap = make('div', 'empty-state empty-state--rich recipe-empty-state');
    const mark = make('div', 'empty-state-mark', markText || '谱');
    mark.setAttribute('aria-hidden', 'true');
    wrap.append(mark, make('h2', 'empty-state-title', titleText), make('p', 'empty-state-text', text));
    if (actionHref && actionLabel) {
      const actions = make('div', 'empty-state-actions');
      const link = make('a', 'btn btn-primary btn-small', actionLabel);
      link.href = actionHref;
      actions.append(link);
      wrap.append(actions);
    }
    return wrap;
  }

  function updateRecipeFilterUi(counts) {
    const safeCounts = counts || { all: 0, cookable: 0, 'missing-one': 0 };
    dom.recipeFilters.querySelectorAll('[data-recipe-filter]').forEach(function (button) {
      const isActive = button.dataset.recipeFilter === recipeFilter;
      button.classList.toggle('is-active', isActive);
      button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
    dom.recipeFilters.querySelectorAll('[data-filter-count]').forEach(function (node) {
      const value = safeCounts[node.dataset.filterCount];
      setText(node, value === undefined ? 0 : value);
    });
  }

  function renderRecipesView() {
    const ingredients = Array.isArray(appState.ingredients) ? appState.ingredients : [];
    const recipes = Array.isArray(appState.recipes) ? appState.recipes : [];
    const hasStock = App.matching.hasAvailableStock(ingredients);
    const matches = hasStock && recipes.length > 0
      ? App.matching.matchRecipes(ingredients, recipes)
      : [];
    updateRecipeFilterUi(App.matching.getRecipeFilterCounts(matches));
    dom.recipeList.replaceChildren();

    if (!hasStock) {
      setText(dom.recipeSummary, '暂无库存 · 0 道可匹配');
      dom.recipeList.append(createRecipeEmptyState(
        '暂无库存，无法推荐',
        '先到库存首页添加或补充数量大于 0 的食材，再回来查看菜谱匹配结果。筛选入口仍然保留，但库存为空时不展示无意义的匹配。',
        '空',
        '#inventory',
        '去库存首页'
      ));
      return;
    }

    if (recipes.length === 0) {
      setText(dom.recipeSummary, '暂无菜谱数据');
      dom.recipeList.append(createRecipeEmptyState(
        '暂无菜谱数据',
        '当前数据里没有可匹配的菜谱。可导入包含 recipes 的 JSON 文件，或清除本地数据后刷新以重新获得 18 道内置菜谱初稿。',
        '谱'
      ));
      return;
    }

    const visible = App.matching.filterRecipeMatches(matches, recipeFilter);
    setText(dom.recipeSummary, '共 ' + matches.length + ' 道菜谱 · 当前筛选显示 ' + visible.length +
      ' 道 · 排序：缺必需食材靠后 → 匹配度降序 → 命中数降序 → 原顺序');

    if (visible.length === 0) {
      dom.recipeList.append(createRecipeEmptyState(
        '当前筛选下没有菜谱。',
        '可以切换到“全部”查看完整匹配结果；筛选只改变显示范围，不改变排序规则。',
        '筛'
      ));
      return;
    }

    visible.forEach(function (match, index) {
      dom.recipeList.append(createRecipeMatchCard(match, index));
    });
  }

  /* ── 添加 / 编辑食材表单 ─────────────────────────────────────── */

  function populateSelect(selectNode, values, placeholderText) {
    selectNode.replaceChildren();
    const placeholder = make('option', '', placeholderText);
    placeholder.value = '';
    selectNode.append(placeholder);
    values.forEach(function (value) {
      const option = make('option', '', value);
      option.value = value;
      selectNode.append(option);
    });
  }

  function populateFormSelects() {
    populateSelect(fieldControls.category, App.CATEGORIES, '请选择分类');
    populateSelect(fieldControls.unit, App.UNITS, '请选择单位');
  }

  function hideFormSummary() {
    dom.formErrors.hidden = true;
    dom.formErrors.replaceChildren();
  }

  function clearFieldError(field) {
    if (!fieldErrorNodes[field]) {
      return;
    }
    fieldErrorNodes[field].textContent = '';
    fieldErrorNodes[field].hidden = true;
    fieldControls[field].removeAttribute('aria-invalid');
    if (fieldWrappers[field]) {
      fieldWrappers[field].classList.remove('is-invalid');
    }
  }

  function clearAllFieldErrors() {
    FIELD_ORDER.forEach(clearFieldError);
  }

  function setFieldError(field, message) {
    if (!fieldErrorNodes[field]) {
      return;
    }
    fieldErrorNodes[field].textContent = message;
    fieldErrorNodes[field].hidden = false;
    fieldControls[field].setAttribute('aria-invalid', 'true');
    if (fieldWrappers[field]) {
      fieldWrappers[field].classList.add('is-invalid');
    }
  }

  function showFormSummary(title, messages, focusTarget) {
    dom.formErrors.replaceChildren();
    dom.formErrors.append(make('p', 'form-errors-title', title));
    const list = make('ul', 'form-errors-list');
    messages.forEach(function (message) {
      list.append(make('li', '', message));
    });
    dom.formErrors.append(list);
    dom.formErrors.hidden = false;
    if (focusTarget && typeof focusTarget.focus === 'function') {
      focusTarget.focus();
    } else {
      dom.formErrors.focus();
    }
  }

  function showFormValidationErrors(errors) {
    clearAllFieldErrors();
    hideFormSummary();

    const messages = [];
    let firstControl = null;
    FIELD_ORDER.forEach(function (field) {
      if (errors[field]) {
        setFieldError(field, errors[field]);
        messages.push(errors[field]);
        if (!firstControl) {
          firstControl = fieldControls[field];
        }
      }
    });

    if (messages.length > 0) {
      showFormSummary('请检查以下内容：', messages, firstControl);
    }
  }

  function showFormSaveError(message) {
    clearAllFieldErrors();
    hideFormSummary();
    showFormSummary('保存失败', [message], dom.formErrors);
  }

  function getRawFormValues() {
    return {
      name: fieldControls.name.value,
      category: fieldControls.category.value,
      quantity: fieldControls.quantity.value,
      unit: fieldControls.unit.value,
      purchaseDate: fieldControls.purchaseDate.value,
      shelfLifeDays: fieldControls.shelfLifeDays.value,
      expiryDate: fieldControls.expiryDate.value,
      note: fieldControls.note.value
    };
  }

  function getAutoExpiryDate() {
    const dateCheck = App.rules.validateDateString(fieldControls.purchaseDate.value, '购买日期');
    if (!dateCheck.valid) {
      return null;
    }
    const shelfRaw = fieldControls.shelfLifeDays.value.trim();
    if (shelfRaw === '') {
      return null;
    }
    const shelfNumber = Number(shelfRaw);
    if (!Number.isFinite(shelfNumber)) {
      return null;
    }
    return App.rules.calculateExpiryDate(dateCheck.value, shelfNumber);
  }

  function updateOverrideUi(autoExpiry) {
    dom.overridePanel.hidden = !editorState.expiryOverridden;
    const expiryWrapper = fieldWrappers.expiryDate;
    if (expiryWrapper) {
      expiryWrapper.classList.toggle('is-overridden', editorState.expiryOverridden);
    }

    if (!editorState.expiryOverridden) {
      return;
    }

    const current = fieldControls.expiryDate.value.trim();
    const autoText = autoExpiry || '暂不可计算（请检查购买日期与保质期天数）';
    dom.overrideMessage.textContent = (current
      ? '当前保留手动填写的到期日 ' + current + '；'
      : '当前到期日为空；') + '自动计算结果为 ' + autoText + '。';
  }

  function syncExpiryFromInputs() {
    const auto = getAutoExpiryDate();

    if (!editorState.expiryOverridden) {
      const nextValue = auto || '';
      if (fieldControls.expiryDate.value !== nextValue) {
        fieldControls.expiryDate.value = nextValue;
      }
      clearFieldError('expiryDate');
    }

    updateOverrideUi(auto);
  }

  function renderRecommendation(rec) {
    if (!rec) {
      dom.recommendationBox.dataset.source = 'idle';
      setText(dom.recommendationBadge, '等待输入');
      setText(dom.recommendationTitle, '填写食材名称后查看推荐');
      setText(dom.recommendationMessage, '先按名称关键词匹配；选择分类后，未命中时按分类兜底；未匹配不会自动填天数。');
      setText(dom.recommendationNote, '');
      dom.recommendationNote.hidden = true;
      return;
    }

    dom.recommendationBox.dataset.source = rec.source;
    if (rec.source === 'keyword') {
      setText(dom.recommendationBadge, '关键词命中');
    } else if (rec.source === 'category') {
      setText(dom.recommendationBadge, '分类兜底');
    } else {
      setText(dom.recommendationBadge, '未匹配');
    }

    setText(dom.recommendationTitle, rec.days === null ? '未匹配，请手动确认' : '推荐 ' + rec.days + ' 天');
    setText(dom.recommendationMessage, rec.message);

    const current = fieldControls.shelfLifeDays.value.trim();
    let note = '';
    if (rec.days !== null) {
      if (current !== '' && Number(current) !== rec.days) {
        note = '当前填写 ' + current + ' 天，与推荐不同（保留当前值）。';
      }
    } else if (current !== '') {
      note = '已手动填写 ' + current + ' 天，请确认。';
    }
    setText(dom.recommendationNote, note);
    dom.recommendationNote.hidden = note === '';
  }

  function refreshRecommendation(autoFill) {
    const name = fieldControls.name.value.trim();
    const category = fieldControls.category.value;

    // 没有名称时不做推荐：避免仅凭分类就给一个尚未命名的食材填天数。
    if (name === '') {
      if (autoFill && editorState.daysAuto) {
        fieldControls.shelfLifeDays.value = '';
        editorState.daysAuto = false;
      }
      renderRecommendation(null);
      if (autoFill) {
        syncExpiryFromInputs();
      }
      return;
    }

    /*
     * 名称一输入就调用阶段 2 的纯函数：
     * - 关键词命中：即使尚未选择分类也能给出推荐；
     * - 未知名称且尚未选择分类：recommendShelfLife(name, '') 返回 none，
     *   显示“未匹配，请手动确认”，不自动填天数；
     * - 选择分类后再次调用：关键词未命中时由分类兜底（这是阶段 2 的既定规则）。
     */
    const rec = App.rules.recommendShelfLife(name, category);
    if (autoFill) {
      if (rec.source === 'none') {
        if (editorState.daysAuto) {
          fieldControls.shelfLifeDays.value = '';
          editorState.daysAuto = false;
        }
      } else {
        fieldControls.shelfLifeDays.value = String(rec.days);
        editorState.daysAuto = true;
        clearFieldError('shelfLifeDays');
      }
    }

    renderRecommendation(rec);
    if (autoFill) {
      syncExpiryFromInputs();
    }
  }

  function handleIdentityChanged() {
    refreshRecommendation(true);
  }

  function handleShelfLifeChanged() {
    editorState.daysAuto = false;
    refreshRecommendation(false);
    syncExpiryFromInputs();
  }

  function handlePurchaseDateChanged() {
    syncExpiryFromInputs();
  }

  function handleExpiryDateInput() {
    editorState.expiryOverridden = true;
    updateOverrideUi(getAutoExpiryDate());
  }

  function handleRestoreExpiry() {
    editorState.expiryOverridden = false;
    syncExpiryFromInputs();
    if (fieldControls.expiryDate.value === '') {
      setFieldError('expiryDate', '请先填写有效的购买日期与保质期天数，系统才能自动计算到期日。');
    }
  }

  function handleAnyFieldEdit(event) {
    const field = event.target && event.target.name;
    if (field && fieldControls[field]) {
      clearFieldError(field);
    }
    if (!dom.formErrors.hidden) {
      hideFormSummary();
    }
  }

  function openEditor(editId) {
    const ingredient = editId ? App.inventory.getIngredientById(appState, editId) : null;
    if (editId && !ingredient) {
      return;
    }

    clearAllFieldErrors();
    hideFormSummary();

    editorState.mode = ingredient ? 'edit' : 'add';
    editorState.id = ingredient ? ingredient.id : null;
    editorState.daysAuto = false;
    editorState.expiryOverridden = false;

    setText(dom.editorModeLabel, ingredient ? '编辑食材' : '添加食材');
    setText(dom.saveIngredientButton, ingredient ? '保存修改' : '保存食材');
    setText(dom.editorInventoryCount, appState.ingredients.length);
    // 新增仍必须是正数；编辑已有食材允许 0，表示已用完但保留记录（阶段 4）。
    fieldControls.quantity.min = editorState.mode === 'edit' ? '0' : '0.01';

    if (ingredient) {
      fieldControls.name.value = ingredient.name;
      fieldControls.category.value = ingredient.category;
      fieldControls.quantity.value = String(ingredient.quantity);
      fieldControls.unit.value = ingredient.unit;
      fieldControls.purchaseDate.value = ingredient.purchaseDate;
      fieldControls.shelfLifeDays.value = String(ingredient.shelfLifeDays);
      fieldControls.expiryDate.value = ingredient.expiryDate;
      fieldControls.note.value = ingredient.note || '';
    } else {
      fieldControls.name.value = '';
      fieldControls.category.value = '';
      fieldControls.quantity.value = '';
      fieldControls.unit.value = '';
      fieldControls.purchaseDate.value = App.getRealToday();
      fieldControls.shelfLifeDays.value = '';
      fieldControls.expiryDate.value = '';
      fieldControls.note.value = '';
    }

    const auto = getAutoExpiryDate();
    if (ingredient) {
      editorState.expiryOverridden = ingredient.expiryDate !== '' &&
        (auto === null || ingredient.expiryDate !== auto);
    }

    refreshRecommendation(false);
    syncExpiryFromInputs();

    doc.title = (ingredient ? '编辑食材' : '添加食材') + ' · 家庭冰箱';
  }

  function buildIngredientFromForm(values) {
    return {
      id: editorState.id || App.inventory.createIngredientId(appState.ingredients),
      name: values.name,
      category: values.category,
      quantity: values.quantity,
      unit: values.unit,
      purchaseDate: values.purchaseDate,
      shelfLifeDays: values.shelfLifeDays,
      expiryDate: values.expiryDate,
      note: values.note
    };
  }

  function handleFormSubmit(event) {
    event.preventDefault();

    if (storageGuard.blocked) {
      showFormSaveError('当前处于数据保护模式，无法保存：' + storageGuard.message);
      return;
    }

    if (!editorState.expiryOverridden) {
      syncExpiryFromInputs();
    }

    const raw = getRawFormValues();
    const validation = App.inventory.validateIngredientForm(raw, {
      allowZeroQuantity: editorState.mode === 'edit'
    });
    if (!validation.valid) {
      showFormValidationErrors(validation.errors);
      return;
    }

    const wasEditing = editorState.mode === 'edit';
    const ingredient = buildIngredientFromForm(validation.values);
    const nextState = App.inventory.upsertIngredient(appState, ingredient);

    if (!App.storage.saveState(nextState)) {
      showFormSaveError('无法写入浏览器本地存储，本次修改没有保存。请检查隐私模式或存储空间后重试。');
      return;
    }

    appState = nextState;
    renderRecipesView();

    const messageTitle = wasEditing
      ? '已保存「' + ingredient.name + '」的修改。'
      : '「' + ingredient.name + '」已入库。';
    showInventoryFeedback('success', messageTitle, [
      '已写入本机 localStorage；列表与统计已更新。'
    ]);

    root.location.hash = '#inventory';
  }

  /* ── 事件绑定与启动 ─────────────────────────────────────────── */

  function bindEvents() {
    root.addEventListener('hashchange', function () {
      handleLocation(false);
    });

    dom.previewDate.addEventListener('change', handlePreviewChange);
    dom.previewReset.addEventListener('click', handlePreviewReset);

    dom.exportButton.addEventListener('click', handleExport);
    dom.importButton.addEventListener('click', function () {
      resetImportInput();
      dom.importFile.click();
    });
    dom.importFile.addEventListener('change', handleImportFileChange);
    dom.loadSamplesButton.addEventListener('click', loadSampleData);

    dom.recipeFilters.addEventListener('click', function (event) {
      const button = event.target && event.target.closest ? event.target.closest('[data-recipe-filter]') : null;
      if (!button || !dom.recipeFilters.contains(button)) {
        return;
      }
      const key = button.dataset.recipeFilter;
      if (!App.matching.RECIPE_FILTER_KEYS.includes(key)) {
        return;
      }
      recipeFilter = key;
      renderRecipesView();
    });

    dom.ingredientGrid.addEventListener('click', function (event) {
      const target = event.target && event.target.closest ? event.target.closest('[data-action]') : null;
      if (!target) {
        return;
      }
      if (target.dataset.action === 'consume') {
        event.preventDefault();
        requestConsumeIngredient(target.dataset.id);
      } else if (target.dataset.action === 'delete') {
        event.preventDefault();
        requestDeleteIngredient(target.dataset.id);
      } else if (target.dataset.action === 'load-samples') {
        event.preventDefault();
        loadSampleData();
      }
    });

    dom.confirmOk.addEventListener('click', handleConfirmOk);
    dom.confirmCancel.addEventListener('click', closeConfirmDialog);
    dom.confirmDialog.addEventListener('close', function () {
      pendingConfirmAction = null;
    });
    dom.confirmDialog.addEventListener('click', function (event) {
      if (event.target === dom.confirmDialog) {
        closeConfirmDialog();
      }
    });

    dom.consumeForm.addEventListener('submit', handleConsumeSubmit);
    dom.consumeCancel.addEventListener('click', closeConsumeDialog);
    dom.consumeDialog.addEventListener('close', function () {
      consumeTargetId = null;
      clearConsumeError();
    });
    dom.consumeDialog.addEventListener('click', function (event) {
      if (event.target === dom.consumeDialog) {
        closeConsumeDialog();
      }
    });
    dom.consumeQuantity.addEventListener('input', clearConsumeError);
    dom.consumeNote.addEventListener('input', clearConsumeError);

    dom.ingredientForm.addEventListener('input', handleAnyFieldEdit);
    dom.ingredientForm.addEventListener('change', handleAnyFieldEdit);
    dom.ingredientForm.addEventListener('submit', handleFormSubmit);

    fieldControls.name.addEventListener('input', handleIdentityChanged);
    fieldControls.category.addEventListener('change', handleIdentityChanged);
    fieldControls.shelfLifeDays.addEventListener('input', handleShelfLifeChanged);
    fieldControls.shelfLifeDays.addEventListener('change', handleShelfLifeChanged);
    fieldControls.purchaseDate.addEventListener('input', handlePurchaseDateChanged);
    fieldControls.purchaseDate.addEventListener('change', handlePurchaseDateChanged);
    fieldControls.expiryDate.addEventListener('input', handleExpiryDateInput);
    fieldControls.expiryDate.addEventListener('change', handleExpiryDateInput);
    dom.restoreExpiryButton.addEventListener('click', handleRestoreExpiry);
  }

  function init() {
    populateFormSelects();

    const initResult = App.storage.initializeStore();
    let initialState = initResult.state;
    let warning = initResult.warning;
    let writeProtected = Boolean(initResult.writeProtected);
    let recipeMigrationNotice = '';

    /*
     * 旧数据保护：
     * - store 层在 JSON / schema 无法识别时已返回 writeProtected 与内存样例；
     * - 若 state 顶层形状合法但字段不合法（例如缺字段的旧记录），这里复用阶段 3 的完整校验再次检查；
     * - 任何保护模式都不覆写原 localStorage，并暂停所有写操作，直到用户备份并清除旧键后刷新。
     */
    if (initResult.source === 'storage') {
      const storedCheck = App.inventory.validateStoredState(initialState);
      if (storedCheck.valid) {
        initialState = storedCheck.state;
        // 阶段 5 迁移：仅把阶段 1—4 的两道占位菜谱升级为 18 道内置菜谱，其他导入食谱保持原样。
        const upgradedRecipes = App.recipeLibrary.upgradeLegacyRecipes(initialState);
        if (upgradedRecipes.migrated) {
          initialState = upgradedRecipes.state;
          if (App.storage.saveState(initialState)) {
            recipeMigrationNotice = '已将旧版 2 道占位菜谱升级为 18 道内置菜谱初稿；库存与消耗历史未变。';
          } else {
            warning = '已将旧版 2 道占位菜谱在内存中升级为 18 道内置菜谱初稿，但写入 localStorage 失败；本地存储仍未改动，请检查存储设置后重试。';
          }
        }
      } else {
        writeProtected = true;
        const detail = storedCheck.errors.slice(0, 2).join(' ');
        warning = '检测到本地已有数据，但字段校验未通过' + (detail ? '（' + detail + '）' : '') +
          '。为保护原数据，本次未覆盖它，已暂停写入并临时展示内存样例。';
        initialState = App.sampleData.createSampleState(App.getRealToday());
      }
    }

    appState = initialState;

    let alertText = '';
    if (writeProtected) {
      storageGuard.blocked = true;
      storageGuard.message = (warning || '本地已有数据无法识别，为保护原数据已暂停写入。') +
        ' 已暂停写入与导出；请先备份并清除浏览器 localStorage 中的 fridge-keeper:v1:state，再刷新页面重新开始。';
      alertText = storageGuard.message;
      // 保护模式下页面只有内存样例，不能让它看起来像“原数据备份”。
      dom.exportButton.disabled = true;
      dom.exportButton.title = '数据保护模式下暂停导出：当前页面只是内存样例，不是你原来的数据。';
    } else if (warning) {
      alertText = warning;
    } else if (recipeMigrationNotice) {
      alertText = recipeMigrationNotice;
    }

    if (alertText) {
      dom.storageAlert.textContent = alertText;
      dom.storageAlert.hidden = false;
      // 首屏直接落在菜谱页时也能看到迁移 / 保护提示。
      dom.recipeStorageAlert.textContent = alertText;
      dom.recipeStorageAlert.hidden = false;
    } else {
      dom.storageAlert.hidden = true;
      dom.recipeStorageAlert.hidden = true;
    }

    bindEvents();
    handleLocation(true);
  }

  init();
})(globalThis, document);
