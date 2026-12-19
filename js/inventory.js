/*
 * 家庭冰箱 · 库存数据操作与表单 / 导入校验（阶段 3；阶段 4 增加消耗联动）
 *
 * 本模块只做数据层的事情，不操作 DOM、不读写浏览器存储：
 * - 入库表单校验与规范化；
 * - 统计卡口径（total / expiring / expired）；
 * - 导出 JSON 顶层结构构造、导入 JSON 校验与规范化；
 * - 食材新增 / 编辑 / 删除 / 合并样例的不可变 state 更新；
 * - 消耗输入校验、库存扣减、消耗历史记录、按 consumedAt 倒序排序；
 * - 唯一 id 生成。
 *
 * 规则计算（保质期推荐、到期日、临期分级）统一复用 js/rules.js，不在这里重写规则表。
 */
(function (root) {
  'use strict';

  const App = root.FridgeKeeper;
  if (!App || !App.rules || !Array.isArray(App.CATEGORIES) || !Array.isArray(App.UNITS)) {
    throw new Error('请先加载 js/data-model.js 与 js/rules.js，再加载 js/inventory.js。');
  }

  const rules = App.rules;
  const hasOwn = Object.prototype.hasOwnProperty;
  // 阶段 4：旧版 JSON 缺少 consumptionHistory 时按空数组兼容，因此它不在此强制列表中。
  const REQUIRED_TOP_LEVEL = ['schemaVersion', 'exportedAt', 'ingredients', 'recipes'];
  const REQUIRED_CONSUMPTION_FIELDS = [
    'id', 'ingredientId', 'ingredientName', 'quantity', 'unit', 'consumedAt'
  ];
  /*
   * 数量使用“最多 6 位小数、最大 9,000,000,000”的十进制定点口径：
   * - 6 位小数 × 10^6 后为整数；最高 9e9 × 1e6 = 9e15，小于 Number.MAX_SAFE_INTEGER；
   * - 扣减在整数刻度上完成，避免二进制浮点误差与“超大数 - 1 不变”的静默错误；
   * - 超出该范围的旧数据 / 输入会被校验拒绝，不再依靠绝对容差接受超过库存的数量。
   */
  const QUANTITY_SCALE = 1000000;
  const QUANTITY_MAX_DECIMALS = 6;
  const MAX_QUANTITY = 9000000000;
  const ISO_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/;

  function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function isNonEmptyString(value) {
    return typeof value === 'string' && value.trim() !== '';
  }

  function normalizeNameKey(value) {
    return typeof value === 'string' ? value.trim().toLowerCase() : '';
  }

  /**
   * 严格 ISO 8601 时间戳校验：必须有日期、时间与 Z / ±HH:MM 时区；
   * 日期部分还必须是真实存在的日历日期（因此 2026-02-30T…、纯日期 2026-12-19 均拒绝）。
   */
  function isValidIsoTimestamp(value) {
    if (typeof value !== 'string') {
      return false;
    }
    const text = value.trim();
    const match = ISO_TIMESTAMP_PATTERN.exec(text);
    if (!match) {
      return false;
    }

    const datePart = match[1] + '-' + match[2] + '-' + match[3];
    if (!rules.validateDateString(datePart).valid) {
      return false;
    }

    if (Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6]) > 59) {
      return false;
    }

    const zone = match[8];
    if (zone !== 'Z') {
      const zoneHours = Number(zone.slice(1, 3));
      const zoneMinutes = Number(zone.slice(4, 6));
      if (zoneHours > 23 || zoneMinutes > 59) {
        return false;
      }
    }

    return !Number.isNaN(Date.parse(text));
  }

  function toNumber(rawValue) {
    if (typeof rawValue === 'number') {
      return rawValue;
    }
    if (typeof rawValue === 'string' && rawValue.trim() !== '') {
      return Number(rawValue.trim());
    }
    return NaN;
  }

  /**
   * 将数量解析为整数刻度（1 个刻度 = 0.000001）。
   * 仅接受 [0, MAX_QUANTITY] 且最多 6 位小数的有限数字（数字或数字字符串）；
   * 不可解析 / 超上限 / 精度过高时返回 null，由调用方给出具体错误。
   */
  function parseQuantityScaled(rawValue) {
    const number = toNumber(rawValue);
    if (!Number.isFinite(number) || number < 0 || number > MAX_QUANTITY) {
      return null;
    }
    if (Number(number.toFixed(QUANTITY_MAX_DECIMALS)) !== number) {
      return null;
    }
    const scaled = Math.round(number * QUANTITY_SCALE);
    return Number.isSafeInteger(scaled) ? scaled : null;
  }

  function quantityErrorMessage(prefix) {
    return prefix + '必须是最多 ' + QUANTITY_MAX_DECIMALS + ' 位小数、且不超过 ' + MAX_QUANTITY + ' 的数字。';
  }

  function cloneIngredient(ingredient) {
    return {
      id: ingredient.id,
      name: ingredient.name,
      category: ingredient.category,
      quantity: ingredient.quantity,
      unit: ingredient.unit,
      purchaseDate: ingredient.purchaseDate,
      shelfLifeDays: ingredient.shelfLifeDays,
      expiryDate: ingredient.expiryDate,
      note: ingredient.note
    };
  }

  function cloneRecipe(recipe) {
    return {
      id: recipe.id,
      name: recipe.name,
      ingredients: recipe.ingredients.map(function (item) {
        return { name: item.name, required: item.required };
      }),
      steps: recipe.steps.slice(),
      notes: recipe.notes
    };
  }

  function cloneConsumptionRecord(record) {
    return {
      id: record.id,
      ingredientId: record.ingredientId,
      ingredientName: record.ingredientName,
      quantity: record.quantity,
      unit: record.unit,
      consumedAt: record.consumedAt,
      note: typeof record.note === 'string' ? record.note : ''
    };
  }

  /* ── 入库 / 编辑表单校验 ─────────────────────────────────────── */

  /**
   * 校验并规范化添加 / 编辑表单的原始输入。
   * 错误对象以字段名为 key；values 仅在 valid 时用于保存。
   *
   * @param {object} raw 原始表单值，可能全是字符串
   * @param {{allowZeroQuantity?: boolean}} [options]
   *   阶段 4：编辑已有食材时允许数量为 0（消耗后的零库存），新增仍要求正数。
   * @returns {{valid: boolean, errors: Object<string,string>, values: object}}
   */
  function validateIngredientForm(raw, options) {
    const input = isPlainObject(raw) ? raw : {};
    const allowZeroQuantity = Boolean(options && options.allowZeroQuantity);
    const errors = {};

    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (name === '') {
      errors.name = '请输入食材名称。';
    }

    const category = typeof input.category === 'string' ? input.category.trim() : '';
    if (category === '') {
      errors.category = '请选择分类。';
    } else if (!App.CATEGORIES.includes(category)) {
      errors.category = '分类必须为：' + App.CATEGORIES.join('、') + '。';
    }

    const unit = typeof input.unit === 'string' ? input.unit.trim() : '';
    if (unit === '') {
      errors.unit = '请选择单位。';
    } else if (!App.UNITS.includes(unit)) {
      errors.unit = '单位必须为：' + App.UNITS.join('、') + '。';
    }

    const quantityRaw = input.quantity;
    let quantity = NaN;
    if (quantityRaw === '' || quantityRaw === null || quantityRaw === undefined) {
      errors.quantity = '请输入数量。';
    } else {
      quantity = toNumber(quantityRaw);
      if (!Number.isFinite(quantity)) {
        errors.quantity = '数量必须是有效数字。';
      } else if (quantity < 0) {
        errors.quantity = allowZeroQuantity ? '数量不能为负数。' : '数量必须为正数。';
      } else if (quantity === 0) {
        if (!allowZeroQuantity) {
          errors.quantity = '数量必须为正数。';
        }
      } else if (quantity > MAX_QUANTITY) {
        errors.quantity = '数量不能超过 ' + MAX_QUANTITY + '。';
      } else if (parseQuantityScaled(quantity) === null) {
        errors.quantity = '数量最多保留 ' + QUANTITY_MAX_DECIMALS + ' 位小数。';
      }
    }

    let shelfLifeDays = NaN;
    const shelfRaw = input.shelfLifeDays;
    if (shelfRaw === '' || shelfRaw === null || shelfRaw === undefined) {
      errors.shelfLifeDays = '请输入保质期天数。';
    } else {
      shelfLifeDays = toNumber(shelfRaw);
      const daysCheck = rules.validateShelfLifeDays(shelfLifeDays);
      if (!daysCheck.valid) {
        errors.shelfLifeDays = daysCheck.error;
      }
    }

    const purchaseCheck = rules.validateDateString(input.purchaseDate, '购买日期');
    if (!purchaseCheck.valid) {
      errors.purchaseDate = purchaseCheck.error;
    }

    const expiryCheck = rules.validateDateString(input.expiryDate, '到期日期');
    if (!expiryCheck.valid) {
      errors.expiryDate = expiryCheck.error;
    }

    let note = '';
    if (input.note !== undefined && input.note !== null) {
      if (typeof input.note !== 'string') {
        errors.note = '备注必须是文本。';
      } else {
        note = input.note.trim();
      }
    }

    return {
      valid: Object.keys(errors).length === 0,
      errors: errors,
      values: {
        name: name,
        category: category,
        quantity: quantity,
        unit: unit,
        purchaseDate: purchaseCheck.valid ? purchaseCheck.value : null,
        shelfLifeDays: shelfLifeDays,
        expiryDate: expiryCheck.valid ? expiryCheck.value : null,
        note: note
      }
    };
  }

  /* ── 统计与状态 ──────────────────────────────────────────────── */

  function getIngredientStatus(ingredient, previewDate) {
    if (!isPlainObject(ingredient) || typeof ingredient.expiryDate !== 'string') {
      return null;
    }
    return rules.getExpiryStatus(ingredient.expiryDate, previewDate);
  }

  /**
   * 统计口径：
   * - total：全部食材条数；
   * - expiring：daysLeft 为 1—7 天（urgent + near），不含已过期；
   * - expired：daysLeft ≤ 0。
   * 均按 previewDate 计算；previewDate 省略时按真实今天。
   */
  function computeInventoryStats(ingredients, previewDate) {
    const list = Array.isArray(ingredients) ? ingredients : [];
    const stats = { total: list.length, expiring: 0, expired: 0 };

    list.forEach(function (ingredient) {
      const status = getIngredientStatus(ingredient, previewDate);
      if (!status) {
        return;
      }
      if (status.level === 'expired') {
        stats.expired += 1;
      } else if (status.level === 'urgent' || status.level === 'near') {
        stats.expiring += 1;
      }
    });

    return stats;
  }

  /* ── state 不可变更新 ───────────────────────────────────────── */

  function upsertIngredient(state, ingredient) {
    const ingredients = Array.isArray(state.ingredients) ? state.ingredients.slice() : [];
    const index = ingredients.findIndex(function (item) {
      return item && item.id === ingredient.id;
    });

    if (index >= 0) {
      ingredients[index] = ingredient;
    } else {
      ingredients.push(ingredient);
    }

    return Object.assign({}, state, { ingredients: ingredients });
  }

  function removeIngredient(state, ingredientId) {
    const ingredients = Array.isArray(state.ingredients) ? state.ingredients : [];
    return Object.assign({}, state, {
      ingredients: ingredients.filter(function (item) {
        return !item || item.id !== ingredientId;
      })
    });
  }

  function getIngredientById(state, ingredientId) {
    const ingredients = state && Array.isArray(state.ingredients) ? state.ingredients : [];
    return ingredients.find(function (item) {
      return item && item.id === ingredientId;
    }) || null;
  }

  /* ── 阶段 4：消耗校验、库存扣减与消耗历史 ───────────────────── */

  function formatQuantityNumber(value) {
    if (!Number.isFinite(value)) {
      return '—';
    }
    return String(Number(value.toPrecision(12)));
  }

  /**
   * 校验一次消耗输入。只读取食材当前数量与单位，不在消耗时接受单位修改。
   * 消耗数量必须为正数且不得超过当前库存；库存为 0 时直接拒绝。
   * 数量采用 6 位小数定点口径：先转成整数刻度再比较 / 扣减，不用容差放行超过库存的数。
   *
   * @param {{quantity?: string|number, note?: string}|string|number} raw
   * @param {object} ingredient 当前食材记录
   * @returns {{valid:boolean, errors:Object<string,string>, values:{quantity:number, note:string}}}
   */
  function validateConsumptionInput(raw, ingredient) {
    const input = isPlainObject(raw) ? raw : { quantity: raw, note: '' };
    const errors = {};
    const available = ingredient && typeof ingredient.quantity === 'number' ? ingredient.quantity : NaN;
    const availableScaled = parseQuantityScaled(available);
    const unit = ingredient && typeof ingredient.unit === 'string' ? ingredient.unit : '';
    let amount = NaN;

    if (!Number.isFinite(available) || available <= 0) {
      errors.quantity = '当前库存为 0，无法消耗。';
    } else if (availableScaled === null) {
      errors.quantity = '当前库存数值无效（需最多 ' + QUANTITY_MAX_DECIMALS + ' 位小数且不超过 ' +
        MAX_QUANTITY + '），无法消耗。';
    } else {
      const quantityRaw = input.quantity;
      if (quantityRaw === '' || quantityRaw === null || quantityRaw === undefined ||
          (typeof quantityRaw === 'string' && quantityRaw.trim() === '')) {
        errors.quantity = '请输入消耗数量。';
      } else {
        amount = toNumber(quantityRaw);
        if (!Number.isFinite(amount)) {
          errors.quantity = '消耗数量必须是有效数字。';
        } else if (amount <= 0) {
          errors.quantity = '消耗数量必须为正数。';
        } else if (amount > MAX_QUANTITY) {
          errors.quantity = '消耗数量不能超过 ' + MAX_QUANTITY + '。';
        } else {
          const amountScaled = parseQuantityScaled(amount);
          if (amountScaled === null) {
            errors.quantity = '消耗数量最多保留 ' + QUANTITY_MAX_DECIMALS + ' 位小数。';
          } else if (amountScaled > availableScaled) {
            errors.quantity = '消耗数量不能超过当前库存（当前库存 ' +
              formatQuantityNumber(available) + ' ' + unit + '）。';
          } else {
            amount = amountScaled / QUANTITY_SCALE;
          }
        }
      }
    }

    let note = '';
    if (input.note !== undefined && input.note !== null) {
      if (typeof input.note !== 'string') {
        errors.note = '消耗备注必须是文本。';
      } else {
        note = input.note.trim();
      }
    }

    return {
      valid: Object.keys(errors).length === 0,
      errors: errors,
      values: { quantity: amount, note: note }
    };
  }

  /** 生成不与现有消耗记录冲突的 id（crypto.randomUUID 可用时优先使用）。 */
  function createConsumptionId(existingHistory) {
    const ids = new Set((Array.isArray(existingHistory) ? existingHistory : [])
      .map(function (item) { return item && item.id; })
      .filter(Boolean));

    for (let attempt = 0; attempt < 20; attempt += 1) {
      let token;
      if (root.crypto && typeof root.crypto.randomUUID === 'function') {
        token = root.crypto.randomUUID();
      } else {
        token = Date.now().toString(36) + '-' +
          Math.random().toString(36).slice(2, 10) + '-' + attempt;
      }
      const id = 'cons-' + token;
      if (!ids.has(id)) {
        return id;
      }
    }

    let suffix = 1;
    let fallback = 'cons-' + Date.now().toString(36);
    while (ids.has(fallback)) {
      suffix += 1;
      fallback = 'cons-' + Date.now().toString(36) + '-' + suffix;
    }
    return fallback;
  }

  /**
   * 记录一次消耗：校验 → 扣减库存 → 写入消耗历史快照（名称 / 单位）。
   * 返回新 state，不修改传入 state；任何校验失败都不产生新 state 或历史。
   * consumedAt 省略时取真实当前时间；调用方不应传入 previewDate。
   *
   * @param {object} state 当前 state
   * @param {string} ingredientId 食材 id
   * @param {{quantity?:string|number, note?:string}|string|number} rawInput 消耗输入
   * @param {string} [consumedAt] 真实当前时间 ISO 8601（测试可显式注入）
   * @returns {{ok:boolean, errors:Object<string,string>, state:object|null, record:object|null, remainingQuantity:number|null}}
   */
  function consumeIngredient(state, ingredientId, rawInput, consumedAt) {
    if (!isPlainObject(state)) {
      return { ok: false, errors: { general: '当前库存状态无效。' }, state: null, record: null, remainingQuantity: null };
    }

    const ingredient = getIngredientById(state, ingredientId);
    if (!ingredient) {
      return { ok: false, errors: { general: '未找到要消耗的食材。' }, state: null, record: null, remainingQuantity: null };
    }

    let timestamp;
    if (consumedAt === undefined) {
      timestamp = new Date().toISOString();
    } else if (isValidIsoTimestamp(consumedAt)) {
      timestamp = consumedAt.trim();
    } else {
      return {
        ok: false,
        errors: { general: '消耗时间必须是有效的 ISO 8601 时间字符串。' },
        state: null,
        record: null,
        remainingQuantity: null
      };
    }

    const check = validateConsumptionInput(rawInput, ingredient);
    if (!check.valid) {
      return { ok: false, errors: check.errors, state: null, record: null, remainingQuantity: null };
    }

    const availableScaled = parseQuantityScaled(ingredient.quantity);
    const amountScaled = parseQuantityScaled(check.values.quantity);
    if (availableScaled === null || amountScaled === null || amountScaled > availableScaled) {
      return {
        ok: false,
        errors: { quantity: '消耗数量不能超过当前库存。' },
        state: null,
        record: null,
        remainingQuantity: null
      };
    }
    const remaining = (availableScaled - amountScaled) / QUANTITY_SCALE;

    const record = {
      id: createConsumptionId(state.consumptionHistory),
      ingredientId: ingredient.id,
      ingredientName: ingredient.name,
      quantity: check.values.quantity,
      unit: ingredient.unit,
      consumedAt: timestamp,
      note: check.values.note
    };

    const nextIngredients = (Array.isArray(state.ingredients) ? state.ingredients : []).map(function (item) {
      if (!item || item.id !== ingredientId) {
        return item;
      }
      return Object.assign({}, item, { quantity: remaining });
    });
    const nextHistory = (Array.isArray(state.consumptionHistory) ? state.consumptionHistory.slice() : [])
      .concat([record]);

    return {
      ok: true,
      errors: {},
      state: Object.assign({}, state, {
        ingredients: nextIngredients,
        consumptionHistory: nextHistory
      }),
      record: record,
      remainingQuantity: remaining
    };
  }

  /**
   * 按 consumedAt 倒序返回消耗历史副本；同一时间戳时，后写入（数组索引较大）的优先。
   * 不修改原数组；无效时间排在最后。previewDate 不参与排序。
   */
  function sortConsumptionHistory(history) {
    const list = (Array.isArray(history) ? history : []).map(function (record, index) {
      return { record: record, index: index };
    });
    list.sort(function (left, right) {
      const leftTime = Date.parse(left.record && left.record.consumedAt);
      const rightTime = Date.parse(right.record && right.record.consumedAt);
      const safeLeft = Number.isNaN(leftTime) ? -Infinity : leftTime;
      const safeRight = Number.isNaN(rightTime) ? -Infinity : rightTime;
      if (safeLeft !== safeRight) {
        return safeRight - safeLeft;
      }
      return right.index - left.index;
    });
    return list.map(function (entry) { return entry.record; });
  }

  /** 生成不与现有食材冲突的 id（crypto.randomUUID 可用时优先使用）。 */
  function createIngredientId(existingIngredients) {
    const ids = new Set((Array.isArray(existingIngredients) ? existingIngredients : [])
      .map(function (item) { return item && item.id; })
      .filter(Boolean));

    for (let attempt = 0; attempt < 20; attempt += 1) {
      let token;
      if (root.crypto && typeof root.crypto.randomUUID === 'function') {
        token = root.crypto.randomUUID();
      } else {
        token = Date.now().toString(36) + '-' +
          Math.random().toString(36).slice(2, 10) + '-' + attempt;
      }
      const id = 'ing-' + token;
      if (!ids.has(id)) {
        return id;
      }
    }

    let suffix = 1;
    let fallback = 'ing-' + Date.now().toString(36);
    while (ids.has(fallback)) {
      suffix += 1;
      fallback = 'ing-' + Date.now().toString(36) + '-' + suffix;
    }
    return fallback;
  }

  /**
   * 合并缺失的样例食材：按 id 或同名跳过（不覆盖已有记录、不重复添加）。
   * 返回新 state 与实际添加数量；不修改传入 state / samples。
   */
  function addMissingSampleIngredients(state, sampleIngredients) {
    const existing = Array.isArray(state.ingredients) ? state.ingredients : [];
    const existingIds = new Set();
    const existingNames = new Set();
    existing.forEach(function (item) {
      if (item && typeof item.id === 'string') {
        existingIds.add(item.id);
      }
      const nameKey = normalizeNameKey(item && item.name);
      if (nameKey) {
        existingNames.add(nameKey);
      }
    });

    const added = [];
    (Array.isArray(sampleIngredients) ? sampleIngredients : []).forEach(function (sample) {
      if (!isPlainObject(sample)) {
        return;
      }
      const nameKey = normalizeNameKey(sample.name);
      if (existingIds.has(sample.id) || (nameKey && existingNames.has(nameKey))) {
        return;
      }
      added.push(cloneIngredient(sample));
      existingIds.add(sample.id);
      if (nameKey) {
        existingNames.add(nameKey);
      }
    });

    return {
      state: Object.assign({}, state, { ingredients: existing.concat(added) }),
      addedCount: added.length
    };
  }

  /* ── 导出 JSON ──────────────────────────────────────────────── */

  /**
   * 构造导出 / 导入的顶层对象。只包含契约的 5 个顶层字段；
   * 不透传 state 里的内部字段，更不会包含 previewDate。
   *
   * @param {object} state 当前 state
   * @param {string} [exportedAt] 真实导出时间 ISO 8601；省略时取当前时间
   */
  function createExportEnvelope(state, exportedAt) {
    const safeState = isPlainObject(state) ? state : App.createEmptyState();
    const timestamp = typeof exportedAt === 'string' && exportedAt.trim() !== ''
      ? exportedAt
      : new Date().toISOString();

    return {
      schemaVersion: App.SCHEMA_VERSION,
      exportedAt: timestamp,
      ingredients: (Array.isArray(safeState.ingredients) ? safeState.ingredients : [])
        .filter(isPlainObject)
        .map(cloneIngredient),
      recipes: (Array.isArray(safeState.recipes) ? safeState.recipes : [])
        .filter(isPlainObject)
        .map(cloneRecipe),
      consumptionHistory: (Array.isArray(safeState.consumptionHistory) ? safeState.consumptionHistory : [])
        .filter(isPlainObject)
        .map(cloneConsumptionRecord)
    };
  }

  /* ── 导入 JSON 校验 ─────────────────────────────────────────── */

  function requirePresent(errors, record, field, pathLabel) {
    if (!hasOwn.call(record, field)) {
      errors.push(pathLabel + '.' + field + ' 缺失。');
      return false;
    }
    return true;
  }

  function validateIngredientRecord(record, pathLabel) {
    const errors = [];

    if (!isPlainObject(record)) {
      return { errors: [pathLabel + ' 必须是对象。'], value: null };
    }

    App.INGREDIENT_FIELDS.forEach(function (field) {
      requirePresent(errors, record, field, pathLabel);
    });

    const checked = {
      id: null,
      name: null,
      category: null,
      quantity: null,
      unit: null,
      purchaseDate: null,
      shelfLifeDays: null,
      expiryDate: null,
      note: null
    };

    if (hasOwn.call(record, 'id')) {
      if (!isNonEmptyString(record.id)) {
        errors.push(pathLabel + '.id 必须是非空字符串。');
      } else {
        checked.id = record.id.trim();
      }
    }

    if (hasOwn.call(record, 'name')) {
      if (!isNonEmptyString(record.name)) {
        errors.push(pathLabel + '.name 必须是非空字符串。');
      } else {
        checked.name = record.name.trim();
      }
    }

    if (hasOwn.call(record, 'category')) {
      if (typeof record.category !== 'string' || !App.CATEGORIES.includes(record.category)) {
        errors.push(pathLabel + '.category 必须是分类枚举之一：' + App.CATEGORIES.join('、') + '。');
      } else {
        checked.category = record.category;
      }
    }

    if (hasOwn.call(record, 'quantity')) {
      if (typeof record.quantity !== 'number' || !Number.isFinite(record.quantity) || record.quantity < 0) {
        errors.push(pathLabel + '.quantity 必须是大于或等于 0 的数字。');
      } else if (parseQuantityScaled(record.quantity) === null) {
        errors.push(pathLabel + '.quantity ' + quantityErrorMessage('')); 
      } else {
        checked.quantity = record.quantity;
      }
    }

    if (hasOwn.call(record, 'unit')) {
      if (typeof record.unit !== 'string' || !App.UNITS.includes(record.unit)) {
        errors.push(pathLabel + '.unit 必须是单位枚举之一：' + App.UNITS.join('、') + '。');
      } else {
        checked.unit = record.unit;
      }
    }

    if (hasOwn.call(record, 'purchaseDate')) {
      const dateCheck = rules.validateDateString(record.purchaseDate, pathLabel + '.purchaseDate');
      if (!dateCheck.valid) {
        errors.push(dateCheck.error);
      } else {
        checked.purchaseDate = dateCheck.value;
      }
    }

    if (hasOwn.call(record, 'shelfLifeDays')) {
      const daysCheck = rules.validateShelfLifeDays(record.shelfLifeDays);
      if (!daysCheck.valid) {
        errors.push(pathLabel + '.shelfLifeDays：' + daysCheck.error);
      } else {
        checked.shelfLifeDays = daysCheck.value;
      }
    }

    if (hasOwn.call(record, 'expiryDate')) {
      const dateCheck = rules.validateDateString(record.expiryDate, pathLabel + '.expiryDate');
      if (!dateCheck.valid) {
        errors.push(dateCheck.error);
      } else {
        checked.expiryDate = dateCheck.value;
      }
    }

    if (hasOwn.call(record, 'note')) {
      if (typeof record.note !== 'string') {
        errors.push(pathLabel + '.note 必须是字符串。');
      } else {
        checked.note = record.note;
      }
    }

    return {
      errors: errors,
      value: errors.length === 0 ? cloneIngredient(checked) : null
    };
  }

  function validateRecipeRecord(record, pathLabel) {
    const errors = [];

    if (!isPlainObject(record)) {
      return { errors: [pathLabel + ' 必须是对象。'], value: null };
    }

    App.RECIPE_FIELDS.forEach(function (field) {
      requirePresent(errors, record, field, pathLabel);
    });

    let id = null;
    let name = null;
    let ingredients = [];
    let steps = [];
    let notes = '';

    if (hasOwn.call(record, 'id')) {
      if (!isNonEmptyString(record.id)) {
        errors.push(pathLabel + '.id 必须是非空字符串。');
      } else {
        id = record.id.trim();
      }
    }

    if (hasOwn.call(record, 'name')) {
      if (!isNonEmptyString(record.name)) {
        errors.push(pathLabel + '.name 必须是非空字符串。');
      } else {
        name = record.name.trim();
      }
    }

    if (hasOwn.call(record, 'ingredients')) {
      if (!Array.isArray(record.ingredients)) {
        errors.push(pathLabel + '.ingredients 必须是数组。');
      } else {
        record.ingredients.forEach(function (item, index) {
          const itemPath = pathLabel + '.ingredients[' + index + ']';
          if (!isPlainObject(item)) {
            errors.push(itemPath + ' 必须是对象。');
            return;
          }
          App.RECIPE_INGREDIENT_FIELDS.forEach(function (field) {
            requirePresent(errors, item, field, itemPath);
          });
          if (hasOwn.call(item, 'name') && !isNonEmptyString(item.name)) {
            errors.push(itemPath + '.name 必须是非空字符串。');
          }
          if (hasOwn.call(item, 'required') && typeof item.required !== 'boolean') {
            errors.push(itemPath + '.required 必须是布尔值。');
          }
          if (isNonEmptyString(item.name) && typeof item.required === 'boolean') {
            ingredients.push({ name: item.name.trim(), required: item.required });
          }
        });
      }
    }

    if (hasOwn.call(record, 'steps')) {
      if (!Array.isArray(record.steps)) {
        errors.push(pathLabel + '.steps 必须是字符串数组。');
      } else {
        record.steps.forEach(function (step, index) {
          if (typeof step !== 'string') {
            errors.push(pathLabel + '.steps[' + index + '] 必须是字符串。');
          } else {
            steps.push(step);
          }
        });
      }
    }

    if (hasOwn.call(record, 'notes')) {
      if (typeof record.notes !== 'string') {
        errors.push(pathLabel + '.notes 必须是字符串。');
      } else {
        notes = record.notes;
      }
    }

    return {
      errors: errors,
      value: errors.length === 0 ? { id: id, name: name, ingredients: ingredients, steps: steps, notes: notes } : null
    };
  }

  function validateConsumptionRecord(record, pathLabel) {
    const errors = [];

    if (!isPlainObject(record)) {
      return { errors: [pathLabel + ' 必须是对象。'], value: null };
    }

    // note 是阶段 4 新增字段；旧版六字段记录缺少 note 时按空字符串兼容。
    REQUIRED_CONSUMPTION_FIELDS.forEach(function (field) {
      requirePresent(errors, record, field, pathLabel);
    });

    ['id', 'ingredientId', 'ingredientName'].forEach(function (field) {
      if (hasOwn.call(record, field) && !isNonEmptyString(record[field])) {
        errors.push(pathLabel + '.' + field + ' 必须是非空字符串。');
      }
    });

    if (hasOwn.call(record, 'quantity')) {
      if (typeof record.quantity !== 'number' || !Number.isFinite(record.quantity) || record.quantity <= 0) {
        errors.push(pathLabel + '.quantity 必须是正数。');
      } else if (parseQuantityScaled(record.quantity) === null) {
        errors.push(pathLabel + '.quantity ' + quantityErrorMessage(''));
      }
    }

    if (hasOwn.call(record, 'unit') && !App.UNITS.includes(record.unit)) {
      errors.push(pathLabel + '.unit 必须是单位枚举之一：' + App.UNITS.join('、') + '。');
    }

    if (hasOwn.call(record, 'consumedAt') && !isValidIsoTimestamp(record.consumedAt)) {
      errors.push(pathLabel + '.consumedAt 必须是有效的 ISO 8601 时间字符串。');
    }

    if (hasOwn.call(record, 'note') && typeof record.note !== 'string') {
      errors.push(pathLabel + '.note 必须是字符串。');
    }

    return {
      errors: errors,
      value: errors.length === 0 ? cloneConsumptionRecord(record) : null
    };
  }

  /**
   * 校验导入 JSON。只读取 payload，不修改任何数据。
   * 顶层字段缺失 / schemaVersion 不支持 / 数组或记录类型错误 → valid:false + 中文 errors；
   * 合法 → state 仅保留 state 的 4 个字段，且 re-normalized。未知字段（包括 previewDate）被忽略。
   */
  function validateImportPayload(payload) {
    const errors = [];
    const warnings = [];

    if (!isPlainObject(payload)) {
      return {
        valid: false,
        errors: ['导入数据的顶层必须是一个 JSON 对象。'],
        warnings: [],
        state: null
      };
    }

    const legacyMissingHistory = !hasOwn.call(payload, 'consumptionHistory');
    if (legacyMissingHistory) {
      warnings.push('旧版 JSON 未包含 consumptionHistory，已按空数组处理。');
    }

    REQUIRED_TOP_LEVEL.forEach(function (field) {
      if (!hasOwn.call(payload, field)) {
        errors.push('缺少顶层字段：' + field + '。');
      }
    });

    if (hasOwn.call(payload, 'schemaVersion')) {
      if (typeof payload.schemaVersion !== 'number') {
        errors.push('schemaVersion 必须是数字 1。');
      } else if (payload.schemaVersion !== App.SCHEMA_VERSION) {
        errors.push('不支持的 schemaVersion：' + payload.schemaVersion + '；当前仅支持 ' + App.SCHEMA_VERSION + '。');
      }
    }

    if (hasOwn.call(payload, 'exportedAt')) {
      if (!isValidIsoTimestamp(payload.exportedAt)) {
        errors.push('exportedAt 必须是有效的 ISO 8601 时间字符串。');
      }
    }

    function collectArray(field, validator, labelSingular) {
      if (!hasOwn.call(payload, field)) {
        return [];
      }
      if (!Array.isArray(payload[field])) {
        errors.push(field + ' 必须是数组。');
        return [];
      }
      const values = [];
      const ids = new Set();
      payload[field].forEach(function (item, index) {
        const pathLabel = field + '[' + index + ']';
        const checked = validator(item, pathLabel);
        errors.push.apply(errors, checked.errors);
        if (checked.value !== null) {
          if (ids.has(checked.value.id)) {
            errors.push(pathLabel + '.id 与同数组内前面的记录重复：' + checked.value.id + '。');
          } else {
            ids.add(checked.value.id);
            values.push(checked.value);
          }
        }
      });
      return values;
    }

    const ingredients = collectArray('ingredients', validateIngredientRecord, '食材');
    const recipes = collectArray('recipes', validateRecipeRecord, '菜谱');
    const consumptionHistory = collectArray('consumptionHistory', validateConsumptionRecord, '消耗记录');

    if (errors.length > 0) {
      return { valid: false, errors: errors, warnings: warnings, state: null };
    }

    return {
      valid: true,
      errors: [],
      warnings: warnings,
      state: {
        schemaVersion: App.SCHEMA_VERSION,
        ingredients: ingredients,
        recipes: recipes,
        consumptionHistory: consumptionHistory
      }
    };
  }

  /**
   * 校验从 localStorage 读出的 state（不要求 exportedAt；它本来就不属于 state）。
   * 通过则返回规范化后的 state（仅 4 个字段）；失败返回 errors，调用方应保护原数据、暂停写入。
   */
  function validateStoredState(state) {
    if (!isPlainObject(state)) {
      return { valid: false, errors: ['本地持久化 state 必须是对象。'], state: null };
    }

    const payload = {
      schemaVersion: state.schemaVersion,
      exportedAt: '1970-01-01T00:00:00.000Z',
      ingredients: state.ingredients,
      recipes: state.recipes,
      consumptionHistory: state.consumptionHistory
    };
    const result = validateImportPayload(payload);
    return {
      valid: result.valid,
      errors: result.errors,
      warnings: result.warnings || [],
      state: result.valid ? result.state : null
    };
  }

  App.inventory = Object.freeze({
    validateIngredientForm: validateIngredientForm,
    getIngredientStatus: getIngredientStatus,
    computeInventoryStats: computeInventoryStats,
    validateConsumptionInput: validateConsumptionInput,
    consumeIngredient: consumeIngredient,
    createConsumptionId: createConsumptionId,
    sortConsumptionHistory: sortConsumptionHistory,
    upsertIngredient: upsertIngredient,
    removeIngredient: removeIngredient,
    getIngredientById: getIngredientById,
    createIngredientId: createIngredientId,
    addMissingSampleIngredients: addMissingSampleIngredients,
    createExportEnvelope: createExportEnvelope,
    validateImportPayload: validateImportPayload,
    validateStoredState: validateStoredState,
    validateIngredientRecord: validateIngredientRecord,
    validateRecipeRecord: validateRecipeRecord,
    validateConsumptionRecord: validateConsumptionRecord
  });

  if (typeof module === 'object' && module && module.exports) {
    module.exports = App.inventory;
  }
})(globalThis);
