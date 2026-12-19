/*
 * 家庭冰箱 · 菜谱匹配纯函数（阶段 5）
 *
 * 只处理传入的食材数组与菜谱数组：不依赖 DOM、不读时钟、不读 previewDate、
 * 不读写 localStorage、不发起网络请求、不调用在线 AI。
 *
 * 匹配口径：
 * - 食材名称先做 normalizeIngredientName（NFKC、去首尾空白、去所有空白、小写）；
 * - 只有 quantity > 0 的库存才视为“有”；同名多条库存任一有库存即命中；
 * - 单位不参与匹配；菜谱所需食材只按名称 + required 判断；
 * - 匹配度 = 命中数 / 所需食材总数；总数为 0 时明确记为 0，不除零；
 * - 排序：先按是否缺必需食材分组（不缺的在前），再按匹配度降序、
 *   命中数降序、菜谱库原顺序；筛选只取子集，不重新排序。
 */
(function (root) {
  'use strict';

  const App = root.FridgeKeeper = root.FridgeKeeper || {};

  const RECIPE_FILTER_KEYS = Object.freeze(['all', 'cookable', 'missing-one']);
  const RECIPE_FILTER_DEFINITIONS = Object.freeze([
    Object.freeze({ key: 'all', label: '全部', description: '全部菜谱' }),
    Object.freeze({ key: 'cookable', label: '只看可做', description: '不缺少任何必需食材' }),
    Object.freeze({ key: 'missing-one', label: '缺1样', description: '缺少食材总数为 1' })
  ]);

  /**
   * 食材名称规范化：NFKC（全角/兼容字符折叠）+ 去首尾空白 + 去所有空白 + 小写。
   * 不进行同义词/别名替换（例如“番茄”不会自动等于“西红柿”）；见 docs/stage5.md 确认项。
   */
  function normalizeIngredientName(value) {
    if (typeof value !== 'string') {
      return '';
    }
    let text = value;
    if (typeof text.normalize === 'function') {
      text = text.normalize('NFKC');
    }
    return text
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '');
  }

  /** 是否存在至少一条数量 > 0 的库存（不看日期，不看 previewDate）。 */
  function hasAvailableStock(ingredients) {
    return Array.isArray(ingredients) && ingredients.some(function (item) {
      return Boolean(item) &&
        typeof item.quantity === 'number' &&
        Number.isFinite(item.quantity) &&
        item.quantity > 0;
    });
  }

  function buildAvailableStockNameSet(ingredients) {
    const names = new Set();
    (Array.isArray(ingredients) ? ingredients : []).forEach(function (item) {
      if (!item || typeof item.quantity !== 'number' || !Number.isFinite(item.quantity) || item.quantity <= 0) {
        return;
      }
      const key = normalizeIngredientName(item.name);
      if (key) {
        names.add(key);
      }
    });
    return names;
  }

  /**
   * 把菜谱所需食材规范化为去重后的条目（按首次出现顺序）。
   * 同名重复条目只算一种食材；任一重复条目为必需，则整体视为必需。
   */
  function collectUniqueRequirements(ingredients) {
    const byKey = new Map();
    (Array.isArray(ingredients) ? ingredients : []).forEach(function (item) {
      if (!item || typeof item !== 'object' || typeof item.name !== 'string') {
        return;
      }
      const displayName = item.name.trim();
      const key = normalizeIngredientName(displayName);
      if (!key) {
        return;
      }
      const required = item.required === true;
      if (!byKey.has(key)) {
        byKey.set(key, { key: key, name: displayName, required: required });
      } else if (required) {
        byKey.get(key).required = true;
      }
    });
    return Array.from(byKey.values());
  }

  function compareMatches(left, right) {
    // 1) 缺必需食材的菜排后；2) 匹配度降序；3) 命中数降序；4) 保持菜谱库原顺序。
    if (left.missingRequired !== right.missingRequired) {
      return left.missingRequired ? 1 : -1;
    }
    if (right.matchRate !== left.matchRate) {
      return right.matchRate - left.matchRate;
    }
    if (right.matchedCount !== left.matchedCount) {
      return right.matchedCount - left.matchedCount;
    }
    return left.recipeIndex - right.recipeIndex;
  }

  /**
   * 按当前库存匹配菜谱，返回带明细的匹配结果数组（已按规则排序）。
   * 不修改 ingredients / recipes；不读取任何日期或 previewDate。
   *
   * @param {Array} ingredients 库存食材数组（quantity > 0 才算有库存）
   * @param {Array} recipes 菜谱数组
   * @returns {Array<object>} 匹配结果；输入非法时返回 []
   */
  function matchRecipes(ingredients, recipes) {
    if (!Array.isArray(recipes)) {
      return [];
    }
    const stockNames = buildAvailableStockNameSet(ingredients);

    const results = [];
    recipes.forEach(function (recipe, recipeIndex) {
      if (!recipe || typeof recipe !== 'object') {
        return;
      }
      const requirements = collectUniqueRequirements(recipe.ingredients);
      const matchedIngredientDetails = [];
      const missingIngredientDetails = [];
      const missingRequiredIngredients = [];
      let matchedCount = 0;
      let requiredCount = 0;
      let optionalCount = 0;

      requirements.forEach(function (entry) {
        if (entry.required) {
          requiredCount += 1;
        } else {
          optionalCount += 1;
        }
        const detail = { name: entry.name, required: entry.required };
        if (stockNames.has(entry.key)) {
          matchedCount += 1;
          matchedIngredientDetails.push(detail);
        } else {
          missingIngredientDetails.push(detail);
          if (entry.required) {
            missingRequiredIngredients.push(entry.name);
          }
        }
      });

      const totalCount = requirements.length;
      const missingCount = missingIngredientDetails.length;
      const missingRequired = missingRequiredIngredients.length > 0;
      const matchRate = totalCount === 0 ? 0 : matchedCount / totalCount;

      results.push({
        recipeIndex: recipeIndex,
        recipeId: recipe.id,
        recipe: recipe,
        totalCount: totalCount,
        requiredCount: requiredCount,
        optionalCount: optionalCount,
        matchedCount: matchedCount,
        missingCount: missingCount,
        matchedIngredients: matchedIngredientDetails.map(function (item) { return item.name; }),
        missingIngredients: missingIngredientDetails.map(function (item) { return item.name; }),
        matchedIngredientDetails: matchedIngredientDetails,
        missingIngredientDetails: missingIngredientDetails,
        missingRequiredIngredients: missingRequiredIngredients,
        missingRequired: missingRequired,
        isCookable: !missingRequired,
        matchRate: matchRate,
        matchPercent: Math.round(matchRate * 100)
      });
    });

    results.sort(compareMatches);
    return results;
  }

  /**
   * 筛选匹配结果（不重新排序）：
   * - all：全部；
   * - cookable：不缺少任何必需食材（!missingRequired）；
   * - missing-one：缺少食材总数 === 1（可能只是缺可选食材，因此可与 cookable 重叠）。
   * 未知 key 按 all 处理。
   */
  function filterRecipeMatches(matches, filterKey) {
    const source = Array.isArray(matches) ? matches : [];
    const key = RECIPE_FILTER_KEYS.includes(filterKey) ? filterKey : 'all';
    if (key === 'all') {
      return source.slice();
    }
    if (key === 'cookable') {
      return source.filter(function (match) { return !match.missingRequired; });
    }
    return source.filter(function (match) { return match.missingCount === 1; });
  }

  /** 返回三个筛选入口的数量（以全部匹配结果为基数，与当前选中的筛选无关）。 */
  function getRecipeFilterCounts(matches) {
    return {
      all: filterRecipeMatches(matches, 'all').length,
      cookable: filterRecipeMatches(matches, 'cookable').length,
      'missing-one': filterRecipeMatches(matches, 'missing-one').length
    };
  }

  const api = Object.freeze({
    RECIPE_FILTER_KEYS: RECIPE_FILTER_KEYS,
    RECIPE_FILTER_DEFINITIONS: RECIPE_FILTER_DEFINITIONS,
    normalizeIngredientName: normalizeIngredientName,
    hasAvailableStock: hasAvailableStock,
    matchRecipes: matchRecipes,
    filterRecipeMatches: filterRecipeMatches,
    getRecipeFilterCounts: getRecipeFilterCounts
  });

  App.matching = api;
  // 兼容更语义化的访问名；与 App.matching 指向同一冻结对象。
  App.recipeMatching = api;

  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  }
})(globalThis);
