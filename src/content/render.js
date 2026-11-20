/**
 * 译文渲染：把译文节点插进页面、支持双语 / 仅译文两种模式、加载与错误状态。
 */
(function () {
  const TN = (globalThis.TN = globalThis.TN || {});
  const W = TN.walker;
  if (TN.render) return;

  const R = (TN.render = {});
  const records = new Map(); // el -> record
  let mode = 'bilingual';
  R.onRetry = null;

  function isOur(el) {
    return el && el.nodeType === 1 && (el.hasAttribute('data-tn-block') || el.hasAttribute('data-tn-orig'));
  }

  function ensureNode(rec) {
    if (rec.node) return rec.node;
    const inline = W.isInline(rec.el);
    const node = document.createElement(inline ? 'span' : 'div');
    node.className = 'tn-block' + (inline ? ' tn-inline' : '');
    node.setAttribute('data-tn-block', '1');
    node.setAttribute('translate', 'no');
    node.setAttribute('lang', rec.lang || '');
    rec.node = node;
    return node;
  }

  function hideOriginal(rec, replaced) {
    const el = rec.el;
    if (rec.origWrap && rec.origWrap.parentNode === el) {
      if (replaced) rec.origWrap.setAttribute('data-tn-replaced', '1');
      else rec.origWrap.removeAttribute('data-tn-replaced');
      return;
    }
    const wrap = document.createElement('span');
    wrap.setAttribute('data-tn-orig', '1');
    wrap.setAttribute('translate', 'no');
    wrap.className = 'tn-orig';
    if (replaced) wrap.setAttribute('data-tn-replaced', '1');
    const moving = [];
    for (const child of Array.from(el.childNodes)) {
      if (child === rec.node) continue;
      if (isOur(child)) continue;
      moving.push(child);
    }
    if (!moving.length && rec.origWrap) return;
    wrap.append.apply(wrap, moving);
    el.insertBefore(wrap, rec.node && rec.node.parentNode === el ? rec.node : null);
    rec.origWrap = wrap;
  }

  function showOriginal(rec) {
    const wrap = rec.origWrap;
    if (!wrap) return;
    if (wrap.parentNode === rec.el) {
      const frag = document.createDocumentFragment();
      while (wrap.firstChild) frag.appendChild(wrap.firstChild);
      wrap.replaceWith(frag);
    }
    rec.origWrap = null;
  }

  function place(rec) {
    const el = rec.el;
    const node = ensureNode(rec);
    // 「仅显示译文」全局模式，或这条记录自己的 replace 模式（侧边目录用）
    if (mode === 'translationOnly' || rec.replace) {
      hideOriginal(rec, !!rec.replace);
      if (node.parentNode !== el) el.appendChild(node);
      return;
    }
    showOriginal(rec);
    if (W.insertInside(el)) {
      if (node.parentNode !== el || el.lastChild !== node) el.appendChild(node);
    } else if (el.nextElementSibling !== node) {
      el.after(node);
      scheduleWidthCheck(rec);
    }
  }

  /* ------------------------------------------- 插入后的宽度兜底检查 */

  const pendingCheck = new Set();
  let checkFrame = 0;

  function scheduleWidthCheck(rec) {
    rec.wChecked = false;
    pendingCheck.add(rec);
    if (checkFrame) return;
    if (typeof requestAnimationFrame !== 'function') return;
    checkFrame = requestAnimationFrame(() => {
      checkFrame = 0;
      const recs = Array.from(pendingCheck);
      pendingCheck.clear();
      // 先读后写，只触发一次布局
      const measured = [];
      for (const r of recs) {
        if (r.wChecked || !r.node || !r.node.isConnected) continue;
        r.wChecked = true;
        if (W.isInline(r.el)) continue;
        const nw = r.node.getBoundingClientRect().width;
        const ew = r.el.getBoundingClientRect().width;
        if (nw > 0 && ew > 40 && nw < ew * 0.5) measured.push(r);
      }
      for (const r of measured) {
        const d = W.displayOf(r.el);
        // 段落后面的译文被布局挤成了窄列（flex/grid 自动分配），改插到段落内部
        if (d !== 'flex' && d !== 'grid' && d !== 'inline-flex' && d !== 'inline-grid') {
          r.el.appendChild(r.node);
        }
      }
    });
  }

  /** 让某个元素显示加载占位 */
  R.loading = function (el, lang) {
    let rec = records.get(el);
    if (!rec) {
      rec = { el, srcText: '', text: '', node: null, origWrap: null, lang: lang || '' };
      records.set(el, rec);
    }
    const node = ensureNode(rec);
    node.classList.add('tn-loading');
    node.classList.remove('tn-error');
    if (!node.textContent) node.textContent = '\u200b';
    place(rec);
    return rec;
  };

  /** 写入译文 */
  R.set = function (el, text, opts = {}) {
    let rec = records.get(el);
    if (!rec) {
      rec = { el, srcText: opts.srcText || '', text: '', node: null, origWrap: null, lang: opts.lang || '' };
      records.set(el, rec);
    }
    if (opts.srcText) rec.srcText = opts.srcText;
    if (opts.replace !== undefined) rec.replace = !!opts.replace;
    rec.text = text;
    const node = ensureNode(rec);
    node.classList.remove('tn-loading', 'tn-error');
    node.removeAttribute('title');
    node.textContent = text;
    place(rec);
    return rec;
  };

  /** 翻译失败 */
  R.error = function (el, message, opts = {}) {
    let rec = records.get(el);
    if (!rec) {
      rec = { el, srcText: opts.srcText || '', text: '', node: null, origWrap: null };
      records.set(el, rec);
    }
    rec.error = message;
    const node = ensureNode(rec);
    node.classList.remove('tn-loading');
    node.classList.add('tn-error');
    node.textContent = message ? '翻译失败：' + message : '翻译失败';
    node.title = '点击重试';
    node.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        if (typeof R.onRetry === 'function') R.onRetry(el);
      },
      { once: true }
    );
    place(rec);
    return rec;
  };

  R.get = function (el) {
    return records.get(el);
  };

  /* -------------------------------------- 划词翻译：独立插入的译文块 */

  let standaloneSeq = 0;

  /**
   * 在锚点元素后面（或内部）直接插一块译文，不影响已有的段落译文记录。
   * @returns {object} rec，用 R.updateBlock / R.removeBlock 操作
   */
  R.addBlock = function (anchorEl, text, opts = {}) {
    const inline = W.isInline(anchorEl);
    const node = document.createElement(inline ? 'span' : 'div');
    node.className = 'tn-block tn-sel' + (inline ? ' tn-inline' : '');
    node.setAttribute('data-tn-block', '1');
    node.setAttribute('translate', 'no');
    node.setAttribute('lang', opts.lang || '');
    node.textContent = text || '\u200b';
    if (!text) node.classList.add('tn-loading');
    if (opts.title) node.title = opts.title;
    const existing = records.get(anchorEl);
    const anchorNode = existing && existing.node && existing.node.parentNode ? existing.node : null;
    if (inline || W.insertInside(anchorEl)) anchorEl.appendChild(node);
    else if (anchorNode) anchorNode.after(node); // 已有译文时排在它后面，不把原译撵走
    else anchorEl.after(node);
    const rec = { standalone: true, el: anchorEl, node, text: text || '' };
    records.set('s' + ++standaloneSeq, rec);
    if (typeof opts.onClick === 'function') {
      node.addEventListener('click', (e) => {
        e.stopPropagation();
        opts.onClick(rec);
      });
    }
    return rec;
  };

  R.updateBlock = function (rec, text, opts = {}) {
    if (!rec || !rec.node) return;
    rec.text = text || '';
    rec.node.classList.remove('tn-loading');
    rec.node.classList.toggle('tn-error', !!opts.error);
    rec.node.textContent = text || '';
    if (opts.title) rec.node.title = opts.title;
  };

  R.removeBlock = function (rec) {
    if (!rec) return;
    if (rec.node && rec.node.parentNode) rec.node.remove();
    for (const [k, v] of Array.from(records.entries())) {
      if (v === rec) records.delete(k);
    }
  };

  R.has = function (el) {
    return records.has(el);
  };

  R.count = function () {
    return records.size;
  };

  R.remove = function (el) {
    const rec = records.get(el);
    if (!rec) return;
    showOriginal(rec);
    if (rec.node && rec.node.parentNode) rec.node.remove();
    records.delete(el);
  };

  R.clear = function () {
    for (const [key, rec] of Array.from(records.entries())) {
      if (typeof key === 'string') {
        // 划词翻译插入的独立块
        if (rec.node && rec.node.parentNode) rec.node.remove();
        records.delete(key);
        continue;
      }
      R.remove(key);
    }
    records.clear();
  };

  /** 是否已经有译文节点（用于 MutationObserver 过滤） */
  R.isOurNode = isOur;

  /** 切换显示模式：bilingual | translationOnly */
  R.setMode = function (next) {
    mode = next === 'translationOnly' ? 'translationOnly' : 'bilingual';
    document.documentElement.setAttribute('data-tn-mode', mode);
    for (const rec of records.values()) {
      if (rec.standalone) continue; // 划词插入的块不动
      rec.wChecked = true; // 切模式时重排，不再做宽度兜底
      place(rec);
    }
  };
  R.getMode = () => mode;

  /** 应用外观设置 */
  R.applyStyle = function (display) {
    const root = document.documentElement;
    const d = display || {};
    root.setAttribute('data-tn-mode', mode);
    root.setAttribute('data-tn-color', d.colorMode || 'subtle');
    root.style.setProperty('--tn-font-scale', String(d.fontScale ?? 1));
    root.style.setProperty('--tn-border-w', d.separator === false ? '0px' : '1px');
  };
})();
