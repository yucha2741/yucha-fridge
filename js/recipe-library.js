/*
 * 家庭冰箱 · 内置菜谱库初稿（阶段 5）
 *
 * 集中定义 18 道家常菜，便于本人逐条核对、修改。
 * 每道菜只使用阶段 1 的菜谱字段：id / name / ingredients / steps / notes；
 * 所需食材只有「名称 + 必需/可选」，不写用量；匹配用的食材名称在
 * js/recipe-matching.js 中规范化。
 *
 * 这是 AI 初稿，尚未由本人逐条核对；请勿把这里的菜谱天数、步骤或建议
 * 当作已确认的最终菜谱库。菜谱库不包含任何 previewDate 或日期信息。
 */
(function (root) {
  'use strict';

  const App = root.FridgeKeeper;
  if (!App || !App.SCHEMA_VERSION) {
    throw new Error('请先加载 js/data-model.js，再加载 js/recipe-library.js。');
  }

  function deepFreeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.freeze(value);
      Object.keys(value).forEach(function (key) {
        deepFreeze(value[key]);
      });
    }
    return value;
  }

  /*
   * 排序说明：数组顺序就是“同分保持原顺序”的并列顺序。
   * 修改菜谱时请保持字段完整（名称、所需食材 name/required、步骤、备注）；
   * 阶段 5 的匹配规则只读取 ingredients 的 name 与 required。
   */
  const BUILTIN_RECIPES = deepFreeze([
    {
      id: 'recipe-lib-001',
      name: '西红柿炒鸡蛋',
      ingredients: [
        { name: '西红柿', required: true },
        { name: '鸡蛋', required: true },
        { name: '小葱', required: false },
        { name: '食用油', required: false }
      ],
      steps: [
        '西红柿洗净切块，小葱切末；鸡蛋加少许盐打散。',
        '热锅放油，倒入蛋液炒至刚凝固，盛出备用。',
        '原锅下西红柿翻炒出汁，倒回鸡蛋，加盐调味。',
        '撒上葱花，快速翻匀后出锅。'
      ],
      notes: '鸡蛋先盛出再回锅，口感更嫩；西红柿选熟透的更容易出汁。'
    },
    {
      id: 'recipe-lib-002',
      name: '葱香鸡胸肉',
      ingredients: [
        { name: '鸡胸肉', required: true },
        { name: '小葱', required: true },
        { name: '生抽', required: true },
        { name: '食用油', required: false }
      ],
      steps: [
        '鸡胸肉逆纹切薄片，加少许生抽抓匀，腌 10 分钟。',
        '小葱切段；热锅放油，下鸡胸肉煎至两面变色。',
        '加入葱段和剩余生抽，快速翻炒至鸡肉熟透即可。'
      ],
      notes: '鸡胸肉切薄、火候快，避免久炒变柴；必须炒至中心熟透。'
    },
    {
      id: 'recipe-lib-003',
      name: '葱姜蒸鸡胸',
      ingredients: [
        { name: '鸡胸肉', required: true },
        { name: '生姜', required: true },
        { name: '小葱', required: true },
        { name: '生抽', required: false },
        { name: '料酒', required: false }
      ],
      steps: [
        '鸡胸肉切片，生姜切丝、小葱切段，铺在鸡肉上。',
        '淋上生抽和料酒，腌 10 分钟去腥。',
        '水开后上锅蒸 10—12 分钟，确认熟透后取出。'
      ],
      notes: '蒸制时间按鸡肉厚度调整；出锅前确认中心无粉色。'
    },
    {
      id: 'recipe-lib-004',
      name: '白米饭',
      ingredients: [
        { name: '大米', required: true }
      ],
      steps: [
        '大米淘洗 1—2 次，按米量加入清水。',
        '电饭煲煮至熟透，焖 5 分钟再开盖。'
      ],
      notes: '日常主食；水量可按大米品种调整。'
    },
    {
      id: 'recipe-lib-005',
      name: '酱油拌饭',
      ingredients: [
        { name: '大米', required: true },
        { name: '生抽', required: true },
        { name: '小葱', required: false },
        { name: '鸡蛋', required: false }
      ],
      steps: [
        '大米淘洗后煮熟，盛入碗中。',
        '小葱切末；鸡蛋煎熟或炒散（可选）。',
        '加生抽拌匀，撒上葱花和鸡蛋即可。'
      ],
      notes: '生抽已有咸味，先少量加入；可搭配一只煎蛋。'
    },
    {
      id: 'recipe-lib-006',
      name: '凉拌西红柿',
      ingredients: [
        { name: '西红柿', required: true },
        { name: '白糖', required: false }
      ],
      steps: [
        '西红柿洗净切块，装入碗中。',
        '撒上白糖拌匀，静置 5 分钟。'
      ],
      notes: '不放糖也可以直接吃；冷藏后口感更清爽。'
    },
    {
      id: 'recipe-lib-007',
      name: '酸奶水果杯',
      ingredients: [
        { name: '原味酸奶', required: true },
        { name: '香蕉', required: false },
        { name: '草莓', required: false },
        { name: '燕麦', required: false }
      ],
      steps: [
        '香蕉切片，草莓洗净切块。',
        '杯底铺酸奶，加入水果和燕麦。',
        '再铺一层酸奶，轻轻拌匀即可。'
      ],
      notes: '水果可换当季品种；现做现吃，避免久放。'
    },
    {
      id: 'recipe-lib-008',
      name: '小葱拌豆腐',
      ingredients: [
        { name: '小葱', required: true },
        { name: '豆腐', required: true },
        { name: '生抽', required: false },
        { name: '香油', required: false }
      ],
      steps: [
        '豆腐切小块，用开水略烫后沥干。',
        '小葱切末，与豆腐一起装盘。',
        '淋生抽和香油，轻轻拌匀。'
      ],
      notes: '豆腐先烫一下可去豆腥；动作轻些，避免拌碎。'
    },
    {
      id: 'recipe-lib-009',
      name: '西红柿鸡蛋面',
      ingredients: [
        { name: '西红柿', required: true },
        { name: '鸡蛋', required: true },
        { name: '面条', required: true },
        { name: '小葱', required: false },
        { name: '生抽', required: false }
      ],
      steps: [
        '西红柿切块，鸡蛋打散炒熟盛出。',
        '锅中加水煮开，下西红柿煮出汤色。',
        '下面条煮熟，回鸡蛋，加生抽和盐调味。',
        '撒上葱花后盛出。'
      ],
      notes: '面条按包装时间煮熟；汤水多少可按喜好调整。'
    },
    {
      id: 'recipe-lib-010',
      name: '蛋炒饭',
      ingredients: [
        { name: '大米', required: true },
        { name: '鸡蛋', required: true },
        { name: '小葱', required: false },
        { name: '胡萝卜', required: false },
        { name: '火腿', required: false }
      ],
      steps: [
        '米饭提前煮熟并放凉（隔夜饭更干爽）。',
        '鸡蛋打散，热锅炒散后盛出。',
        '下胡萝卜丁、火腿丁炒香，加入米饭炒散。',
        '回鸡蛋，加盐调味，撒葱花翻匀。'
      ],
      notes: '米粒要炒散；配菜可换成手边耐炒的蔬菜。'
    },
    {
      id: 'recipe-lib-011',
      name: '西红柿炖牛腩',
      ingredients: [
        { name: '西红柿', required: true },
        { name: '牛腩', required: true },
        { name: '土豆', required: false },
        { name: '胡萝卜', required: false },
        { name: '生姜', required: false },
        { name: '生抽', required: false }
      ],
      steps: [
        '牛腩切块，冷水下锅焯去血沫，捞出洗净。',
        '锅中下姜片和牛腩煸香，加生抽翻炒。',
        '加入西红柿和足量热水，小火炖 60—90 分钟。',
        '放入土豆、胡萝卜继续炖至软烂，加盐调味。'
      ],
      notes: '炖煮时间按牛腩块大小调整；需充分炖熟。'
    },
    {
      id: 'recipe-lib-012',
      name: '土豆炖鸡胸肉',
      ingredients: [
        { name: '鸡胸肉', required: true },
        { name: '土豆', required: true },
        { name: '胡萝卜', required: false },
        { name: '生抽', required: false },
        { name: '小葱', required: false },
        { name: '生姜', required: false }
      ],
      steps: [
        '鸡胸肉切块，土豆、胡萝卜去皮切块。',
        '锅中下姜片和鸡肉翻炒至变色，加生抽。',
        '加入土豆、胡萝卜和清水，中小火炖 15—20 分钟。',
        '收汁至浓稠，撒葱花出锅。'
      ],
      notes: '鸡肉切块后更容易熟透；炖至土豆软糯即可。'
    },
    {
      id: 'recipe-lib-013',
      name: '蒜蓉炒青菜',
      ingredients: [
        { name: '青菜', required: true },
        { name: '大蒜', required: true },
        { name: '食盐', required: false },
        { name: '食用油', required: false }
      ],
      steps: [
        '青菜洗净沥干，大蒜切末。',
        '热锅放油，下蒜末炒香。',
        '下青菜大火快炒至变软，加盐调味。'
      ],
      notes: '青菜下锅前沥干，避免出水过多；大火快炒颜色更好。'
    },
    {
      id: 'recipe-lib-014',
      name: '酸辣土豆丝',
      ingredients: [
        { name: '土豆', required: true },
        { name: '青椒', required: true },
        { name: '醋', required: false },
        { name: '干辣椒', required: false },
        { name: '大蒜', required: false }
      ],
      steps: [
        '土豆切细丝，清水冲洗去淀粉；青椒切丝。',
        '热锅放油，下干辣椒和蒜末炒香。',
        '下土豆丝、青椒丝大火快炒，沿锅边淋醋。',
        '加盐翻炒至断生即可。'
      ],
      notes: '土豆丝冲掉表面淀粉更爽脆；醋可分两次淋入。'
    },
    {
      id: 'recipe-lib-015',
      name: '西红柿豆腐汤',
      ingredients: [
        { name: '西红柿', required: true },
        { name: '豆腐', required: true },
        { name: '小葱', required: false },
        { name: '香油', required: false },
        { name: '食盐', required: false }
      ],
      steps: [
        '西红柿切块，豆腐切小方块。',
        '锅中加水煮开，下西红柿煮出味。',
        '加入豆腐煮 3—5 分钟，加盐调味。',
        '关火后淋香油、撒葱花。'
      ],
      notes: '豆腐下锅后轻推，避免碎；口味清淡也可不加香油。'
    },
    {
      id: 'recipe-lib-016',
      name: '小葱炒鸡蛋',
      ingredients: [
        { name: '小葱', required: true },
        { name: '鸡蛋', required: true },
        { name: '食用油', required: false }
      ],
      steps: [
        '小葱切段，鸡蛋加少许盐打散。',
        '热锅放油，入蛋液炒至半凝固。',
        '加入葱段快速翻炒至鸡蛋熟透。'
      ],
      notes: '葱段后放更香；鸡蛋完全凝固后出锅。'
    },
    {
      id: 'recipe-lib-017',
      name: '生抽焖鸡胸肉',
      ingredients: [
        { name: '鸡胸肉', required: true },
        { name: '生抽', required: true },
        { name: '小葱', required: false },
        { name: '生姜', required: false },
        { name: '白糖', required: false }
      ],
      steps: [
        '鸡胸肉切片，加生抽抓匀腌 10 分钟。',
        '锅中下姜片和鸡肉，两面煎至变色。',
        '加少量清水和白糖，盖盖焖 5—8 分钟。',
        '收汁至浓稠，撒葱花出锅。'
      ],
      notes: '生抽已有咸味，盐要少放或不放；确保鸡肉熟透。'
    },
    {
      id: 'recipe-lib-018',
      name: '牛奶炖蛋',
      ingredients: [
        { name: '鲜牛奶', required: true },
        { name: '鸡蛋', required: true },
        { name: '白糖', required: false }
      ],
      steps: [
        '鸡蛋打散，加入温牛奶和少许白糖搅匀。',
        '过筛倒入碗中，盖上小盘或保鲜膜。',
        '水开后中小火蒸 10—12 分钟，至蛋液凝固。'
      ],
      notes: '牛奶不要滚烫，避免把蛋液烫熟结块；现做现吃。'
    }
  ]);

  /** 阶段 1—4 初始样例行使用的两道占位菜谱 id（不是最终菜谱库）。 */
  const LEGACY_SAMPLE_RECIPE_IDS = Object.freeze(['recipe-sample-001', 'recipe-sample-002']);
  const LEGACY_SAMPLE_RECIPE_NAMES = Object.freeze({
    'recipe-sample-001': '西红柿炒鸡蛋',
    'recipe-sample-002': '葱香鸡胸肉'
  });
  const LEGACY_SAMPLE_NOTE_MARK = '阶段 1 结构样例';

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

  /** 返回 18 道内置菜谱的深副本，供 state / 样例 / 导出使用；不共享引用。 */
  function createBuiltinRecipes() {
    return BUILTIN_RECIPES.map(cloneRecipe);
  }

  /**
   * 判断 recipes 是否恰好是阶段 1—4 的旧版两道占位样例。
   * 指纹 = 两个旧 id + 旧菜谱名 + 旧备注里的“阶段 1 结构样例”标记；
   * 只复用旧 id 的自定义菜谱不会被误升级。旧样例的步骤 / 食材后续可调整，
   * 因此不把完整步骤文本作为指纹。
   */
  function isLegacySampleRecipes(recipes) {
    if (!Array.isArray(recipes) || recipes.length !== 2) {
      return false;
    }
    const seenIds = new Set();
    return recipes.every(function (recipe) {
      if (!recipe || typeof recipe.id !== 'string' ||
          !LEGACY_SAMPLE_RECIPE_IDS.includes(recipe.id) || seenIds.has(recipe.id)) {
        return false;
      }
      seenIds.add(recipe.id);
      if (recipe.name !== LEGACY_SAMPLE_RECIPE_NAMES[recipe.id]) {
        return false;
      }
      return typeof recipe.notes === 'string' && recipe.notes.includes(LEGACY_SAMPLE_NOTE_MARK);
    }) && seenIds.size === LEGACY_SAMPLE_RECIPE_IDS.length;
  }

  /**
   * 旧版 state 兼容升级：仅当 recipes 恰好是旧两道占位菜谱时替换为 18 道内置菜谱。
   * 其他自定义 / 导入的菜谱原样保留，不与内置库合并；不修改传入 state。
   * @returns {{state: object, migrated: boolean}}
   */
  function upgradeLegacyRecipes(state) {
    if (!state || !isLegacySampleRecipes(state.recipes)) {
      return { state: state, migrated: false };
    }
    return {
      state: Object.assign({}, state, { recipes: createBuiltinRecipes() }),
      migrated: true
    };
  }

  App.recipeLibrary = Object.freeze({
    RECIPES: BUILTIN_RECIPES,
    LEGACY_SAMPLE_RECIPE_IDS: LEGACY_SAMPLE_RECIPE_IDS,
    createBuiltinRecipes: createBuiltinRecipes,
    isLegacySampleRecipes: isLegacySampleRecipes,
    upgradeLegacyRecipes: upgradeLegacyRecipes
  });
})(globalThis);
