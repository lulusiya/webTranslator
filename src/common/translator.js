/**
 * 翻译调度：去重 -> 查缓存 -> 分批 -> 限流并发 -> 失败重试 -> 降级拆批 -> 回写缓存。
 * 运行在 service worker 中。
 */
(function () {
  const TN = (globalThis.TN = globalThis.TN || {});
  const U = TN.util || (TN.util = {});
  if (TN.translator) return;

  const T = (TN.translator = {});

  /** 选出实际要用的服务商：优先用户选的；若它是需要 Key 的大模型但没填 Key，则回落到免费服务 */
  T.resolveProvider = function (settings) {
    const chosen = TN.providers.getConfig(settings, settings.activeProviderId);
    const needsKey = ['openai', 'claude', 'gemini', 'deepl'];
    if (chosen && needsKey.includes(chosen.type) && !(chosen.apiKey || '').trim()) {
      const fallback = (settings.providers || []).find(
        (p) => p.enabled !== false && ['bingFree', 'googleFree'].includes(p.type)
      );
      if (fallback) return { provider: fallback, fallbackFrom: chosen };
    }
    return { provider: chosen, fallbackFrom: null };
  };

  function providerSigOf(provider, settings) {
    return [
      provider.id,
      provider.type,
      provider.model || '',
      provider.baseUrl || '',
      provider.responsePath || '',
      U.hash((settings.prompt && settings.prompt.system) || ''),
      U.hash(JSON.stringify(settings.glossary || [])),
    ].join('~');
  }

  /** 把待翻译文本切成请求批次 */
  function planBatches(texts, { supportsBatch, batchSize, batchMaxChars }) {
    if (!supportsBatch) return texts.map((t) => [t]);
    const out = [];
    let cur = [];
    let chars = 0;
    for (const t of texts) {
      const len = t.length;
      const tooBig = chars + len > batchMaxChars && cur.length > 0;
      const tooMany = cur.length >= batchSize;
      if (tooBig || tooMany) {
        out.push(cur);
        cur = [];
        chars = 0;
      }
      cur.push(t);
      chars += len;
    }
    if (cur.length) out.push(cur);
    return out;
  }

  async function withRetry(fn, retries, signal) {
    let attempt = 0;
    for (;;) {
      try {
        return await fn();
      } catch (e) {
        const aborted = signal && signal.aborted;
        const retryable = e && e.retryable !== false && attempt < retries && !aborted;
        if (!retryable) throw e;
        attempt++;
        await U.sleep(400 * attempt + Math.random() * 300);
      }
    }
  }

  /**
   * @param {object} o
   * @param {string[]} o.texts
   * @param {string} o.from
   * @param {string} o.to
   * @param {object} [o.settings]
   * @param {string} [o.providerId]
   * @param {AbortSignal} [o.signal]
   * @returns {Promise<{results: string[], providerName: string, fallbackNotice: string|null, stats: object}>}
   */
  T.translate = async function ({ texts, from, to, settings, providerId, signal }) {
    const st = settings || (await TN.settings.get());
    const src = from || st.languages.source || 'auto';
    const dst = to || st.languages.target || 'zh-CN';
    const engine = st.engine || {};

    const settingsForProvider = providerId
      ? Object.assign({}, st, { activeProviderId: providerId })
      : st;
    const { provider, fallbackFrom } = T.resolveProvider(settingsForProvider);
    if (!provider) throw new Error('还没有配置任何翻译服务，请先到设置页添加');

    const protocol = engine.protocol || 'json';
    const supportsBatch = TN.providers.supportsBatch(provider, protocol);
    const retries = Number(engine.retries ?? 1);

    const stat = { requests: 0, chars: 0, cacheHits: 0, failed: 0 };
    const errors = [];

    // 去重
    const uniq = [];
    const seen = new Set();
    for (const raw of texts) {
      const t = String(raw ?? '');
      if (!seen.has(t)) {
        seen.add(t);
        uniq.push(t);
      }
    }

    const resultMap = new Map();
    const sig = providerSigOf(provider, st);
    const useCache = engine.cacheEnabled !== false;

    // 查缓存
    let keys = [];
    if (useCache) {
      keys = uniq.map((text) => TN.cache.keyOf({ providerSig: sig, from: src, to: dst, text }));
      try {
        const hit = await TN.cache.getMany(keys);
        for (let i = 0; i < uniq.length; i++) {
          const v = hit.get(keys[i]);
          if (typeof v === 'string' && v) {
            resultMap.set(uniq[i], v);
            stat.cacheHits++;
          }
        }
      } catch (e) {
        // 缓存不可用不影响主流程
      }
    }

    const pending = uniq.filter((t) => !resultMap.has(t));

    const runBatch = async (batch) => {
      stat.requests++;
      stat.chars += batch.reduce((n, t) => n + t.length, 0);
      const res = await TN.providers.translate({
        provider,
        texts: batch,
        from: src,
        to: dst,
        settings: st,
        signal,
        protocol,
      });
      const got = [];
      for (let i = 0; i < batch.length; i++) {
        const out = (res.texts[i] ?? '').trim();
        if (out) {
          resultMap.set(batch[i], out);
          got.push(batch[i]);
        }
      }
      return got;
    };

    const handleBatch = async (batch) => {
      try {
        const got = await withRetry(() => runBatch(batch), retries, signal);
        // 部分段落没解析出来 -> 单独再试一次（有些模型批量时容易漏）
        const missing = batch.filter((t) => !resultMap.has(t));
        if (missing.length && batch.length > 1 && !(signal && signal.aborted)) {
          for (const t of missing) {
            try {
              await withRetry(() => runBatch([t]), retries, signal);
            } catch (e) {
              stat.failed++;
              errors.push(e.message || String(e));
            }
          }
        }
        return got;
      } catch (e) {
        if (signal && signal.aborted) {
          errors.push('已取消');
          return [];
        }
        if (batch.length > 1) {
          // 整批失败 -> 拆成单段重试
          for (const t of batch) {
            try {
              await withRetry(() => runBatch([t]), retries, signal);
            } catch (e2) {
              stat.failed++;
              errors.push(e2.message || String(e2));
            }
          }
        } else {
          stat.failed++;
          errors.push(e.message || String(e));
        }
        return [];
      }
    };

    if (pending.length) {
      const batches = planBatches(pending, {
        supportsBatch,
        batchSize: U.clamp(Number(engine.batchSize) || 6, 1, 40),
        batchMaxChars: U.clamp(Number(engine.batchMaxChars) || 1200, 100, 20000),
      });
      const limiter = U.createLimiter(U.clamp(Number(engine.concurrency) || 2, 1, 8));
      await Promise.all(batches.map((b) => limiter(() => handleBatch(b))));
    }

    // 回写缓存
    if (useCache) {
      try {
        const entries = [];
        for (const [text, out] of resultMap) {
          if (out) {
            entries.push([
              TN.cache.keyOf({ providerSig: sig, from: src, to: dst, text }),
              out,
            ]);
          }
        }
        if (entries.length) await TN.cache.putMany(entries);
      } catch (e) {}
    }

    // 结果按输入顺序返回（内部去重，但调用方要能按下标对应段落）
    const results = texts.map((t) => resultMap.get(String(t ?? '')) || '');
    return {
      results,
      providerId: provider.id,
      providerName: provider.name || TN.providers.TYPES[provider.type]?.label || provider.type,
      fallbackNotice: fallbackFrom
        ? '当前选中的「' + fallbackFrom.name + '」还没填 API Key，已临时改用「' + (provider.name || provider.type) + '」'
        : null,
      stats: stat,
      errors: errors.slice(0, 3),
    };
  };

  /** 设置页的「测试」按钮 */
  T.test = async function (providerInput) {
    const st = await TN.settings.get();
    let provider = providerInput;
    if (typeof providerInput === 'string') provider = TN.providers.getConfig(st, providerInput);
    if (!provider) throw new Error('找不到该翻译服务配置');
    const started = Date.now();
    const texts = ['Hello, world! This is a translation test.'];
    const protocol = (st.engine && st.engine.protocol) || 'json';
    const res = await TN.providers.translate({
      provider,
      texts,
      from: 'en',
      to: st.languages.target || 'zh-CN',
      settings: Object.assign({}, st, { providers: [provider], activeProviderId: provider.id }),
      protocol: protocol === 'single' ? 'single' : 'json',
    });
    return {
      ok: true,
      output: res.texts[0] || '',
      ms: Date.now() - started,
      usage: res.usage || null,
    };
  };
})();
