/**
 * 翻译服务提供方（Provider）注册表与实现。
 * 新增服务商：在 TYPES 里加一项，实现 translate()，再在 FIELDS 里描述配置项即可。
 *
 * 所有 translate() 的签名：
 *   async ({ provider, texts, from, to, settings, signal }) => { texts: string[], usage?: object }
 */
(function () {
  const TN = (globalThis.TN = globalThis.TN || {});
  const U = TN.util || (TN.util = {});
  if (TN.providers) return;

  const P = (TN.providers = {});

  class ProviderError extends Error {
    constructor(message, { status = 0, retryable = false, raw = null } = {}) {
      super(message);
      this.name = 'ProviderError';
      this.status = status;
      this.retryable = retryable;
      this.raw = raw;
    }
  }
  P.ProviderError = ProviderError;

  /* ------------------------------------------------------------------ 工具 */

  function joinUrl(base, path) {
    let b = String(base || '').trim();
    if (!b) return b;
    if (!path) return b;
    b = b.replace(/\/+$/, '');
    if (b.toLowerCase().endsWith(String(path).toLowerCase())) return b;
    return b + (String(path).startsWith('/') ? path : '/' + path);
  }

  function parseJsonSafe(text) {
    try {
      return JSON.parse(text);
    } catch (_) {
      return null;
    }
  }

  function headersFrom(provider) {
    const headers = { 'Content-Type': 'application/json' };
    const key = (provider.apiKey || '').trim();
    const mode = provider.authHeader || 'bearer';
    if (key && mode !== 'none') {
      if (mode === 'bearer') headers.Authorization = 'Bearer ' + key;
      else if (mode === 'x-api-key') headers['x-api-key'] = key;
      else if (mode === 'x-goog-api-key') headers['x-goog-api-key'] = key;
      else if (mode === 'api-key') headers['api-key'] = key;
      else if (mode === 'custom' && provider.authHeaderName) {
        headers[provider.authHeaderName] = key;
      }
    }
    const extra = (provider.extraHeaders || '').trim();
    if (extra) {
      const obj = parseJsonSafe(extra);
      if (obj && typeof obj === 'object') {
        for (const [k, v] of Object.entries(obj)) headers[k] = String(v);
      }
    }
    return headers;
  }

  /** 带超时 + 外部中断的 fetch，返回解析后的 JSON（或文本） */
  async function request(url, init = {}, { signal, timeoutMs = 90000, expect = 'json' } = {}) {
    const ctl = new AbortController();
    const onAbort = () => ctl.abort();
    if (signal) {
      if (signal.aborted) ctl.abort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    const timer = setTimeout(() => ctl.abort(), Math.max(5000, timeoutMs));
    let res;
    try {
      res = await fetch(url, Object.assign({}, init, { signal: ctl.signal }));
    } catch (e) {
      clearTimeout(timer);
      if (signal && signal.aborted) throw new ProviderError('已取消');
      if (e && (e.name === 'AbortError' || e.name === 'TimeoutError')) {
        throw new ProviderError('请求超时（' + Math.round(timeoutMs / 1000) + 's），请检查网络或代理', {
          retryable: true,
        });
      }
      throw new ProviderError('网络请求失败：' + (e && e.message ? e.message : e), { retryable: true });
    }
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);

    const raw = await res.text();
    let data = expect === 'json' ? parseJsonSafe(raw) : raw;
    if (!res.ok) {
      const detail =
        (data && (data.error?.message || data.message || data.error_description || data.msg)) ||
        (typeof data === 'string' ? data.slice(0, 300) : '') ||
        raw.slice(0, 300);
      let hint = '';
      if (res.status === 401 || res.status === 403) hint = '（API Key 无效或没有权限）';
      else if (res.status === 404) hint = '（接口地址或模型名不存在）';
      else if (res.status === 429) hint = '（请求过于频繁或额度不足）';
      else if (res.status >= 500) hint = '（服务端错误）';
      throw new ProviderError(
        '接口返回 ' + res.status + ' ' + hint + (detail ? '：' + detail : ''),
        { status: res.status, retryable: res.status === 429 || res.status >= 500, raw }
      );
    }
    if (expect === 'json' && data === null) {
      throw new ProviderError('接口返回的不是合法 JSON：' + raw.slice(0, 200), { retryable: false });
    }
    return data;
  }

  /** 从各种奇怪的响应结构里取出文本 */
  function pickText(content) {
    if (!content) return '';
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .map((p) => (typeof p === 'string' ? p : p && (p.text || p.content) ? p.text || p.content : ''))
        .join('');
    }
    if (typeof content === 'object') return content.text || content.content || '';
    return String(content);
  }

  /* ------------------------------------------------------- 配置项字段描述（给设置页） */

  const FIELDS = {
    openai: [
      {
        key: 'baseUrl',
        label: '接口地址 Base URL',
        type: 'text',
        required: true,
        placeholder: 'https://api.openai.com/v1',
        hint: 'OpenAI 兼容接口的根地址，通常以 /v1 结尾。留空表示用官方地址。',
      },
      { key: 'apiKey', label: 'API Key', type: 'password', placeholder: 'sk-...' },
      { key: 'model', label: '模型名', type: 'text', placeholder: 'gpt-4o-mini' },
      {
        key: 'authHeader',
        label: '鉴权方式',
        type: 'select',
        options: [
          { value: 'bearer', label: 'Authorization: Bearer <key>' },
          { value: 'x-api-key', label: 'x-api-key: <key>' },
          { value: 'api-key', label: 'api-key: <key>' },
          { value: 'none', label: '不发送 Key（本地模型）' },
        ],
      },
      {
        key: 'path',
        label: '接口路径',
        type: 'text',
        placeholder: '/chat/completions',
        hint: '一般留空即可，默认 /chat/completions。',
      },
      {
        key: 'temperature',
        label: 'temperature',
        type: 'number',
        step: '0.1',
        placeholder: '0',
        hint: '翻译场景建议 0 ~ 0.3，越小越稳定。',
      },
      {
        key: 'jsonMode',
        label: '强制 JSON 输出模式（response_format=json_object）',
        type: 'checkbox',
        hint: '官方 OpenAI / DeepSeek 等支持；部分兼容接口不支持，若报错请关闭。',
      },
      { key: 'maxTokens', label: 'max_tokens（留空不发送）', type: 'number', placeholder: '' },
      {
        key: 'extraHeaders',
        label: '附加请求头（JSON）',
        type: 'textarea',
        placeholder: '{"HTTP-Referer":"https://example.com"}',
      },
      { key: 'timeoutMs', label: '超时（毫秒）', type: 'number', placeholder: '90000' },
    ],
    claude: [
      { key: 'apiKey', label: 'API Key', type: 'password', placeholder: 'sk-ant-...' },
      { key: 'model', label: '模型名', type: 'text', placeholder: 'claude-3-5-haiku-latest' },
      {
        key: 'baseUrl',
        label: '接口地址',
        type: 'text',
        placeholder: 'https://api.anthropic.com',
      },
      {
        key: 'proxyUrl',
        label: '中转地址（可选）',
        type: 'text',
        placeholder: 'https://your-proxy.example.com/v1/messages',
        hint: '如果使用中转/镜像站，把完整地址填这里，会覆盖上面的地址。',
      },
      { key: 'maxTokens', label: 'max_tokens', type: 'number', placeholder: '4096' },
      { key: 'temperature', label: 'temperature', type: 'number', step: '0.1', placeholder: '0' },
    ],
    gemini: [
      { key: 'apiKey', label: 'API Key', type: 'password', placeholder: 'AIza...' },
      { key: 'model', label: '模型名', type: 'text', placeholder: 'gemini-2.0-flash' },
      {
        key: 'baseUrl',
        label: '接口地址',
        type: 'text',
        placeholder: 'https://generativelanguage.googleapis.com',
      },
      {
        key: 'proxyUrl',
        label: '中转地址（可选）',
        type: 'text',
        placeholder: 'https://your-proxy.example.com',
        hint: '填中转根地址即可，会拼接 /v1beta/models/{model}:generateContent?key=xxx',
      },
      { key: 'temperature', label: 'temperature', type: 'number', step: '0.1', placeholder: '0' },
    ],
    deepl: [
      { key: 'apiKey', label: 'DeepL Auth Key', type: 'password', placeholder: 'xxxxxxxx-xxxx-...:fx' },
      {
        key: 'baseUrl',
        label: '接口地址',
        type: 'text',
        placeholder: 'https://api-free.deepl.com/v2/translate',
        hint: '免费版 api-free.deepl.com，Pro 版 api.deepl.com。',
      },
    ],
    bingFree: [
      {
        key: 'proxyUrl',
        label: '自定义代理地址（可选）',
        type: 'text',
        placeholder: 'https://your-proxy.example.com',
        hint: '默认直连微软接口，无需任何 Key。该接口是抓微软 Edge 浏览器的内部接口，可能随时失效。',
      },
    ],
    googleFree: [
      {
        key: 'baseUrl',
        label: '接口地址',
        type: 'text',
        placeholder: 'https://translate.googleapis.com',
        hint: '国内需要代理才能访问。',
      },
    ],
    custom: [
      { key: 'url', label: '请求地址', type: 'text', required: true, placeholder: 'https://api.example.com/translate' },
      {
        key: 'method',
        label: '请求方法',
        type: 'select',
        options: [
          { value: 'POST', label: 'POST' },
          { value: 'GET', label: 'GET' },
        ],
      },
      {
        key: 'bodyTemplate',
        label: '请求体模板（POST）',
        type: 'textarea',
        placeholder: '{"text": {{texts_json}}, "source": "{{from}}", "target": "{{to}}"}',
        hint: '可用占位符：{{text}}、{{texts_json}}（JSON 数组原文）、{{texts_quoted}}（带引号并用逗号连接）、{{from}}、{{to}}。',
      },
      {
        key: 'headers',
        label: '请求头（JSON）',
        type: 'textarea',
        placeholder: '{"Authorization":"Bearer xxx"}',
      },
      {
        key: 'responsePath',
        label: '响应文本路径',
        type: 'text',
        placeholder: 'data.translations',
        hint: '支持 a.b[0].c 形式；留空表示响应本身就是译文。',
      },
      {
        key: 'batchable',
        label: '支持一次提交多段文本',
        type: 'checkbox',
        hint: '关闭后每个段落单独发一次请求。',
      },
    ],
  };

  const TYPES = {
    openai: {
      label: '大模型 · OpenAI 兼容接口',
      desc: 'OpenAI / DeepSeek / Moonshot / 智谱 / 通义 / 硅基流动 / OpenRouter / Ollama / one-api …',
      supportsBatch: true,
      llm: true,
      fields: FIELDS.openai,
      defaultConfig: {
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        authHeader: 'bearer',
        temperature: 0,
        jsonMode: false,
      },
      async translate({ provider, texts, from, to, settings, signal, protocol }) {
        const systemPrompt = settings.prompt && settings.prompt.system;
        const built = TN.prompt.build({
          texts: texts.map((t) => TN.prompt.prepare(t, protocol)),
          from,
          to,
          systemPrompt,
          glossary: settings.glossary,
          protocol,
        });
        const url = joinUrl(provider.baseUrl || 'https://api.openai.com/v1', provider.path || '/chat/completions');
        const body = {
          model: provider.model,
          messages: [
            { role: 'system', content: built.system },
            { role: 'user', content: built.user },
          ],
          stream: false,
        };
        if (provider.temperature !== '' && provider.temperature != null) {
          body.temperature = Number(provider.temperature);
        }
        if (provider.maxTokens) body.max_tokens = Number(provider.maxTokens);
        if (provider.jsonMode && protocol === 'json') body.response_format = { type: 'json_object' };

        const data = await request(
          url,
          { method: 'POST', headers: headersFrom(provider), body: JSON.stringify(body) },
          { signal, timeoutMs: Number(provider.timeoutMs) || 90000 }
        );
        const content = pickText(data?.choices?.[0]?.message?.content ?? data?.choices?.[0]?.text);
        if (!content) {
          throw new ProviderError('接口返回内容为空：' + JSON.stringify(data).slice(0, 200));
        }
        return { texts: TN.prompt.parse(content, texts.length, protocol).texts, usage: data?.usage };
      },
    },

    claude: {
      label: 'Anthropic Claude',
      desc: 'claude-3-5-haiku / sonnet 等，可直接填中转地址',
      supportsBatch: true,
      llm: true,
      fields: FIELDS.claude,
      defaultConfig: { model: 'claude-3-5-haiku-latest', baseUrl: 'https://api.anthropic.com', maxTokens: 4096, temperature: 0 },
      async translate({ provider, texts, from, to, settings, signal, protocol }) {
        const built = TN.prompt.build({
          texts: texts.map((t) => TN.prompt.prepare(t, protocol)),
          from,
          to,
          systemPrompt: settings.prompt && settings.prompt.system,
          glossary: settings.glossary,
          protocol,
        });
        const url = provider.proxyUrl || joinUrl(provider.baseUrl || 'https://api.anthropic.com', '/v1/messages');
        const headers = headersFrom(provider);
        delete headers.Authorization;
        headers['x-api-key'] = (provider.apiKey || '').trim();
        headers['anthropic-version'] = '2023-06-01';
        headers['anthropic-dangerous-direct-browser-access'] = 'true';
        const body = {
          model: provider.model,
          max_tokens: Number(provider.maxTokens) || 4096,
          system: built.system,
          messages: [{ role: 'user', content: built.user }],
        };
        if (provider.temperature !== '' && provider.temperature != null) {
          body.temperature = Number(provider.temperature);
        }
        const data = await request(
          url,
          { method: 'POST', headers, body: JSON.stringify(body) },
          { signal, timeoutMs: 90000 }
        );
        const content = (data?.content || [])
          .filter((c) => c && (c.type === 'text' || typeof c.text === 'string'))
          .map((c) => c.text)
          .join('');
        if (!content) throw new ProviderError('Claude 返回内容为空：' + JSON.stringify(data).slice(0, 200));
        return { texts: TN.prompt.parse(content, texts.length, protocol).texts, usage: data?.usage };
      },
    },

    gemini: {
      label: 'Google Gemini',
      desc: 'gemini-2.0-flash / 1.5-flash 等，免费额度较大',
      supportsBatch: true,
      llm: true,
      fields: FIELDS.gemini,
      defaultConfig: { model: 'gemini-2.0-flash', baseUrl: 'https://generativelanguage.googleapis.com', temperature: 0 },
      async translate({ provider, texts, from, to, settings, signal, protocol }) {
        const built = TN.prompt.build({
          texts: texts.map((t) => TN.prompt.prepare(t, protocol)),
          from,
          to,
          systemPrompt: settings.prompt && settings.prompt.system,
          glossary: settings.glossary,
          protocol,
        });
        const base = provider.proxyUrl || provider.baseUrl || 'https://generativelanguage.googleapis.com';
        const path = '/v1beta/models/' + encodeURIComponent(provider.model || 'gemini-2.0-flash') + ':generateContent';
        const url = joinUrl(base, path) + '?key=' + encodeURIComponent(provider.apiKey || '');
        const body = {
          systemInstruction: { parts: [{ text: built.system }] },
          contents: [{ role: 'user', parts: [{ text: built.user }] }],
          generationConfig: {
            temperature: Number(provider.temperature ?? 0),
            responseMimeType: protocol === 'json' ? 'application/json' : 'text/plain',
          },
        };
        const data = await request(
          url,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
          { signal, timeoutMs: 90000 }
        );
        const cand = data?.candidates?.[0];
        const content = (cand?.content?.parts || [])
          .map((p) => (p.text || '') + (p.thought ? '' : ''))
          .join('');
        if (!content) {
          const blocked = data?.promptFeedback?.blockReason;
          throw new ProviderError(
            'Gemini 返回内容为空' + (blocked ? '（被安全策略拦截：' + blocked + '）' : '')
          );
        }
        return { texts: TN.prompt.parse(content, texts.length, protocol).texts, usage: data?.usageMetadata };
      },
    },

    deepl: {
      label: 'DeepL',
      desc: '翻译质量口碑最好的机翻，需要 DeepL API Key（有免费额度）',
      supportsBatch: true,
      llm: false,
      fields: FIELDS.deepl,
      defaultConfig: { baseUrl: 'https://api-free.deepl.com/v2/translate' },
      async translate({ provider, texts, from, to, signal }) {
        const base = provider.baseUrl || 'https://api-free.deepl.com/v2/translate';
        const form = new URLSearchParams();
        for (const t of texts) form.append('text', t);
        form.set('target_lang', TN.langCode(to, 'deepl'));
        if (from && from !== 'auto') form.set('source_lang', TN.langCode(from, 'deepl'));
        const data = await request(
          base,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              Authorization: 'DeepL-Auth-Key ' + (provider.apiKey || '').trim(),
            },
            body: form.toString(),
          },
          { signal, timeoutMs: 60000 }
        );
        const arr = (data?.translations || []).map((t) => t.text || '');
        if (!arr.length) throw new ProviderError('DeepL 未返回译文：' + JSON.stringify(data).slice(0, 200));
        while (arr.length < texts.length) arr.push('');
        return { texts: arr };
      },
    },

    bingFree: {
      label: '必应翻译（实验性）',
      desc: '微软 Edge 内置翻译接口，无需 Key；微软随时可能关闭该接口',
      supportsBatch: true,
      llm: false,
      fields: FIELDS.bingFree,
      defaultConfig: {},
      async translate({ provider, texts, from, to, signal }) {
        const token = await bingToken(signal);
        const base = provider.proxyUrl || 'https://api-edge.cognitive.microsofttranslator.com';
        const params = new URLSearchParams({ 'api-version': '3.0', to: TN.langCode(to, 'bingFree') });
        if (from && from !== 'auto') params.set('from', TN.langCode(from, 'bingFree'));
        const url = joinUrl(base, '/translate') + '?' + params.toString();
        const body = texts.map((t) => ({ Text: t }));
        const data = await request(
          url,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify(body),
          },
          { signal, timeoutMs: 45000 }
        );
        const arr = (Array.isArray(data) ? data : []).map(
          (item) => (item?.translations?.[0]?.text || '').trim()
        );
        if (!arr.length) throw new ProviderError('必应未返回译文：' + JSON.stringify(data).slice(0, 200));
        while (arr.length < texts.length) arr.push('');
        return { texts: arr };
      },
    },

    googleFree: {
      label: 'Google 翻译（免费）',
      desc: 'translate.googleapis.com 免费接口，无需 Key（国内需要代理）',
      supportsBatch: false,
      llm: false,
      fields: FIELDS.googleFree,
      defaultConfig: {},
      async translate({ provider, texts, from, to, signal }) {
        const base = provider.baseUrl || 'https://translate.googleapis.com';
        const out = [];
        for (const text of texts) {
          const params = new URLSearchParams({
            client: 'gtx',
            sl: from && from !== 'auto' ? TN.langCode(from, 'googleFree') : 'auto',
            tl: TN.langCode(to, 'googleFree'),
            dt: 't',
            q: text,
          });
          const data = await request(joinUrl(base, '/translate_a/single') + '?' + params.toString(), {}, { signal, timeoutMs: 30000 });
          const seg = Array.isArray(data?.[0]) ? data[0] : [];
          out.push(seg.map((p) => (p && p[0]) || '').join(''));
        }
        return { texts: out };
      },
    },

    custom: {
      label: '自定义 HTTP 接口（模板）',
      desc: '任意自建/第三方翻译 API，自由拼装请求与解析响应',
      supportsBatch: true,
      llm: false,
      fields: FIELDS.custom,
      defaultConfig: { method: 'POST', batchable: true },
      async translate({ provider, texts, from, to, signal }) {
        const json = JSON.stringify(texts);
        const quoted = texts.map((t) => JSON.stringify(t)).join(',');
        const single = texts.length === 1 ? texts[0] : texts.join('\n');
        const fill = (s) =>
          String(s || '')
            .replace(/\{\{\s*texts_json\s*\}\}/g, json)
            .replace(/\{\{\s*texts_quoted\s*\}\}/g, quoted)
            .replace(/\{\{\s*text\s*\}\}/g, single)
            .replace(/\{\{\s*text_url\s*\}\}/g, encodeURIComponent(single))
            .replace(/\{\{\s*from\s*\}\}/g, from || 'auto')
            .replace(/\{\{\s*to\s*\}\}/g, to || '');

        const method = (provider.method || 'POST').toUpperCase();
        let url = fill(provider.url);
        const headers = {};
        const hdr = parseJsonSafe(provider.headers || '');
        const init = { method, headers };
        if (method === 'GET') {
          // GET：把待翻译文本作为 q 参数（模板里已经拼好的话就不重复加）
          const u = new URL(url);
          if (!u.searchParams.has('q')) u.searchParams.set('q', single);
          url = u.toString();
        } else {
          headers['Content-Type'] = 'application/json';
          init.body = fill(provider.bodyTemplate || '{{texts_json}}');
        }
        if (hdr && typeof hdr === 'object') Object.assign(headers, hdr);
        const data = await request(url, init, { signal, timeoutMs: 60000 });
        let val = provider.responsePath ? U.getPath(data, provider.responsePath) : data;
        if (val === undefined || val === null) {
          throw new ProviderError(
            '按路径 "' + provider.responsePath + '" 未取到译文，原始响应：' + JSON.stringify(data).slice(0, 300)
          );
        }
        let arr;
        if (Array.isArray(val)) {
          arr = val.map((v) =>
            typeof v === 'string' ? v : String(v.text ?? v.translation ?? v.translated_text ?? v.dst ?? v.target ?? '')
          );
        } else if (typeof val === 'object') {
          arr = [String(val.text ?? val.translation ?? val.translated_text ?? '')];
        } else {
          arr = [String(val)];
        }
        while (arr.length < texts.length) arr.push('');
        return { texts: arr.slice(0, texts.length) };
      },
    },
  };

  /* --------------------------------------------------- 必应免费接口 token 管理 */
  let bingCache = { token: '', exp: 0 };

  async function bingToken(signal) {
    const now = Date.now();
    if (bingCache.token && bingCache.exp > now + 60000) return bingCache.token;
    const stored = await chrome.storage.local.get('bingToken');
    const s = stored.bingToken;
    if (s && s.token && s.exp > now + 60000) {
      bingCache = s;
      return s.token;
    }
    const res = await fetch('https://edge.microsoft.com/translate/auth', { signal });
    if (!res.ok) throw new ProviderError('获取必应 token 失败：HTTP ' + res.status, { retryable: true });
    const token = (await res.text()).trim();
    if (!token || token.length < 20) throw new ProviderError('必应 token 格式异常', { retryable: true });
    const exp = now + 8 * 60 * 1000;
    bingCache = { token, exp };
    chrome.storage.local.set({ bingToken: { token, exp } }).catch(() => {});
    return token;
  }

  /* --------------------------------------------------------- 对外 API */

  P.TYPES = TYPES;
  P.list = () => Object.entries(TYPES).map(([id, t]) => ({ id, label: t.label, desc: t.desc }));

  P.getConfig = function (settings, id) {
    return (settings.providers || []).find((p) => p.id === id) || null;
  };

  /** 该服务商在给定协议下是否支持批量 */
  P.supportsBatch = function (provider, protocol) {
    if (!provider) return false;
    const t = TYPES[provider.type];
    if (!t) return false;
    // 「逐段」协议只对大模型有意义；DeepL / 免费接口本身就不需要提示词，照旧批量
    if (protocol === 'single' && t.llm) return false;
    if (provider.type === 'custom' && provider.batchable === false) return false;
    return !!t.supportsBatch;
  };

  /**
   * 翻译一批文本。
   * @returns {Promise<{texts: string[], usage?: object}>}
   */
  P.translate = async function ({ provider, texts, from, to, settings, signal, protocol }) {
    const t = TYPES[provider.type];
    if (!t) throw new ProviderError('未知的翻译服务类型：' + provider.type);
    const proto = protocol || 'json';
    const res = await t.translate({ provider, texts, from, to, settings, signal, protocol: proto });
    return {
      texts: (res.texts || []).map((s) => (s == null ? '' : String(s))),
      usage: res.usage,
    };
  };

  P.fieldsFor = function (type) {
    return FIELDS[type] || [];
  };

  /** 设置页「快速填充」预设 */
  P.PRESETS = [
    { label: 'OpenAI 官方', patch: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', authHeader: 'bearer' } },
    { label: 'DeepSeek 深度求索', patch: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', authHeader: 'bearer', jsonMode: true } },
    { label: '月之暗面 Moonshot', patch: { baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k', authHeader: 'bearer' } },
    { label: '智谱 GLM', patch: { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash', authHeader: 'bearer' } },
    { label: '通义千问（DashScope）', patch: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', authHeader: 'bearer' } },
    { label: '硅基流动 SiliconFlow', patch: { baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-7B-Instruct', authHeader: 'bearer' } },
    { label: 'OpenRouter', patch: { baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini', authHeader: 'bearer' } },
    { label: 'Groq（快）', patch: { baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', authHeader: 'bearer' } },
    { label: 'Ollama 本地', patch: { baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b', authHeader: 'none' } },
    { label: 'LM Studio 本地', patch: { baseUrl: 'http://localhost:1234/v1', model: 'local-model', authHeader: 'none' } },
    { label: 'one-api / new-api 自建', patch: { baseUrl: 'http://localhost:3000/v1', model: 'gpt-4o-mini', authHeader: 'bearer' } },
  ];

  /* ------------------------------------------- 流式翻译（只给划词面板用）*/
  P.translateStream = async function ({ provider, text, from, to, settings, signal, onDelta }) {
    if (provider.type !== 'openai') {
      const r = await P.translate({ provider, texts: [text], from, to, settings, signal, protocol: 'single' });
      onDelta(r.texts[0] || '', true);
      return r.texts[0] || '';
    }
    const built = TN.prompt.build({
      texts: [text],
      from,
      to,
      systemPrompt: settings.prompt && settings.prompt.system,
      glossary: settings.glossary,
      protocol: 'single',
    });
    const url = joinUrl(provider.baseUrl || 'https://api.openai.com/v1', provider.path || '/chat/completions');
    const body = {
      model: provider.model,
      messages: [
        { role: 'system', content: built.system },
        { role: 'user', content: built.user },
      ],
      stream: true,
    };
    if (provider.temperature !== '' && provider.temperature != null) body.temperature = Number(provider.temperature);
    const res = await fetch(url, {
      method: 'POST',
      headers: headersFrom(provider),
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok || !res.body) {
      const t = await res.text().catch(() => '');
      throw new ProviderError('流式请求失败 HTTP ' + res.status + '：' + t.slice(0, 200));
    }

    // 有些「兼容」接口根本不支持流式，会直接返回完整 JSON，这里兼容一下
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (ctype.includes('application/json') && !ctype.includes('event-stream')) {
      const raw = await res.text();
      const json = parseJsonSafe(raw);
      const content = pickText(json?.choices?.[0]?.message?.content ?? json?.choices?.[0]?.text);
      const parsed = TN.prompt.parse(content || raw, 1, 'single').texts[0] || '';
      onDelta(parsed, true);
      return parsed;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let full = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        const s = line.trim();
        if (!s.startsWith('data:')) continue;
        const payload = s.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        const json = parseJsonSafe(payload);
        const delta = json?.choices?.[0]?.delta?.content;
        if (delta) {
          full += delta;
          onDelta(full, false);
        }
      }
    }
    if (!full.trim()) {
      // 流式没拿到内容（模型不支持 SSE 等）-> 回落到普通请求
      const r = await P.translate({ provider, texts: [text], from, to, settings, signal, protocol: 'single' });
      const out = r.texts[0] || '';
      if (!out) throw new ProviderError('模型返回内容为空');
      onDelta(out, true);
      return out;
    }
    onDelta(full, true);
    return full;
  };
})();
