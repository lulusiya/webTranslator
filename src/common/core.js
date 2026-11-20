/**
 * 公共基础库：常量、消息类型、语言表、纯函数工具。
 * 同时被 content script（classic script）和 service worker（importScripts）加载。
 * 所有导出挂在 globalThis.TN 上。
 */
(function () {
  const TN = (globalThis.TN = globalThis.TN || {});
  if (TN.coreReady) return;
  TN.coreReady = true;

  /* ---------------------------------------------------------------- 消息类型 */
  TN.MSG = {
    GET_STATE: 'tn:get-state',
    TRANSLATE: 'tn:translate',
    TEST_PROVIDER: 'tn:test-provider',
    CACHE_CLEAR: 'tn:cache-clear',
    CACHE_STATS: 'tn:cache-stats',
    STATS: 'tn:stats',
    OPEN_OPTIONS: 'tn:open-options',
    GET_PAGE_URL: 'tn:get-page-url',
    SUGGEST_PROVIDER: 'tn:suggest-provider',
  };

  /* ------------------------------------------------------------------ 语言表 */
  TN.LANGS = [
    { code: 'auto', name: '自动检测' },
    { code: 'zh-CN', name: '简体中文', aliases: ['zh', 'zh_CN', 'zh-Hans', 'ZH'] },
    { code: 'zh-TW', name: '繁體中文', aliases: ['zh-TW', 'zh-Hant', 'ZH-HANT'] },
    { code: 'en', name: 'English 英语', aliases: ['en-US', 'en-GB', 'EN', 'EN-US'] },
    { code: 'ja', name: '日本語 日语', aliases: ['ja-JP', 'JA'] },
    { code: 'ko', name: '한국어 韩语', aliases: ['ko-KR', 'KO'] },
    { code: 'fr', name: 'Français 法语', aliases: ['fr-FR', 'FR'] },
    { code: 'de', name: 'Deutsch 德语', aliases: ['de-DE', 'DE'] },
    { code: 'es', name: 'Español 西班牙语', aliases: ['es-ES', 'ES'] },
    { code: 'ru', name: 'Русский 俄语', aliases: ['ru-RU', 'RU'] },
    { code: 'pt', name: 'Português 葡萄牙语', aliases: ['pt-BR', 'pt-PT', 'PT'] },
    { code: 'it', name: 'Italiano 意大利语', aliases: ['it-IT', 'IT'] },
    { code: 'ar', name: 'العربية 阿拉伯语', aliases: ['ar-SA', 'AR'] },
    { code: 'hi', name: 'हिन्दी 印地语', aliases: ['hi-IN'] },
    { code: 'th', name: 'ไทย 泰语', aliases: ['th-TH'] },
    { code: 'vi', name: 'Tiếng Việt 越南语', aliases: ['vi-VN'] },
    { code: 'id', name: 'Bahasa Indonesia 印尼语', aliases: ['id-ID'] },
    { code: 'tr', name: 'Türkçe 土耳其语', aliases: ['tr-TR'] },
    { code: 'nl', name: 'Nederlands 荷兰语', aliases: ['nl-NL'] },
    { code: 'pl', name: 'Polski 波兰语', aliases: ['pl-PL'] },
    { code: 'uk', name: 'Українська 乌克兰语', aliases: ['uk-UA'] },
    { code: 'fa', name: 'فارسی 波斯语', aliases: ['fa-IR'] },
    { code: 'he', name: 'עברית 希伯来语', aliases: ['he-IL', 'iw'] },
    { code: 'sv', name: 'Svenska 瑞典语', aliases: ['sv-SE'] },
    { code: 'ms', name: 'Bahasa Melayu 马来语', aliases: ['ms-MY'] },
    { code: 'fil', name: 'Filipino 菲律宾语', aliases: ['tl'] },
  ];

  /** 语言代码 -> 人类可读名称（提示词里用） */
  TN.langName = function (code) {
    if (!code || code === 'auto') return '自动检测的语言';
    const hit = TN.LANGS.find((l) => l.code.toLowerCase() === String(code).toLowerCase());
    if (!hit) return code;
    return hit.name + ' (' + hit.code + ')';
  };

  /** 把语言代码映射成各服务商接受的写法 */
  TN.langCode = function (code, providerType) {
    const c = code || 'auto';
    if (providerType === 'deepl') {
      const map = {
        'zh-CN': 'ZH',
        'zh-TW': 'ZH-HANT',
        en: 'EN-US',
        ja: 'JA',
        ko: 'KO',
        fr: 'FR',
        de: 'DE',
        es: 'ES',
        ru: 'RU',
        pt: 'PT-PT',
        it: 'IT',
        ar: 'AR',
        tr: 'TR',
        nl: 'NL',
        pl: 'PL',
        uk: 'UK',
        sv: 'SV',
        id: 'ID',
        auto: '',
      };
      return map[c] !== undefined ? map[c] : c.toUpperCase();
    }
    if (providerType === 'bingFree') {
      const map = {
        'zh-CN': 'zh-Hans',
        'zh-TW': 'zh-Hant',
        pt: 'pt',
        fil: 'tl',
        he: 'he',
        auto: '',
      };
      return map[c] !== undefined ? map[c] : c.split('-')[0];
    }
    return c;
  };

  /* -------------------------------------------------------------------- 工具 */
  const U = (TN.util = {});

  U.uid = function (prefix) {
    return (
      (prefix || 'id') + '_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36)
    );
  };

  /** 64bit 级别的内容哈希（两个 32 位滚动值），用于缓存键 */
  U.hash = function (str) {
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 = (Math.imul(h2 ^ c, 0x85ebca6b) + i) >>> 0;
    }
    return h1.toString(36) + '-' + h2.toString(36);
  };

  U.sleep = function (ms) {
    return new Promise((r) => setTimeout(r, ms));
  };

  U.clamp = function (v, min, max) {
    return Math.min(max, Math.max(min, v));
  };

  U.escapeHtml = function (s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));
  };

  /** 合并连续空白，去掉首尾空白 */
  U.squash = function (s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  };

  /** 去掉模型可能输出的 ```json 围栏 */
  U.stripFence = function (s) {
    let t = String(s || '').trim();
    const m = t.match(/^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?```$/);
    if (m) t = m[1].trim();
    return t;
  };

  /** 从文本里抠出第一个完整 JSON 值 */
  U.extractJson = function (s) {
    const t = U.stripFence(s);
    try {
      return JSON.parse(t);
    } catch (_) {}
    const start = t.search(/[[{]/);
    if (start < 0) return null;
    const open = t[start];
    const close = open === '{' ? '}' : ']';
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < t.length; i++) {
      const ch = t[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === open) depth++;
      else if (ch === close) {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(t.slice(start, i + 1));
          } catch (_) {
            return null;
          }
        }
      }
    }
    return null;
  };

  /** 按 JSON 路径取值，支持 a.b[0].c */
  U.getPath = function (obj, path) {
    if (!path) return obj;
    const parts = String(path)
      .replace(/\[(\d+)\]/g, '.$1')
      .split('.')
      .filter(Boolean);
    let cur = obj;
    for (const p of parts) {
      if (cur === null || cur === undefined) return undefined;
      cur = cur[p];
    }
    return cur;
  };

  U.debounce = function (fn, ms) {
    let t = 0;
    const wrapped = function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), ms);
    };
    wrapped.cancel = () => clearTimeout(t);
    return wrapped;
  };

  /** 简单信号量，用于限制并发 */
  U.createLimiter = function (max) {
    let active = 0;
    const queue = [];
    const next = () => {
      if (active >= max || !queue.length) return;
      active++;
      const { fn, resolve, reject } = queue.shift();
      Promise.resolve()
        .then(fn)
        .then(resolve, reject)
        .finally(() => {
          active--;
          next();
        });
    };
    return function run(fn) {
      return new Promise((resolve, reject) => {
        queue.push({ fn, resolve, reject });
        next();
      });
    };
  };

  /** 粗略判断文本里是否已经有目标语言（避免中->中被重复翻译） */
  const CJK_LANGS = ['zh-CN', 'zh-TW', 'ja'];
  U.scriptOf = function (ch) {
    const c = ch.codePointAt(0);
    if (c >= 0x4e00 && c <= 0x9fff) return 'han';
    if (c >= 0x3040 && c <= 0x30ff) return 'kana';
    if (c >= 0xac00 && c <= 0xd7af) return 'hangul';
    if (c >= 0x0400 && c <= 0x04ff) return 'cyrillic';
    if (c >= 0x0600 && c <= 0x06ff) return 'arabic';
    if (/[A-Za-z\u00c0-\u024f]/.test(ch)) return 'latin';
    return '';
  };

  U.looksLikeTarget = function (text, target) {
    const letters = Array.from(text).filter((ch) => U.scriptOf(ch));
    if (letters.length < 4) return false;
    const counts = {};
    for (const ch of letters) {
      const s = U.scriptOf(ch);
      counts[s] = (counts[s] || 0) + 1;
    }
    const total = letters.length;
    if (CJK_LANGS.includes(target)) {
      const han = (counts.han || 0) + (counts.kana || 0) + (counts.hangul || 0);
      if (counts.kana && (counts.kana || 0) / total > 0.1) return target === 'ja';
      return han / total > 0.55;
    }
    if (target === 'ko') return (counts.hangul || 0) / total > 0.5;
    if (target === 'ru' || target === 'uk') return (counts.cyrillic || 0) / total > 0.5;
    if (target === 'ar' || target === 'fa' || target === 'he')
      return (counts.arabic || 0) / total > 0.5;
    // 拉丁语系目标：脚本层面无法区分英语/法语/德语，交给模型判断（提示词里会要求原样返回）
    // 但如果文本里混入了大量汉字/假名/韩文，那一定不是目标语言
    const asian = (counts.han || 0) + (counts.kana || 0) + (counts.hangul || 0);
    if (asian / total > 0.3) return false;
    return false;
  };

  /** 文本是否值得翻译（过滤纯数字、纯符号、极短） */
  U.worthTranslating = function (text) {
    const t = text.trim();
    if (!t) return false;
    const letters = t.match(/[\p{L}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu);
    if (!letters || letters.length < 2) return false;
    if (t.length > 12000) return false;
    return true;
  };
})();
