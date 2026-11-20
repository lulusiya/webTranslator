/**
 * 内容脚本主控：页面翻译流程、还原、增量扫描、划词翻译、消息处理。
 */
(function () {
  const TN = globalThis.TN;
  if (!TN || !TN.walker || !TN.render || !TN.ui) return;
  const W = TN.walker;
  const R = TN.render;
  const UI = TN.ui;
  const U = TN.util;

  if (document.documentElement.hasAttribute('data-tn-loaded')) return;
  document.documentElement.setAttribute('data-tn-loaded', '1');

  /* --------------------------------------------------------------- 状态 */

  let settings = null;
  const state = {
    active: false,
    busy: false,
    total: 0,
    done: 0,
    observer: null,
    scanTimer: 0,
    queueRunning: false,
    pending: [],
    hoverEl: null,
    hoverTimer: 0,
    streamPort: null,
    lastProviderNotice: '',
    generation: 0,
  };

  function sendMessage(msg) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          const err = chrome.runtime.lastError;
          if (err) reject(new Error(err.message || '扩展通信失败'));
          else resolve(res);
        });
      } catch (e) {
        reject(e);
      }
    });
  }

  /* ------------------------------------------------------------ 初始化 */

  function hostOf() {
    return location.hostname || '';
  }

  function pageMatchesTarget() {
    const lang = (document.documentElement.lang || '').toLowerCase();
    const target = String(settings.languages.target || '').toLowerCase();
    if (!lang || !target) return false;
    if (lang === target) return true;
    const l1 = lang.split('-')[0];
    const l2 = target.split('-')[0];
    // 同语种但不同地区（zh-cn vs zh-tw）仍需翻译
    if (l1 === l2) return lang.split('-')[1] === target.split('-')[1];
    return false;
  }

  async function boot() {
    try {
      const res = await sendMessage({ type: 'tn:get-state' });
      if (!res || !res.ok) return;
      settings = res.settings;
    } catch (e) {
      return;
    }
    R.setMode(settings.display.mode);
    R.applyStyle(settings.display);
    R.onRetry = (el) => {
      const text = W.extractText(el);
      if (!U.worthTranslating(text)) return;
      enqueue([{ el, text }]);
    };

    UI.init({
      onToggle: () => togglePage(),
      ballPosition: settings.ui.toolbarPosition,
      onPanelClosed: () => {
        abortStream();
        UI.setBallVisible(!!(settings && settings.ui.floatingBall));
      },
    });
    UI.setBallVisible(!!settings.ui.floatingBall);
    UI.setActive(false);

    // 站点自动翻译
    const rule = TN.settings.siteRule(settings, hostOf());
    const auto = settings.rules.autoTranslate === 'always';
    if ((rule === true || (rule === null && auto)) && !pageMatchesTarget()) {
      setTimeout(() => translatePage(), 350);
    }

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.settings) return;
      const prevTarget = settings.languages.target;
      settings = TN.settings.withDefaults(changes.settings.newValue);
      R.applyStyle(settings.display);
      R.setMode(settings.display.mode);
      UI.setBallVisible(!!settings.ui.floatingBall);
      if (settings.languages.target !== prevTarget && state.active) {
        restorePage({ silent: true });
        translatePage();
      }
    });
  }

  /* ------------------------------------------------------------ 翻译流程 */

  function collectCandidates(rootEl) {
    const raw = W.collect(rootEl || document.body, {
      skipCode: settings.ui.skipCode,
      skipSelectors: settings.ui.skipSelectors,
      navMode: settings.ui.navMode,
      scope: settings.ui.scope,
    });
    const out = [];
    for (const item of raw) {
      if (R.has(item.el)) continue;
      const rec = R.get(item.el);
      if (rec && rec.text) continue;
      if (settings.engine.skipSameLang && U.looksLikeTarget(item.text, settings.languages.target)) {
        continue;
      }
      out.push(item);
    }
    return out;
  }

  function pushQueue(items) {
    if (!items.length) return;
    for (const it of items) state.pending.push(it);
    state.total += items.length;
    runQueue();
  }

  /* ------------------------------------- 懒翻译：只翻滚动到视口附近的段落 */

  let lazyObserver = null;
  const lazyItems = new Map();

  function observeLazy(items) {
    if (typeof IntersectionObserver !== 'function') {
      pushQueue(items);
      return;
    }
    if (!lazyObserver) {
      lazyObserver = new IntersectionObserver(
        (entries) => {
          const batch = [];
          for (const e of entries) {
            if (!e.isIntersecting) continue;
            const it = lazyItems.get(e.target);
            if (!it) continue;
            lazyItems.delete(e.target);
            lazyObserver.unobserve(e.target);
            batch.push(it);
          }
          if (batch.length && state.active) pushQueue(batch);
        },
        { rootMargin: '600px 0px 600px 0px' }
      );
    }
    for (const it of items) {
      if (lazyItems.has(it.el)) continue;
      lazyItems.set(it.el, it);
      lazyObserver.observe(it.el);
    }
  }

  function stopLazy() {
    if (lazyObserver) lazyObserver.disconnect();
    lazyItems.clear();
  }

  /** 新段落往哪里去：懒模式注册观察器，普通模式直接排队 */
  function dispatch(items) {
    if (!items || !items.length) return;
    if (settings.engine.lazy) observeLazy(items);
    else pushQueue(items);
  }

  function chunk(arr, size) {
    const out = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
  }

  async function runQueue() {
    if (state.queueRunning) return;
    state.queueRunning = true;
    state.busy = true;
    UI.setBusy(true);

    const batchSize = U.clamp(Number(settings.engine.batchSize) || 6, 1, 40);
    const chunkSize = U.clamp(batchSize * 3, 4, 48);
    const parallel = U.clamp(Number(settings.engine.concurrency) || 2, 1, 4);

    try {
      while (state.pending.length) {
        const chunks = chunk(state.pending.splice(0, chunkSize * parallel), chunkSize);
        await Promise.all(chunks.map((c) => translateChunk(c)));
      }
    } finally {
      state.queueRunning = false;
      state.busy = false;
      UI.setBusy(false);
      UI.setProgress(0, 0);
      if (state.done >= state.total) {
        state.total = 0;
        state.done = 0;
      }
    }
  }

  async function translateChunk(items) {
    const gen = state.generation;
    // 只给马上要翻译的这一批显示占位，避免整页一次性变「···」
    if (settings.display.loadingHint) {
      for (const it of items) {
        if (!R.has(it.el)) R.loading(it.el, settings.languages.target);
      }
    }
    const texts = items.map((i) => i.text);
    let res;
    try {
      res = await sendMessage({
        type: 'tn:translate',
        texts,
        from: settings.languages.source,
        to: settings.languages.target,
      });
    } catch (e) {
      if (gen !== state.generation) return;
      for (const it of items) R.error(it.el, e.message || '扩展通信失败');
      state.done += items.length;
      return;
    }
    // 等待期间用户点了「还原」或换了语言 -> 丢弃这批结果
    if (gen !== state.generation) return;
    if (!res || !res.ok) {
      const msg = (res && res.error) || '翻译请求失败';
      for (const it of items) R.error(it.el, msg);
      state.done += items.length;
      return;
    }
    if (res.fallbackNotice && res.fallbackNotice !== state.lastProviderNotice) {
      state.lastProviderNotice = res.fallbackNotice;
      UI.toast(res.fallbackNotice, 5000);
    }
    const results = res.results || [];
    const replaceNav = settings.ui.navMode === 'replace';
    for (let i = 0; i < items.length; i++) {
      const out = (results[i] || '').trim();
      if (out) {
        R.set(items[i].el, out, {
          srcText: items[i].text,
          lang: settings.languages.target,
          replace: !!(replaceNav && items[i].nav),
        });
      } else {
        R.error(items[i].el, '未返回译文');
      }
    }
    state.done += items.length;
    UI.setProgress(state.done, state.total);
    if (res.errors && res.errors.length && !results.some(Boolean)) {
      UI.toast('翻译失败：' + res.errors[0], 4000);
    }
  }

  /** 翻译整页 */
  async function translatePage() {
    if (state.active) return;
    state.active = true;
    state.generation++;
    R.setMode(settings.display.mode);
    R.applyStyle(settings.display);
    UI.setActive(true);
    const items = collectCandidates(document.body);
    if (!items.length) {
      state.active = false;
      UI.setActive(false);
      UI.toast('没有找到可翻译的内容');
      return;
    }
    // 视口附近的先翻（用户正在看的内容优先出结果）
    startObserver();
    if (settings.engine.lazy) {
      observeLazy(items);
      return;
    }
    const vh = window.innerHeight * 1.5;
    const near = [];
    const far = [];
    for (const it of items) {
      const r = it.el.getBoundingClientRect();
      if (r.top < vh && r.bottom > -vh) near.push(it);
      else far.push(it);
    }
    pushQueue(near.concat(far));
  }

  /** 还原整页 */
  function restorePage(opts = {}) {
    if (!state.active) return;
    state.active = false;
    state.generation++;
    stopObserver();
    state.pending = [];
    state.total = 0;
    state.done = 0;
    state.lastProviderNotice = '';
    stopLazy();
    W.resetContentRoot();
    R.clear();
    UI.setActive(false);
    if (!opts.silent) UI.toast('已还原原文');
  }

  function togglePage() {
    if (state.active) restorePage();
    else translatePage();
  }

  function enqueue(items) {
    pushQueue(items);
  }

  /* -------------------------------------------------- 动态内容增量翻译 */

  function startObserver() {
    if (state.observer) return;
    state.observer = new MutationObserver((mutations) => {
      if (!state.active) return;
      let relevant = false;
      for (const m of mutations) {
        if (m.type !== 'childList') continue;
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1) continue;
          if (R.isOurNode(n)) continue;
          if (n.hasAttribute && n.hasAttribute('data-tn-ui')) continue;
          if (!n.textContent || !n.textContent.trim()) continue;
          if (n.closest && n.closest('[data-tn-block]')) continue;
          relevant = true;
          break;
        }
        if (relevant) break;
      }
      if (!relevant) return;
      clearTimeout(state.scanTimer);
      state.scanTimer = setTimeout(() => {
        if (!state.active) return;
        const items = collectCandidates(document.body);
        if (items.length) dispatch(items);
      }, 700);
    });
    state.observer.observe(document.body, { childList: true, subtree: true });
  }

  function stopObserver() {
    if (state.observer) {
      state.observer.disconnect();
      state.observer = null;
    }
    clearTimeout(state.scanTimer);
  }

  /* ------------------------------------------------------------ 划词翻译 */

  function currentSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return null;
    const text = sel.toString().trim();
    if (!text) return null;
    try {
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      return { text, rect };
    } catch (e) {
      return { text, rect: null };
    }
  }

  function abortStream() {
    if (state.streamPort) {
      try {
        state.streamPort.postMessage({ type: 'abort' });
        state.streamPort.disconnect();
      } catch (e) {}
      state.streamPort = null;
    }
  }

  /** 找到适合插入译文的锚点元素（选区所在的段落块） */
  function pickAnchor(range) {
    let node = null;
    if (range) node = range.endContainer;
    if (!node) {
      const sel = window.getSelection();
      node = sel && sel.anchorNode;
    }
    let el = node && node.nodeType === 1 ? node : node && node.parentElement;
    if (!el) return null;
    const para = W.closestParagraph(el);
    if (para) return para;
    let cur = el;
    for (let i = 0; i < 8 && cur && cur !== document.body; i++) {
      const d = W.displayOf(cur);
      if (d && d.indexOf('inline') !== 0 && d !== 'contents') return cur;
      cur = cur.parentElement;
    }
    return el === document.body ? null : el;
  }

  /** 划词翻译：直接把译文插进页面（默认行为，不弹面板） */
  async function inlineSelectionFlow(text) {
    const sel = window.getSelection();
    let range = null;
    try {
      if (sel && sel.rangeCount) range = sel.getRangeAt(0);
    } catch (e) {}
    const anchor = pickAnchor(range);
    if (!anchor) {
      UI.toast('找不到插入位置，试试选中整段文字');
      return;
    }
    const rec = R.addBlock(anchor, '', {
      lang: settings.languages.target,
      title: '划词翻译 · 点击移除',
      onClick: (r) => R.removeBlock(r),
    });
    UI.setBusy(true);
    try {
      const res = await sendMessage({
        type: 'tn:translate',
        texts: [text],
        from: settings.languages.source,
        to: settings.languages.target,
      });
      UI.setBusy(false);
      if (res && res.ok && res.results && res.results[0]) {
        R.updateBlock(rec, res.results[0], { title: '划词翻译 · 点击移除' });
      } else {
        const msg = (res && (res.error || (res.errors && res.errors[0]))) || '未知错误';
        R.updateBlock(rec, '翻译失败：' + msg, { error: true, title: '点击移除' });
      }
    } catch (e) {
      UI.setBusy(false);
      R.updateBlock(rec, '翻译失败：' + (e.message || e), { error: true, title: '点击移除' });
    }
  }

  /** 划词/右键/快捷键统一入口 */
  function handleSelection(text, rect) {
    if (!text) {
      UI.toast('请先选中要翻译的文字');
      return;
    }
    if (settings.ui.selectionMode === 'panel') translateSelectionFlow(text, rect);
    else inlineSelectionFlow(text);
  }

  function translateSelectionFlow(text, rect) {
    const panel = UI.openPanel({ text, anchorRect: rect });
    UI.setBallVisible(false);
    abortStream();

    let settled = false;
    let port = null;
    let fallbackTimer = 0;

    const finishWithNonStream = async () => {
      if (settled) return;
      settled = true;
      try {
        const res = await sendMessage({
          type: 'tn:translate',
          texts: [text],
          from: settings.languages.source,
          to: settings.languages.target,
        });
        if (res && res.ok && res.results && res.results[0]) {
          UI.panel() && UI.panel().setText(res.results[0]);
        } else {
          UI.panel() && UI.panel().setError('翻译失败：' + ((res && res.error) || (res && res.errors && res.errors[0]) || '未知错误'));
        }
      } catch (e) {
        UI.panel() && UI.panel().setError('翻译失败：' + (e.message || e));
      }
    };

    try {
      port = chrome.runtime.connect({ name: 'tn-stream' });
      state.streamPort = port;
      port.onMessage.addListener((msg) => {
        if (!UI.isPanelOpen()) {
          abortStream();
          return;
        }
        if (msg.type === 'delta') {
          const p = UI.panel();
          if (p) p.setText(msg.text, { streaming: !msg.done });
        } else if (msg.type === 'error') {
          settled = true;
          const p = UI.panel();
          if (p) p.setError('翻译失败：' + msg.error);
        } else if (msg.type === 'done') {
          const p = UI.panel();
          const outEl = p && p.element.querySelector('.out');
          const txt = outEl ? outEl.textContent || '' : '';
          if (!txt.trim()) {
            // 流式结束但没内容 -> 回落到普通请求
            finishWithNonStream();
          } else {
            settled = true;
            if (p) p.setText(txt, { streaming: false });
          }
        }
      });
      port.onDisconnect.addListener(() => {
        if (!settled) finishWithNonStream();
      });
      port.postMessage({
        type: 'start',
        text,
        from: settings.languages.source,
        to: settings.languages.target,
      });
      // 8 秒还没任何输出就当流式不可用
      fallbackTimer = setTimeout(() => {
        const p = UI.panel();
        if (!settled && p && !p.element.querySelector('.out').textContent) finishWithNonStream();
      }, 8000);
    } catch (e) {
      finishWithNonStream();
    }
  }

  document.addEventListener(
    'mouseup',
    (e) => {
      if (!settings || !settings.ui.selectionPopup) return;
      if (e.target && e.target.closest && e.target.closest('[data-tn-ui]')) return;
      setTimeout(() => {
        const sel = currentSelection();
        if (!sel || sel.text.length < 2 || sel.text.length > 5000) {
          UI.hideBubble();
          return;
        }
        const rect = sel.rect || { top: e.clientY, bottom: e.clientY, left: e.clientX, right: e.clientX };
        UI.showBubble(rect, () => handleSelection(sel.text, sel.rect));
      }, 10);
    },
    true
  );

  document.addEventListener(
    'mousedown',
    (e) => {
      if (e.target && e.target.closest && e.target.closest('[data-tn-ui]')) return;
      UI.hideBubble();
    },
    true
  );

  /* ------------------------------------------------------- 悬浮单段翻译 */

  document.addEventListener(
    'mouseover',
    (e) => {
      if (!settings || !settings.ui.hoverTranslate) return;
      if (state.hoverEl === e.target) return;
      state.hoverEl = e.target;
      clearTimeout(state.hoverTimer);
      state.hoverTimer = setTimeout(() => {
        const target = e.target;
        if (!target || !target.isConnected) return;
        const el = W.closestParagraph(target);
        if (!el || R.has(el)) return;
        const text = W.extractText(el);
        if (!U.worthTranslating(text)) return;
        if (settings.engine.skipSameLang && U.looksLikeTarget(text, settings.languages.target)) return;
        enqueue([{ el, text }]);
      }, 380);
    },
    true
  );

  /* ---------------------------------------------------------- 消息处理 */

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type) return;
    switch (msg.type) {
      case 'tn:page-toggle':
        togglePage();
        sendResponse({ ok: true, active: state.active });
        break;
      case 'tn:page-translate':
        if (msg.mode === 'off') {
          restorePage();
        } else {
          translatePage();
        }
        sendResponse({ ok: true, active: state.active });
        break;
      case 'tn:page-state':
        sendResponse({ ok: true, active: state.active, count: R.count(), host: hostOf() });
        break;
      case 'tn:show-selection': {
        const sel = currentSelection();
        const text = (msg.text || (sel && sel.text) || '').trim();
        if (text) {
          handleSelection(text, (sel && sel.rect) || null);
          sendResponse({ ok: true });
        } else {
          UI.toast('请先选中要翻译的文字');
          sendResponse({ ok: false, error: 'no selection' });
        }
        break;
      }
      default:
        break;
    }
  });

  boot();
})();
