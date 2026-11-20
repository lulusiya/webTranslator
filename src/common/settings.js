/**
 * 配置存储：默认值 + 读写 API。
 * 所有配置集中存放在 chrome.storage.local 的 settings 键下，options / popup / content / sw 共享。
 */
(function () {
  const TN = (globalThis.TN = globalThis.TN || {});
  const U = TN.util || (TN.util = {});
  if (TN.settings) return;

  const DEFAULT_SYSTEM_PROMPT = [
    '你是一个专业的翻译引擎，正在为用户做网页双语对照翻译。',
    '把下面的内容从 {source} 翻译成 {target}。',
    '',
    '要求：',
    '1. 只输出译文本身，不要解释、不要音标、不要注释、不要加引号包裹。',
    '2. 保留原文的换行、标点结构、数字、URL、邮箱、代码标识符、变量名与专有名词。',
    '3. 保持原文的语气与文体；技术术语按该领域通用译法处理。',
    '4. 如果某个片段本身已经是 {target}，或没有可翻译的文字内容（例如纯数字、符号），请原样返回它。',
    '5. 数学公式、化学式、型号编号保持原样。',
  ].join('\n');

  const DEFAULTS = {
    version: 1,
    // 多个翻译服务配置，用户可随意增删
    providers: [
      {
        id: 'p_openai',
        type: 'openai',
        name: '大模型接口（OpenAI 兼容）',
        enabled: true,
        baseUrl: 'https://api.openai.com/v1',
        apiKey: '',
        model: 'gpt-4o-mini',
        authHeader: 'bearer',
        temperature: 0,
        extraHeaders: '',
        jsonMode: false,
      },
      {
        id: 'p_google_free',
        type: 'googleFree',
        name: 'Google 翻译（免费 / 需能访问 Google）',
        enabled: true,
      },
      {
        id: 'p_bing_free',
        type: 'bingFree',
        name: '必应翻译（实验性）',
        enabled: false,
      },
    ],
    activeProviderId: 'p_openai',

    languages: {
      source: 'auto',
      target: 'zh-CN',
    },

    display: {
      mode: 'bilingual', // bilingual | translationOnly
      fontScale: 1,
      colorMode: 'subtle', // subtle | inherit | blue | green | highlight
      separator: true,
      loadingHint: true, // 翻译中的占位提示
      inlineSpacing: true, // 行内元素翻译后补一个空格
    },

    engine: {
      batchSize: 6, // 一次请求最多合并多少个段落
      batchMaxChars: 1200, // 一次请求合并文本的上限字符数
      concurrency: 2, // 并发请求数
      protocol: 'json', // json | lines | single
      retries: 1,
      cacheEnabled: true,
      cacheTTLDays: 30,
      skipSameLang: true,
      lazy: false, // true = 只翻译滚动到视口附近的段落
    },

    prompt: {
      system: DEFAULT_SYSTEM_PROMPT,
    },

    glossary: [], // [{ from: 'Transformer', to: '变换器' }]

    rules: {
      autoTranslate: 'off', // off | always
      sites: {}, // { 'example.com': 'on' | 'off' }
    },

    ui: {
      floatingBall: true,
      selectionPopup: true,
      selectionMode: 'inline', // inline = 直接插进页面；panel = 悬浮面板
      hoverTranslate: false,
      skipCode: true,
      scope: 'auto', // auto = 自动只翻正文；page = 整页
      navMode: 'skip', // skip | append | replace —— 侧边目录/导航栏怎么处理
      skipSelectors: '', // 逗号/换行分隔的 CSS 选择器
      toolbarPosition: 'right-bottom',
    },
  };

  /* -------------------------------------------------------------- 深合并工具 */
  function isPlainObject(v) {
    return v && typeof v === 'object' && !Array.isArray(v);
  }

  function merge(base, patch) {
    if (!isPlainObject(patch)) return patch === undefined ? base : patch;
    const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
    for (const k of Object.keys(patch)) {
      const bv = out[k];
      const pv = patch[k];
      out[k] = isPlainObject(bv) && isPlainObject(pv) ? merge(bv, pv) : pv;
    }
    return out;
  }

  function withDefaults(stored) {
    const merged = merge(DEFAULTS, stored || {});
    // providers 是数组，整体覆盖；但要补齐缺省字段
    merged.providers = (merged.providers || []).map((p) => merge({ enabled: true }, p));
    if (!merged.providers.some((p) => p.id === merged.activeProviderId)) {
      merged.activeProviderId = merged.providers[0] ? merged.providers[0].id : '';
    }
    return merged;
  }

  /* --------------------------------------------------------------- 存储读写 */
  let memo = null;
  let memoAt = 0;

  async function readRaw() {
    const data = await chrome.storage.local.get('settings');
    return data.settings || null;
  }

  async function get(force) {
    if (!force && memo && Date.now() - memoAt < 1500) return memo;
    const raw = await readRaw();
    memo = withDefaults(raw);
    memoAt = Date.now();
    return memo;
  }

  /** 局部更新（深合并），返回最新完整配置 */
  async function save(patch) {
    const cur = await readRaw();
    const next = merge(withDefaults(cur || {}), patch);
    next.providers = next.providers.map((p) => merge({ enabled: true }, p));
    await chrome.storage.local.set({ settings: next });
    memo = next;
    memoAt = Date.now();
    return next;
  }

  async function replace(next) {
    const clean = withDefaults(next);
    await chrome.storage.local.set({ settings: clean });
    memo = clean;
    memoAt = Date.now();
    return clean;
  }

  async function reset() {
    return replace(JSON.parse(JSON.stringify(DEFAULTS)));
  }

  function onChange(cb) {
    const listener = (changes, area) => {
      if (area !== 'local' || !changes.settings) return;
      memo = withDefaults(changes.settings.newValue);
      memoAt = Date.now();
      cb(memo);
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }

  function getProvider(settings, id) {
    return (settings.providers || []).find((p) => p.id === (id || settings.activeProviderId)) || null;
  }

  /** 指定主机是否自动翻译：返回 true/false/null（未设置） */
  function siteRule(settings, host) {
    const sites = (settings.rules && settings.rules.sites) || {};
    if (host && sites[host]) return sites[host] === 'on';
    return null;
  }

  TN.settings = {
    DEFAULTS,
    DEFAULT_SYSTEM_PROMPT,
    get,
    save,
    replace,
    reset,
    onChange,
    getProvider,
    siteRule,
    merge,
    withDefaults,
  };
})();
