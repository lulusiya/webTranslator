/**
 * 翻译服务实现测试：请求构造、响应解析、错误处理、调度（去重/分批/缓存/降级）。
 * 运行: node tests/test-providers.cjs
 */
const { makeEnv } = require('./env.cjs');
let pass = 0;
let fail = 0;
const ok = (n, c, i) => {
  if (c) pass++;
  else {
    fail++;
    console.log('FAIL', n, i === undefined ? '' : i);
  }
};
const eq = (n, a, b) => ok(n, JSON.stringify(a) === JSON.stringify(b), 'got ' + JSON.stringify(a) + ' exp ' + JSON.stringify(b));

(async () => {
  const { w, run } = makeEnv();
  run(['src/common/core.js', 'src/common/settings.js', 'src/common/prompt.js', 'src/common/providers.js']);
  const TN = w.TN;
  const settings = TN.settings.withDefaults({
    prompt: { system: '把 {source} 翻译成 {target}' },
    glossary: [],
    languages: { source: 'auto', target: 'zh-CN' },
  });

  let calls = [];
  const setFetch = (fn) => {
    w.fetch = (...args) => {
      calls.push(args);
      return fn(...args);
    };
  };
  const jsonRes = (obj, status = 200) =>
    Promise.resolve({ ok: status < 400, status, text: () => Promise.resolve(JSON.stringify(obj)) });

  /* --- OpenAI 兼容 --- */
  calls = [];
  setFetch(() => jsonRes({ choices: [{ message: { content: '{"translations":["你好","世界"]}' } }], usage: { total_tokens: 12 } }));
  const openai = {
    id: 'p1',
    type: 'openai',
    name: 'o',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'sk-x',
    model: 'deepseek-chat',
    temperature: 0,
    jsonMode: true,
  };
  let r = await TN.providers.translate({ provider: openai, texts: ['Hello', 'World'], from: 'en', to: 'zh-CN', settings, protocol: 'json' });
  eq('openai 解析译文', r.texts, ['你好', '世界']);
  eq('openai url', calls[0][0], 'https://api.deepseek.com/v1/chat/completions');
  const body = JSON.parse(calls[0][1].body);
  eq('openai model', body.model, 'deepseek-chat');
  eq('openai auth', calls[0][1].headers.Authorization, 'Bearer sk-x');
  eq('openai response_format', body.response_format, { type: 'json_object' });
  ok('openai 系统提示词已替换', body.messages[0].content.includes('English') || body.messages[0].content.includes('英文'));
  eq('openai usage', r.usage.total_tokens, 12);

  /* --- 非 JSON 协议 --- */
  calls = [];
  setFetch(() => jsonRes({ choices: [{ message: { content: '1. 你好\n2. 世界' } }] }));
  r = await TN.providers.translate({ provider: { ...openai, jsonMode: false }, texts: ['Hello', 'World'], from: 'en', to: 'zh-CN', settings, protocol: 'lines' });
  eq('openai lines 协议解析', r.texts, ['你好', '世界']);
  eq('openai lines 不发 response_format', JSON.parse(calls[0][1].body).response_format, undefined);

  /* --- 错误处理 --- */
  setFetch(() => jsonRes({ error: { message: 'Invalid API key' } }, 401));
  let err = null;
  try {
    await TN.providers.translate({ provider: openai, texts: ['a'], from: 'en', to: 'zh-CN', settings, protocol: 'json' });
  } catch (e) {
    err = e;
  }
  ok('openai 401 报错信息', err && /401/.test(err.message) && /API Key/.test(err.message), err && err.message);
  ok('openai 401 不重试', err && err.retryable === false);

  /* --- DeepL --- */
  calls = [];
  setFetch(() => jsonRes({ translations: [{ text: '你好' }, { text: '世界' }] }));
  const deepl = { id: 'p2', type: 'deepl', name: 'd', apiKey: 'k:fx' };
  r = await TN.providers.translate({ provider: deepl, texts: ['Hello', 'World'], from: 'en', to: 'zh-CN', settings, protocol: 'json' });
  eq('deepl 译文', r.texts, ['你好', '世界']);
  eq('deepl target_lang', new URLSearchParams(calls[0][1].body).get('target_lang'), 'ZH');
  eq('deepl source_lang', new URLSearchParams(calls[0][1].body).get('source_lang'), 'EN-US');
  eq('deepl auth', calls[0][1].headers.Authorization, 'DeepL-Auth-Key k:fx');

  /* --- Google 免费 --- */
  calls = [];
  setFetch(() => jsonRes([[['你好世界', 'Hello world']], null, 'en']));
  const gfree = { id: 'p3', type: 'googleFree', name: 'g' };
  r = await TN.providers.translate({ provider: gfree, texts: ['Hello world'], from: 'auto', to: 'zh-CN', settings, protocol: 'json' });
  eq('googleFree 译文', r.texts, ['你好世界']);
  ok('googleFree url', calls[0][0].includes('translate_a/single') && calls[0][0].includes('tl=zh-CN'));

  /* --- 自定义模板 POST --- */
  calls = [];
  setFetch(() => jsonRes({ data: { translations: [{ dst: '你好' }] } }));
  const custom = {
    id: 'p4',
    type: 'custom',
    name: 'c',
    url: 'https://x.dev/t',
    method: 'POST',
    bodyTemplate: '{"q": {{texts_json}}, "to":"{{to}}"}',
    headers: '{"X-Token":"abc"}',
    responsePath: 'data.translations',
    batchable: true,
  };
  r = await TN.providers.translate({ provider: custom, texts: ['Hello'], from: 'en', to: 'zh-CN', settings, protocol: 'json' });
  eq('custom 译文', r.texts, ['你好']);
  eq('custom body', JSON.parse(calls[0][1].body), { q: ['Hello'], to: 'zh-CN' });
  eq('custom header', calls[0][1].headers['X-Token'], 'abc');

  /* --- 自定义模板 GET --- */
  calls = [];
  setFetch(() => jsonRes({ result: '你好' }));
  const customGet = { id: 'p5', type: 'custom', name: 'c2', url: 'https://x.dev/t', method: 'GET', responsePath: 'result', batchable: false };
  r = await TN.providers.translate({ provider: customGet, texts: ['Hello'], from: 'en', to: 'zh-CN', settings, protocol: 'json' });
  eq('custom GET 译文', r.texts, ['你好']);
  ok('custom GET q 参数', calls[0][0].includes('q=Hello'), calls[0][0]);

  /* --- 批量能力判定 --- */
  ok('googleFree 不支持批量', TN.providers.supportsBatch({ type: 'googleFree' }, 'json') === false);
  ok('openai 支持批量', TN.providers.supportsBatch({ type: 'openai' }, 'json') === true);
  ok('single 协议强制单条', TN.providers.supportsBatch({ type: 'openai' }, 'single') === false);
  ok('custom 关闭 batchable 后单条', TN.providers.supportsBatch({ type: 'custom', batchable: false }, 'json') === false);

  /* --- 调度：去重 / 分批 / 缓存 / 降级 / 回落 --- */
  run(['src/common/cache.js', 'src/common/translator.js']);
  const stubCache = {
    keyOf: ({ providerSig, from, to, text }) => [providerSig, from, to, text].join('|'),
    getMany: async () => new Map(),
    putMany: async () => {},
  };
  w.TN.cache = stubCache;

  calls = [];
  setFetch(async (url, init) => {
    const b = JSON.parse(init.body);
    const segs = JSON.parse(b.messages[1].content).segments;
    return jsonRes({ choices: [{ message: { content: JSON.stringify({ translations: segs.map((s) => '译:' + s) }) } }] });
  });
  const st2 = TN.settings.withDefaults({
    providers: [{ ...openai, id: 'pX' }],
    activeProviderId: 'pX',
    engine: { batchSize: 2, batchMaxChars: 1000, concurrency: 2, protocol: 'json', retries: 0, cacheEnabled: false },
  });
  const out = await TN.translator.translate({ texts: ['a', 'b', 'c', 'a'], settings: st2, from: 'en', to: 'zh-CN' });
  eq('调度去重 + 结果按输入顺序', out.results, ['译:a', '译:b', '译:c', '译:a']);
  eq('调度分批数量', calls.length, 2);
  eq('调度 stats.chars', out.stats.chars, 3);
  eq('调度 providerName', out.providerName, 'o');

  const hitCache = { ...stubCache, getMany: async (keys) => new Map(keys.map((k) => [k, '缓存:' + k.split('|').pop()])) };
  w.TN.cache = hitCache;
  calls = [];
  const out2 = await TN.translator.translate({
    texts: ['a', 'b'],
    settings: { ...st2, engine: { ...st2.engine, cacheEnabled: true } },
    from: 'en',
    to: 'zh-CN',
  });
  eq('缓存命中结果', out2.results, ['缓存:a', '缓存:b']);
  eq('缓存命中不发请求', calls.length, 0);
  eq('缓存命中计数', out2.stats.cacheHits, 2);

  w.TN.cache = stubCache;
  calls = [];
  setFetch(async (url, init) => {
    const b = JSON.parse(init.body);
    const segs = JSON.parse(b.messages[1].content).segments;
    if (segs.length > 1) return jsonRes({ error: { message: 'too many' } }, 400);
    return jsonRes({ choices: [{ message: { content: JSON.stringify({ translations: ['单:' + segs[0]] }) } }] });
  });
  const out3 = await TN.translator.translate({
    texts: ['x', 'y'],
    settings: { ...st2, engine: { ...st2.engine, cacheEnabled: false, retries: 0 } },
    from: 'en',
    to: 'zh-CN',
  });
  eq('批量失败降级为单条', out3.results, ['单:x', '单:y']);
  eq('降级请求数', calls.length, 3);

  const st3 = TN.settings.withDefaults({
    providers: [{ ...openai, apiKey: '' }, { id: 'pB', type: 'bingFree', name: '必应', enabled: true }],
    activeProviderId: 'p1',
  });
  const resolved = TN.translator.resolveProvider(st3);
  eq('未填 Key 回落到免费服务', resolved.provider.type, 'bingFree');
  ok('回落有提示', !!resolved.fallbackFrom);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
