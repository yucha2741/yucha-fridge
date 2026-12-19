/*
 * 家庭冰箱 · 样例数据（阶段 5：7 条食材 + 18 道内置菜谱 + 2 条消耗历史）
 *
 * 样例食材的日期以“首次初始化时的真实今天”为基准生成，方便在任何日期打开页面
 * 都能看到一组前后一致的示例。购买日期和到期日期分别使用预先设定的偏移量，
 * 这里不实现“购买日期 + 保质期天数”的到期日规则；该规则由阶段 2 的 js/rules.js 实现。
 * 小型日期偏移 helper 只服务于样例构造，页面业务代码不直接调用它。
 */
(function (root) {
  'use strict';

  const App = root.FridgeKeeper;
  if (!App || !App.SCHEMA_VERSION || !App.recipeLibrary) {
    throw new Error('请先加载 js/data-model.js 与 js/recipe-library.js，再加载 js/sample-data.js。');
  }

  const SAMPLE_INGREDIENT_INPUTS = Object.freeze([
    {
      id: 'ing-sample-001',
      name: '西红柿',
      category: '蔬菜',
      quantity: 3,
      unit: '个',
      purchaseOffset: -1,
      expiryOffset: 4,
      shelfLifeDays: 5,
      note: '已洗净，适合快炒或凉拌。'
    },
    {
      id: 'ing-sample-002',
      name: '鸡胸肉',
      category: '肉蛋',
      quantity: 1,
      unit: '盒',
      purchaseOffset: 0,
      expiryOffset: 3,
      shelfLifeDays: 3,
      note: '冷藏保存，烹饪时请确保熟透。'
    },
    {
      id: 'ing-sample-003',
      name: '鲜牛奶',
      category: '乳品',
      quantity: 2,
      unit: '盒',
      purchaseOffset: -2,
      expiryOffset: 5,
      shelfLifeDays: 7,
      note: '开封后请尽快饮用。'
    },
    {
      id: 'ing-sample-004',
      name: '大米',
      category: '主食',
      quantity: 1000,
      unit: '克',
      purchaseOffset: -10,
      expiryOffset: 170,
      shelfLifeDays: 180,
      note: '阴凉干燥处密封保存。'
    },
    {
      id: 'ing-sample-005',
      name: '生抽',
      category: '调料',
      quantity: 500,
      unit: '毫升',
      purchaseOffset: -20,
      expiryOffset: 345,
      shelfLifeDays: 365,
      note: '开封后拧紧瓶盖，避免阳光直射。'
    },
    {
      id: 'ing-sample-006',
      name: '小葱',
      category: '其他',
      quantity: 1,
      unit: '袋',
      purchaseOffset: -1,
      expiryOffset: 3,
      shelfLifeDays: 4,
      note: '洗净晾干后切段备用。'
    },
    {
      id: 'ing-sample-007',
      name: '原味酸奶',
      category: '乳品',
      quantity: 2,
      unit: '盒',
      purchaseOffset: -15,
      expiryOffset: -1,
      shelfLifeDays: 14,
      note: '已过期的样例食材，请及时清理。'
    }
  ]);


  /*
   * 阶段 4 的少量样例消耗历史：
   * - 名称、单位是消耗当时的快照；
   * - 时间为相对初始化日期的 UTC ISO 时间，仅作为可读示例，不参与消耗算法；
   * - 不包含 previewDate；新记录的时间由实际消耗时的真实当前时间生成。
   */
  const SAMPLE_CONSUMPTION_INPUTS = Object.freeze([
    {
      id: 'cons-sample-001',
      ingredientId: 'ing-sample-001',
      ingredientName: '西红柿',
      quantity: 1,
      unit: '个',
      consumedOffsetDays: -2,
      consumedTimeUtc: '10:40:00.000Z',
      note: '晚餐做了番茄炒蛋。'
    },
    {
      id: 'cons-sample-002',
      ingredientId: 'ing-sample-003',
      ingredientName: '鲜牛奶',
      quantity: 1,
      unit: '盒',
      consumedOffsetDays: -1,
      consumedTimeUtc: '00:15:00.000Z',
      note: '早餐搭配燕麦。'
    }
  ]);

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  /** 对 YYYY-MM-DD 做纯日期偏移；仅用于样例生成。 */
  function shiftIsoDate(isoDate, offsetDays) {
    const parts = String(isoDate).split('-').map(Number);
    const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + offsetDays));
    return [
      date.getUTCFullYear(),
      pad2(date.getUTCMonth() + 1),
      pad2(date.getUTCDate())
    ].join('-');
  }

  /**
   * 生成样例食材；参数 today 是真实当前日期 YYYY-MM-DD。
   * 返回对象严格按 INGREDIENT_FIELDS 的 9 个字段构造，不夹带内部偏移字段。
   * 样例的 expiryOffset 已预先与“购买偏移 + 保质期天数”对齐；阶段 1 不计算这一关系。
   */
  function createSampleIngredients(today) {
    if (typeof today !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
      throw new TypeError('createSampleIngredients(today) 需要 YYYY-MM-DD 字符串。');
    }

    return SAMPLE_INGREDIENT_INPUTS.map(function (input) {
      return {
        id: input.id,
        name: input.name,
        category: input.category,
        quantity: input.quantity,
        unit: input.unit,
        purchaseDate: shiftIsoDate(today, input.purchaseOffset),
        shelfLifeDays: input.shelfLifeDays,
        expiryDate: shiftIsoDate(today, input.expiryOffset),
        note: input.note
      };
    });
  }

  function createSampleRecipes() {
    // 阶段 5：样例菜谱不再是两道占位；直接取集中定义的内置菜谱库初稿（深副本）。
    return App.recipeLibrary.createBuiltinRecipes();
  }

  function createSampleConsumptionHistory(today) {
    if (typeof today !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
      throw new TypeError('createSampleConsumptionHistory(today) 需要 YYYY-MM-DD 字符串。');
    }

    return SAMPLE_CONSUMPTION_INPUTS.map(function (input) {
      return {
        id: input.id,
        ingredientId: input.ingredientId,
        ingredientName: input.ingredientName,
        quantity: input.quantity,
        unit: input.unit,
        consumedAt: shiftIsoDate(today, input.consumedOffsetDays) + 'T' + input.consumedTimeUtc,
        note: input.note
      };
    });
  }

  /** 首次初始化写入的完整 state（与 localStorage 中保存的形状一致）。 */
  function createSampleState(today) {
    return {
      schemaVersion: App.SCHEMA_VERSION,
      ingredients: createSampleIngredients(today),
      recipes: createSampleRecipes(),
      consumptionHistory: createSampleConsumptionHistory(today)
    };
  }

  App.sampleData = Object.freeze({
    createSampleIngredients: createSampleIngredients,
    createSampleRecipes: createSampleRecipes,
    createSampleConsumptionHistory: createSampleConsumptionHistory,
    createSampleState: createSampleState
  });
})(globalThis);
