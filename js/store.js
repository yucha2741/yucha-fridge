/*
 * 家庭冰箱 · 本地存储与会话状态（阶段 1）
 *
 * 持久化约定：
 * - localStorage 只写 fridge-keeper:v1:state 一个键；
 * - saveState 用显式白名单构造快照，previewDate 永远不会被序列化。
 *
 * previewDate 约定（未来预览补充功能；阶段 3 已接入库存首页入口）：
 * - 只存在本文件的内存对象 App.session 中，页面刷新就重新初始化为真实今天；
 * - 默认真实当前日期；库存首页右上角入口只允许选今天及未来，提供“重置为今天”；
 * - 只影响库存首页的显示与统计，不参与新增食材的默认购买日期，也不参与消耗时间戳；
 * - 不写入食材记录、不写入 localStorage、不进入导出 / 导入 JSON。
 * - 新增食材的购买日期始终默认真实今天，不跟随 previewDate（阶段 3 实现）。
 * - 消耗记录的 consumedAt 使用真实当前时间，不跟随 previewDate（阶段 4 实现）。
 */
(function (root) {
  'use strict';

  const App = root.FridgeKeeper;
  if (!App || !App.STORAGE_KEYS || !App.sampleData) {
    throw new Error('请按顺序加载 js/data-model.js、js/sample-data.js、js/store.js。');
  }

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  /** 按浏览器本地时区输出 YYYY-MM-DD，不经过 UTC 日期截断。 */
  function formatLocalDate(date) {
    return [
      date.getFullYear(),
      pad2(date.getMonth() + 1),
      pad2(date.getDate())
    ].join('-');
  }

  /**
   * 真实当前日期。可选 referenceNow 只用于测试和可重复验证；
   * 业务调用不传参数，永远取系统真实时钟，而不是 previewDate。
   */
  function getRealToday(referenceNow) {
    const now = referenceNow && typeof referenceNow.getFullYear === 'function'
      ? referenceNow
      : new Date();
    return formatLocalDate(now);
  }

  /*
   * 会话级 previewDate：页面脚本执行时初始化为真实今天。
   * 它不来自 localStorage，也不提供给保存 / 导出函数。
   * 库存首页右上角的日期入口通过 setPreviewDate() 修改此内存值；它不接受过去日期。
   */
  const session = {
    previewDate: getRealToday()
  };

  /**
   * 库存首页“当前有效日期”的统一读取口径（后续阶段的显示与统计使用）。
   * 阶段 1 只预留接口，不调用它，也不做任何临期分级。
   */
  function getEffectiveDate() {
    return session.previewDate;
  }

  /**
   * 校验并设置当前会话的预览日期（只改内存，不写 localStorage）。
   * 只允许真实今天及未来日期；过去日期、非法日期返回明确错误，不改变原预览值。
   *
   * @param {string} value YYYY-MM-DD（日期输入控件的值）
   * @returns {{ok: boolean, date: string, error: string|null}}
   */
  function setPreviewDate(value) {
    const today = getRealToday();

    if (!App.rules || typeof App.rules.validateDateString !== 'function') {
      return {
        ok: false,
        date: session.previewDate,
        error: '规则模块尚未加载，无法校验预览日期。'
      };
    }

    const check = App.rules.validateDateString(value, '预览日期');
    if (!check.valid) {
      return {
        ok: false,
        date: session.previewDate,
        error: '请选择有效的日期（YYYY-MM-DD）。'
      };
    }

    if (check.value < today) {
      return {
        ok: false,
        date: session.previewDate,
        error: '不能选择过去日期，请选择今天或未来日期。'
      };
    }

    session.previewDate = check.value;
    return { ok: true, date: session.previewDate, error: null };
  }

  /** 重置为真实今天，返回重置后的日期；只改内存。 */
  function resetPreviewDate() {
    session.previewDate = getRealToday();
    return session.previewDate;
  }

  function getStorage() {
    try {
      return root.localStorage || null;
    } catch (error) {
      // 某些浏览器在受限上下文访问 localStorage 会直接抛异常；降级为内存样例。
      return null;
    }
  }

  function isRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  /*
   * 加载安全所需的最小结构检查：顶层形状 + 每条记录都是对象。
   * 各字段的完整类型 / 枚举 / 范围校验属于阶段 3 的入库与导入校验，不在阶段 1 实现。
   * 只要结构不安全，就按“无法识别”降级处理，避免渲染时因 null 等异常中断，同时不覆盖原文。
   */
  function isStateShape(value) {
    return Boolean(
      isRecord(value) &&
      value.schemaVersion === App.SCHEMA_VERSION &&
      Array.isArray(value.ingredients) &&
      value.ingredients.every(isRecord) &&
      Array.isArray(value.recipes) &&
      value.recipes.every(isRecord) &&
      Array.isArray(value.consumptionHistory) &&
      value.consumptionHistory.every(isRecord)
    );
  }

  /** 只保留契约内的 state 字段，不把任何会话状态混入持久化对象。 */
  function pickStateFields(value) {
    return {
      schemaVersion: App.SCHEMA_VERSION,
      ingredients: value.ingredients,
      recipes: value.recipes,
      consumptionHistory: value.consumptionHistory
    };
  }

  function readState(storage) {
    if (!storage) {
      return { status: 'unavailable', state: null };
    }

    let raw;
    try {
      raw = storage.getItem(App.STORAGE_KEYS.STATE);
    } catch (error) {
      return { status: 'unavailable', state: null };
    }

    if (raw === null || raw === undefined) {
      return { status: 'empty', state: null };
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return { status: 'invalid', state: null };
    }

    if (!isStateShape(parsed)) {
      return { status: 'invalid', state: null };
    }

    return { status: 'ok', state: pickStateFields(parsed) };
  }

  /**
   * 读取已保存的 state；没有、损坏或版本不一致时返回 null，不擅自覆盖。
   * 页面初始化请使用 initializeStore()，它负责在缺失时写入样例。
   */
  function loadState() {
    const result = readState(getStorage());
    return result.status === 'ok' ? result.state : null;
  }

  /**
   * 保存 state 到唯一的 localStorage 键。
   * 显式白名单在这里二次保证：previewDate、exportedAt、当前视图等都不会落盘。
   */
  function saveState(state, storage) {
    if (!state || !Array.isArray(state.ingredients) ||
        !Array.isArray(state.recipes) || !Array.isArray(state.consumptionHistory)) {
      return false;
    }

    const snapshot = pickStateFields(state);
    try {
      const target = storage || getStorage();
      if (!target) {
        return false;
      }
      target.setItem(App.STORAGE_KEYS.STATE, JSON.stringify(snapshot));
      return true;
    } catch (error) {
      return false;
    }
  }

  /**
   * 页面启动入口：
   * - 已有合法 state → 直接读取，不重复初始化；
   * - 从未初始化 → 以真实今天（referenceNow 仅测试用）生成样例并写入一次；
   * - 已有但无法识别 / localStorage 不可用 / 写入失败 → 仅用内存样例展示并给出提示，
   *   不覆盖已有但无法识别的数据。
   *
   * @returns {{state: object, source: 'storage'|'sample'|'sample-memory', persistent: boolean, writeProtected: boolean, warning: string|null}}
   */
  function initializeStore(referenceNow) {
    const storage = getStorage();
    const read = readState(storage);
    const today = getRealToday(referenceNow);

    if (read.status === 'ok') {
      return {
        state: read.state,
        source: 'storage',
        persistent: true,
        writeProtected: false,
        warning: null
      };
    }

    if (read.status === 'invalid') {
      return {
        state: App.sampleData.createSampleState(today),
        source: 'sample-memory',
        persistent: false,
        writeProtected: true,
        warning: '检测到本地已有数据，但当前版本无法识别。为保护原数据，本次未覆盖它，只临时展示内存中的样例。'
      };
    }

    const sampleState = App.sampleData.createSampleState(today);

    if (read.status === 'unavailable') {
      return {
        state: sampleState,
        source: 'sample-memory',
        persistent: false,
        writeProtected: false,
        warning: '当前浏览器无法使用 localStorage，本次仅在内存中展示样例，刷新后不会保留。'
      };
    }

    const saved = saveState(sampleState, storage);
    if (!saved) {
      return {
        state: sampleState,
        source: 'sample-memory',
        persistent: false,
        writeProtected: false,
        warning: '样例数据写入 localStorage 失败，本次仅在内存中展示，刷新后不会保留。'
      };
    }

    return {
      state: sampleState,
      source: 'sample',
      persistent: true,
      writeProtected: false,
      warning: null
    };
  }

  App.session = session;
  App.getRealToday = getRealToday;
  App.getEffectiveDate = getEffectiveDate;
  App.setPreviewDate = setPreviewDate;
  App.resetPreviewDate = resetPreviewDate;
  App.storage = Object.freeze({
    loadState: loadState,
    saveState: saveState,
    initializeStore: initializeStore
  });
})(globalThis);
