/*
 * 家庭冰箱 · 数据模型（阶段 1 定义；阶段 4 沿用 Schema v1）
 *
 * 本文件是字段、枚举、localStorage 键名与 JSON 契约的唯一来源。
 * 阶段 1 定义结构；阶段 2—4 沿用。阶段 4 仅给消耗记录增加可选 note 字段，
 * 顶层结构与 schemaVersion 不变，旧版无 note 的消耗记录按空字符串兼容。
 */
(function (root) {
  'use strict';

  const App = (root.FridgeKeeper = root.FridgeKeeper || {});

  /** 数据契约版本；顶层结构发生不兼容变更时才递增。 */
  App.SCHEMA_VERSION = 1;

  /** localStorage 仅使用带版本号的应用前缀；业务状态只占用 STATE 这一个键。 */
  App.STORAGE_PREFIX = 'fridge-keeper:v1:';
  App.STORAGE_KEYS = Object.freeze({
    STATE: App.STORAGE_PREFIX + 'state'
  });

  /** 分类与单位：界面选项、校验和文档都从这里取值。 */
  App.CATEGORIES = Object.freeze(['蔬菜', '肉蛋', '乳品', '主食', '调料', '其他']);
  App.UNITS = Object.freeze(['个', '盒', '袋', '克', '毫升']);

  /** 食材字段（9 项，顺序即数据契约顺序）。 */
  App.INGREDIENT_FIELDS = Object.freeze([
    'id',
    'name',
    'category',
    'quantity',
    'unit',
    'purchaseDate',
    'shelfLifeDays',
    'expiryDate',
    'note'
  ]);

  App.INGREDIENT_FIELD_LABELS = Object.freeze({
    id: '记录 ID',
    name: '名称',
    category: '分类',
    quantity: '数量',
    unit: '单位',
    purchaseDate: '购买日期',
    shelfLifeDays: '保质期天数',
    expiryDate: '到期日期',
    note: '备注'
  });

  /** 菜谱：name 为菜谱名；ingredients 为所需食材；steps 为有序步骤；notes 为备注。 */
  App.RECIPE_FIELDS = Object.freeze(['id', 'name', 'ingredients', 'steps', 'notes']);
  App.RECIPE_INGREDIENT_FIELDS = Object.freeze(['name', 'required']);

  /**
   * 消耗记录：名称与单位为消耗当时的快照，食材日后改名或删除也能保留历史。
   * consumedAt 使用真实当前时间的 ISO 8601 字符串（阶段 4 写入）。
   * note 是阶段 4 新增字段；旧版六字段记录缺少 note 时按空字符串兼容。
   */
  App.CONSUMPTION_FIELDS = Object.freeze([
    'id',
    'ingredientId',
    'ingredientName',
    'quantity',
    'unit',
    'consumedAt',
    'note'
  ]);

  /** localStorage 中 state 对象的顶层字段（不含 exportedAt，也不含 previewDate）。 */
  App.STATE_FIELDS = Object.freeze([
    'schemaVersion',
    'ingredients',
    'recipes',
    'consumptionHistory'
  ]);

  /** 导出 / 导入 JSON 的顶层字段契约（阶段 3 才实现读写逻辑）。 */
  App.EXPORT_FIELDS = Object.freeze([
    'schemaVersion',
    'exportedAt',
    'ingredients',
    'recipes',
    'consumptionHistory'
  ]);

  App.createEmptyState = function createEmptyState() {
    return {
      schemaVersion: App.SCHEMA_VERSION,
      ingredients: [],
      recipes: [],
      consumptionHistory: []
    };
  };

  /*
   * 后续阶段预留位置（截至阶段 4）：
   * - 阶段 2（js/rules.js）：保质期关键词推荐、到期日计算、临期分级；
   * - 阶段 3（js/inventory.js + js/app.js）：入库校验、列表渲染、保存、导出 / 导入；
   * - 阶段 4（js/inventory.js + js/app.js）：消耗扣减与消耗历史写入；
   * - 阶段 5：内置菜谱库与规则匹配。
   *
   * 会话级 previewDate 不定义在本文件，也不属于任何持久化字段；
   * 它只在 js/store.js 的内存对象 App.session 中，读取口径见 App.getEffectiveDate()。
   */
})(globalThis);
