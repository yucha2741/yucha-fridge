/*
 * 家庭冰箱 · 保质期与临期规则纯函数（阶段 2）
 *
 * 本模块只做规则计算：
 * - 不操作页面节点、不读写浏览器存储、不发起网络请求；
 * - 不修改传入参数，返回新对象或基本值；
 * - 只依赖 JavaScript 内置能力，可在浏览器和 Node.js 中独立调用。
 *
 * 阶段 2 的约定（这里只写注释，不实现 UI / 存储）：
 * - getExpiryStatus(expiryDate, previewDate) 的 previewDate 只用于当次计算；
 *   不修改食材记录、不写入浏览器存储、不进入导出 / 导入 JSON。
 * - 未来预览日期入口将来只放在库存首页右上角，且只能选今天及以后；
 *   本模块不实现该入口，也不限制 previewDate 必须是未来日期，便于用固定日期测试。
 * - 新增食材的购买日期始终默认真实今天，不跟随 previewDate（阶段 3 实现）。
 * - 消耗记录的 consumedAt 使用真实当前时间，不跟随 previewDate（阶段 4 实现）。
 */
(function (root) {
  'use strict';

  const App = (root.FridgeKeeper = root.FridgeKeeper || {});

  const DAY_MS = 24 * 60 * 60 * 1000;
  const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

  /**
   * 规则参数边界：
   * - 日期年份限制在 1900—2999，避免把非真实日期或明显异常的年份当作有效输入；
   * - 保质期天数必须是 1—3650 之间的整数（限制上限防止计算溢出与误填）。
   */
  const LIMITS = Object.freeze({
    MIN_YEAR: 1900,
    MAX_YEAR: 2999,
    MIN_SHELF_LIFE_DAYS: 1,
    MAX_SHELF_LIFE_DAYS: 3650
  });

  const NO_MATCH_MESSAGE = '未匹配，请手动确认保质期天数。';

  const STATUS_LABELS = Object.freeze({
    expired: '已过期',
    urgent: '紧急',
    near: '临期',
    normal: '正常'
  });

  /* ── 集中规则表（本人可直接在这里改天数 / 增删关键词） ───────────── */

  function freezeRules(rules) {
    return Object.freeze(rules.map(function (rule) {
      return Object.freeze(rule);
    }));
  }

  /*
   * 名称关键词表（初稿，供本人核对）：
   * - 采用“包含关键词即命中”；多个关键词同时命中时，取最长关键词；
   * - 长度相同的多个关键词都命中时，取本表中靠前的规则；
   * - 本表仅按食材名称匹配，分类兜底只在关键词完全未命中时使用；
   * - 这里的天数是课程项目默认值，不等于食品安全标准，需结合包装、储存条件核对。
   * - 关键词按常见大类分组书写，实际匹配不读取分组；匹配也不依赖食材分类字段。
   */
  const SHELF_LIFE_KEYWORD_RULES = freezeRules([
    // 乳品
    { keyword: '酸牛奶', days: 14 },
    { keyword: '牛奶', days: 7 },
    { keyword: '酸奶', days: 14 },
    { keyword: '奶酪', days: 30 },
    { keyword: '黄油', days: 90 },
    { keyword: '奶粉', days: 365 },

    // 肉蛋
    { keyword: '鸡蛋', days: 30 },
    { keyword: '肉馅', days: 2 },
    { keyword: '猪肉', days: 3 },
    { keyword: '牛肉', days: 4 },
    { keyword: '羊肉', days: 4 },
    { keyword: '鸡肉', days: 3 },
    { keyword: '鸡胸肉', days: 3 },
    { keyword: '鸡腿', days: 3 },
    { keyword: '排骨', days: 3 },
    { keyword: '鱼', days: 2 },
    { keyword: '虾', days: 2 },
    { keyword: '虾皮', days: 180 },
    { keyword: '火腿肠', days: 30 },

    // 蔬菜
    { keyword: '白菜', days: 7 },
    { keyword: '菠菜', days: 3 },
    { keyword: '番茄', days: 5 },
    { keyword: '西红柿', days: 5 },
    { keyword: '土豆', days: 30 },
    { keyword: '胡萝卜', days: 14 },
    { keyword: '黄瓜', days: 5 },
    { keyword: '生菜', days: 4 },
    { keyword: '小葱', days: 4 },
    { keyword: '洋葱', days: 30 },
    { keyword: '茄子', days: 5 },
    { keyword: '青椒', days: 7 },
    { keyword: '西兰花', days: 5 },
    { keyword: '豆角', days: 5 },
    { keyword: '芹菜', days: 7 },
    { keyword: '蘑菇', days: 5 },
    { keyword: '玉米', days: 7 },
    { keyword: '冬瓜', days: 7 },
    { keyword: '南瓜', days: 14 },

    // 主食
    { keyword: '米饭', days: 2 },
    { keyword: '大米', days: 180 },
    { keyword: '面条', days: 3 },
    { keyword: '挂面', days: 365 },
    { keyword: '面粉', days: 180 },
    { keyword: '面包', days: 5 },
    { keyword: '馒头', days: 3 },

    // 调料
    { keyword: '酱油', days: 365 },
    { keyword: '生抽', days: 365 },
    { keyword: '老抽', days: 365 },
    { keyword: '盐', days: 730 },
    { keyword: '醋', days: 365 },
    { keyword: '料酒', days: 365 },
    { keyword: '蚝油', days: 180 },
    { keyword: '食用油', days: 365 },
    { keyword: '白糖', days: 365 },
    { keyword: '鸡精', days: 365 },
    { keyword: '番茄酱', days: 180 },

    // 其他
    { keyword: '豆腐', days: 3 },
    { keyword: '豆浆', days: 2 },
    { keyword: '蜂蜜', days: 730 },
    { keyword: '坚果', days: 180 },
    { keyword: '木耳', days: 365 },
    { keyword: '紫菜', days: 365 }
  ]);

  /** 分类兜底表：仅当名称关键词全部未命中时使用。 */
  const SHELF_LIFE_CATEGORY_RULES = Object.freeze({
    '蔬菜': 7,
    '肉蛋': 5,
    '乳品': 7,
    '主食': 180,
    '调料': 365,
    '其他': 30
  });

  /* ── 基础日期 / 数值纯函数 ─────────────────────────────────────── */

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function isLeapYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  }

  function daysInMonth(year, month) {
    if (month === 2) {
      return isLeapYear(year) ? 29 : 28;
    }
    return [4, 6, 9, 11].includes(month) ? 30 : 31;
  }

  /**
   * 校验日期字符串（可含首尾空格），返回统一结构：
   * { valid: boolean, value: 'YYYY-MM-DD' | null, error: string | null }
   * 只接受真实存在的日历日期，例如 2026-02-30 无效，2028-02-29 有效。
   */
  function validateDateString(value, fieldLabel) {
    const label = typeof fieldLabel === 'string' && fieldLabel.trim()
      ? fieldLabel.trim()
      : '日期';

    if (typeof value !== 'string') {
      return {
        valid: false,
        value: null,
        error: label + '必须是 YYYY-MM-DD 格式的字符串。'
      };
    }

    const text = value.trim();
    if (text === '') {
      return {
        valid: false,
        value: null,
        error: label + '不能为空，请使用 YYYY-MM-DD 格式。'
      };
    }

    const match = DATE_PATTERN.exec(text);
    if (!match) {
      return {
        valid: false,
        value: null,
        error: label + '格式不正确，请使用 YYYY-MM-DD 格式。'
      };
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);

    if (year < LIMITS.MIN_YEAR || year > LIMITS.MAX_YEAR) {
      return {
        valid: false,
        value: null,
        error: label + '的年份需在 ' + LIMITS.MIN_YEAR + '—' + LIMITS.MAX_YEAR + ' 之间。'
      };
    }

    if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
      return {
        valid: false,
        value: null,
        error: label + '不是真实存在的日期。'
      };
    }

    return {
      valid: true,
      value: year + '-' + pad2(month) + '-' + pad2(day),
      error: null
    };
  }

  /** 合法日期返回规范化 YYYY-MM-DD，否则返回 null。 */
  function normalizeDateString(value) {
    const result = validateDateString(value);
    return result.valid ? result.value : null;
  }

  /**
   * 校验保质期天数：必须是 1—3650 之间的整数。
   * 返回 { valid, value, error }；数字字符串（如 "5"）按非法数字处理，由表单层转换。
   */
  function validateShelfLifeDays(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return {
        valid: false,
        value: null,
        error: '保质期天数必须是数字。'
      };
    }

    if (!Number.isInteger(value)) {
      return {
        valid: false,
        value: null,
        error: '保质期天数必须是整数天。'
      };
    }

    if (value < LIMITS.MIN_SHELF_LIFE_DAYS) {
      return {
        valid: false,
        value: null,
        error: '保质期天数至少为 ' + LIMITS.MIN_SHELF_LIFE_DAYS + ' 天。'
      };
    }

    if (value > LIMITS.MAX_SHELF_LIFE_DAYS) {
      return {
        valid: false,
        value: null,
        error: '保质期天数不能超过 ' + LIMITS.MAX_SHELF_LIFE_DAYS + ' 天。'
      };
    }

    return { valid: true, value: value, error: null };
  }

  /** 以 UTC 日历日计算，避免夏令时导致日期偏移；仅用于已校验的日期字符串。 */
  function addDaysToIsoDate(isoDate, days) {
    const parts = isoDate.split('-').map(Number);
    const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
    const year = date.getUTCFullYear();

    if (year < LIMITS.MIN_YEAR || year > LIMITS.MAX_YEAR) {
      return null;
    }

    return [
      year,
      pad2(date.getUTCMonth() + 1),
      pad2(date.getUTCDate())
    ].join('-');
  }

  function isoDateToUtcMs(isoDate) {
    const parts = isoDate.split('-').map(Number);
    return Date.UTC(parts[0], parts[1] - 1, parts[2]);
  }

  /**
   * 真实当前日期（浏览器本地时区）。
   * 可选 referenceNow 仅用于测试 / 可重复验证，正常调用不传参数。
   */
  function getRealToday(referenceNow) {
    const now = referenceNow && typeof referenceNow.getFullYear === 'function'
      ? referenceNow
      : new Date();
    return [
      now.getFullYear(),
      pad2(now.getMonth() + 1),
      pad2(now.getDate())
    ].join('-');
  }

  /* ── 保质期推荐 ────────────────────────────────────────────────── */

  function normalizeName(name) {
    return typeof name === 'string'
      ? name.trim().toLowerCase().replace(/\s+/g, '')
      : '';
  }

  /**
   * 在集中关键词表中寻找命中项。
   * 最长关键词优先；长度相同时取表内靠前的规则（例如“大米饭”同长命中“米饭”和“大米”，
   * 由于“米饭”写在前面，会优先得到 2 天）。不会读取分类字段。
   */
  function findKeywordRule(name) {
    const normalizedName = normalizeName(name);
    if (!normalizedName) {
      return null;
    }

    let match = null;
    for (const rule of SHELF_LIFE_KEYWORD_RULES) {
      if (normalizedName.includes(rule.keyword) &&
          (match === null || rule.keyword.length > match.keyword.length)) {
        match = rule;
      }
    }
    return match;
  }

  /**
   * 保质期推荐：先匹配名称关键词，未命中再按分类兜底；
   * 两者都未命中时 days 为 null，不自动填任何默认天数。
   *
   * @param {string} name 食材名称
   * @param {string} category 食材分类（蔬菜/肉蛋/乳品/主食/调料/其他）
   * @returns {{days: number|null, source: 'keyword'|'category'|'none', matchedKey: string|null, message: string}}
   */
  function recommendShelfLife(name, category) {
    const keywordRule = findKeywordRule(name);
    if (keywordRule) {
      return {
        days: keywordRule.days,
        source: 'keyword',
        matchedKey: keywordRule.keyword,
        message: '已按名称关键词“' + keywordRule.keyword + '”推荐 ' + keywordRule.days + ' 天，请结合实际储存情况核对。'
      };
    }

    const normalizedCategory = typeof category === 'string' ? category.trim() : '';
    if (normalizedCategory &&
        Object.prototype.hasOwnProperty.call(SHELF_LIFE_CATEGORY_RULES, normalizedCategory)) {
      const days = SHELF_LIFE_CATEGORY_RULES[normalizedCategory];
      return {
        days: days,
        source: 'category',
        matchedKey: normalizedCategory,
        message: '名称未命中关键词，已按分类“' + normalizedCategory + '”兜底推荐 ' + days + ' 天，请核对。'
      };
    }

    return {
      days: null,
      source: 'none',
      matchedKey: null,
      message: NO_MATCH_MESSAGE
    };
  }

  /* ── 到期日计算 ────────────────────────────────────────────────── */

  /**
   * 校验到期日计算的全部输入并返回明确错误信息。
   *
   * @returns {{valid: boolean, expiryDate: string|null, error: string|null}}
   */
  function validateExpiryInputs(purchaseDate, shelfLifeDays) {
    const dateCheck = validateDateString(purchaseDate, '购买日期');
    if (!dateCheck.valid) {
      return { valid: false, expiryDate: null, error: dateCheck.error };
    }

    const daysCheck = validateShelfLifeDays(shelfLifeDays);
    if (!daysCheck.valid) {
      return { valid: false, expiryDate: null, error: daysCheck.error };
    }

    const expiryDate = addDaysToIsoDate(dateCheck.value, daysCheck.value);
    if (expiryDate === null) {
      return {
        valid: false,
        expiryDate: null,
        error: '计算后的到期日期超出支持年份范围（' + LIMITS.MIN_YEAR + '—' + LIMITS.MAX_YEAR + ' 年）。'
      };
    }

    return { valid: true, expiryDate: expiryDate, error: null };
  }

  /**
   * 到期日 = 购买日期 + 保质期天数（按日历日相加）。
   * 成功返回 YYYY-MM-DD；非法输入返回 null，不抛异常，也不返回伪造日期。
   * 需要向用户展示具体错误原因时，调用 validateExpiryInputs()。
   *
   * @param {string} purchaseDate YYYY-MM-DD
   * @param {number} shelfLifeDays 1—3650 的整数
   * @returns {string|null}
   */
  function calculateExpiryDate(purchaseDate, shelfLifeDays) {
    const result = validateExpiryInputs(purchaseDate, shelfLifeDays);
    return result.valid ? result.expiryDate : null;
  }

  /* ── 临期分级 ──────────────────────────────────────────────────── */

  /**
   * 根据到期日与预览日期计算临期状态：
   *   daysLeft = expiryDate - previewDate（整天）
   *   daysLeft ≤ 0 → expired（已过期）
   *   1—3 → urgent（紧急）
   *   4—7 → near（临期）
   *   > 7 → normal（正常）
   *
   * previewDate 省略 / undefined / null 时，使用真实当前日期；
   * 显式传入时按该日期计算，便于测试与未来预览。函数只读取日期字符串，不修改任何记录或存储。
   * 非法到期日或非法预览日返回 null，不返回伪造状态。
   *
   * @param {string} expiryDate YYYY-MM-DD
   * @param {string} [previewDate] YYYY-MM-DD；省略时取真实今天
   * @returns {{level: 'expired'|'urgent'|'near'|'normal', daysLeft: number, label: string}|null}
   */
  function getExpiryStatus(expiryDate, previewDate) {
    const expiryCheck = validateDateString(expiryDate, '到期日期');
    if (!expiryCheck.valid) {
      return null;
    }

    let previewValue;
    if (previewDate === undefined || previewDate === null) {
      previewValue = getRealToday();
    } else {
      const previewCheck = validateDateString(previewDate, '预览日期');
      if (!previewCheck.valid) {
        return null;
      }
      previewValue = previewCheck.value;
    }

    const daysLeft = Math.round(
      (isoDateToUtcMs(expiryCheck.value) - isoDateToUtcMs(previewValue)) / DAY_MS
    );

    let level;
    if (daysLeft <= 0) {
      level = 'expired';
    } else if (daysLeft <= 3) {
      level = 'urgent';
    } else if (daysLeft <= 7) {
      level = 'near';
    } else {
      level = 'normal';
    }

    return {
      level: level,
      daysLeft: daysLeft,
      label: STATUS_LABELS[level]
    };
  }

  App.rules = Object.freeze({
    LIMITS: LIMITS,
    STATUS_LABELS: STATUS_LABELS,
    NO_MATCH_MESSAGE: NO_MATCH_MESSAGE,
    SHELF_LIFE_KEYWORD_RULES: SHELF_LIFE_KEYWORD_RULES,
    SHELF_LIFE_CATEGORY_RULES: SHELF_LIFE_CATEGORY_RULES,
    recommendShelfLife: recommendShelfLife,
    calculateExpiryDate: calculateExpiryDate,
    getExpiryStatus: getExpiryStatus,
    validateDateString: validateDateString,
    normalizeDateString: normalizeDateString,
    validateShelfLifeDays: validateShelfLifeDays,
    validateExpiryInputs: validateExpiryInputs,
    getRealToday: getRealToday
  });

  // 便于 Node.js 测试直接 require；在浏览器中 module 不存在，不影响经典脚本加载。
  if (typeof module === 'object' && module && module.exports) {
    module.exports = App.rules;
  }
})(globalThis);
