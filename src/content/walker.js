/**
 * DOM 段落抽取：把页面拆成一个个「可翻译的最小段落块」。
 * 思路：从上往下遍历，遇到「只包含行内内容」的元素就当成一个段落；否则继续往下钻。
 */
(function () {
  const TN = (globalThis.TN = globalThis.TN || {});
  const U = TN.util || (TN.util = {});
  if (TN.walker) return;

  // 行内元素：出现这些标签不算「有块级子元素」
  const INLINE_TAGS = new Set([
    'A', 'ABBR', 'ACRONYM', 'B', 'BDI', 'BDO', 'BIG', 'CITE', 'DATA', 'DEL', 'DFN', 'EM',
    'FONT', 'I', 'INS', 'LABEL', 'MARK', 'NOBR', 'Q', 'RP', 'RT', 'RUBY', 'S', 'SMALL',
    'SPAN', 'STRIKE', 'STRONG', 'SUB', 'SUP', 'TIME', 'TT', 'U', 'VAR', 'WBR', 'BR', 'IMG',
  ]);

  // 这些标签里的内容一律不动
  const ALWAYS_SKIP = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'VIDEO',
    'AUDIO', 'CANVAS', 'SVG', 'MAP', 'AREA', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION',
    'BUTTON', 'METER', 'PROGRESS', 'MATH', 'HEAD', 'TITLE', 'META', 'LINK', 'BASE',
  ]);

  const CODE_SKIP = new Set(['CODE', 'PRE', 'SAMP', 'KBD', 'VAR']);

  // 这些元素里插入译文时应该插到元素内部（否则会破坏列表/表格结构）
  const CONTAINER_TAGS = new Set(['LI', 'DT', 'DD', 'TD', 'TH', 'CAPTION', 'FIGCAPTION', 'SUMMARY', 'BLOCKQUOTE']);

  const W = (TN.walker = {});
  W.INLINE_TAGS = INLINE_TAGS;
  W.CONTAINER_TAGS = CONTAINER_TAGS;

  function isOurNode(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.hasAttribute && el.hasAttribute('data-tn-block')) return true;
    if (el.hasAttribute && el.hasAttribute('data-tn-orig')) return true;
    return false;
  }

  function parseSelectors(str) {
    return String(str || '')
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((s) => {
        try {
          document.createDocumentFragment().querySelector(s);
          return true;
        } catch (e) {
          return false;
        }
      });
  }

  /* ------------------------------------------------------- 正文范围识别 */

  const CONTENT_SELECTORS = [
    'article',
    'main',
    '[role="main"]',
    '[itemprop="articleBody"]',
    '.markdown-body',
    '.prose',
    '.post-content',
    '.article-content',
    '.entry-content',
  ];

  // 广告 / Cookie / 订阅框之类的内容容器
  const AD_RE = /(^|[\s_-])(ad|ads|advert|advertisement|sponsor|sponsored|cookie|consent|gdpr|newsletter|subscribe|subscription)([\s_-]|$)/i;

  let cachedContentRoot = null;

  /** 粗略估算元素的正文量（不触发布局，只用文本长度） */
  function textLen(el) {
    if (!el) return 0;
    let n = 0;
    const nodes = el.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,td,blockquote,pre,dd,figcaption');
    for (const p of nodes) n += (p.textContent || '').length;
    if (!n) n = (el.textContent || '').length;
    return n;
  }

  /** 找出正文容器；找不到（或正文占比太小）返回 null */
  W.findContentRoot = function (force) {
    if (!force && cachedContentRoot && cachedContentRoot.isConnected) return cachedContentRoot;
    let best = null;
    let bestLen = 0;
    // 按「越具体越优先」的顺序找：有名副其实的 article 就用它，不再看 main
    for (const sel of CONTENT_SELECTORS) {
      let nodes;
      try {
        nodes = document.querySelectorAll(sel);
      } catch (e) {
        continue;
      }
      let selBest = null;
      let selLen = 0;
      for (const el of nodes) {
        if (isOurNode(el)) continue;
        const len = textLen(el);
        if (len > selLen) {
          selBest = el;
          selLen = len;
        }
      }
      if (selBest && selLen >= 400) {
        best = selBest;
        bestLen = selLen;
        break;
      }
    }
    const bodyLen = textLen(document.body) || 1;
    cachedContentRoot = best && bestLen >= 400 && bestLen >= bodyLen * 0.2 ? best : null;
    return cachedContentRoot;
  };

  W.resetContentRoot = function () {
    cachedContentRoot = null;
  };

  /** 是否处于正文容器内部（正文里的 header/footer 是标题要用） */
  function insideContent(el) {
    if (cachedContentRoot && cachedContentRoot.contains && cachedContentRoot.contains(el)) return true;
    try {
      return !!el.closest('article, main, [role="main"], [itemprop="articleBody"]');
    } catch (e) {
      return false;
    }
  }

  function isAdChrome(el) {
    const cls = typeof el.className === 'string' ? el.className : '';
    const id = el.id || '';
    const label = (id + ' ' + cls).trim();
    if (!label) return false;
    return AD_RE.test(label);
  }

  /**
   * 抽取候选段落。
   * @param {Element} root
   * @param {{skipCode?: boolean, skipSelectors?: string}} opts
   * @returns {{el: Element, text: string}[]}
   */
  W.collect = function (root, opts = {}) {
    const out = [];
    const skipCode = opts.skipCode !== false;
    const navMode = opts.navMode || 'skip';
    const scope = opts.scope || 'auto';
    const selectors = parseSelectors(opts.skipSelectors);

    const shouldSkip = (el) => {
      const tag = el.tagName;
      if (ALWAYS_SKIP.has(tag)) return true;
      if (skipCode && CODE_SKIP.has(tag)) return true;
      if (isOurNode(el)) return true;
      if (el.hasAttribute('translate') && el.getAttribute('translate').toLowerCase() === 'no') return true;
      if (el.hasAttribute('data-tn-skip')) return true;
      if (el.classList && (el.classList.contains('notranslate') || el.classList.contains('tn-block'))) return true;
      if (el.getAttribute('aria-hidden') === 'true') return true;
      if (el.hasAttribute('hidden')) return true;
      if (el.isContentEditable) return true;
      // 页面级的页头/页脚/侧栏（正文容器内部的 header/footer 是标题，要保留）
      if ((tag === 'HEADER' || tag === 'FOOTER' || tag === 'ASIDE') && !insideContent(el)) return true;
      // 广告 / Cookie / 订阅框之类
      if (isAdChrome(el)) return true;
      if (selectors.length) {
        for (const sel of selectors) {
          try {
            if (el.matches(sel)) return true;
          } catch (e) {}
        }
      }
      return false;
    };

    /** 是否只包含行内内容（没有块级子元素） */
    const isLeafBlock = (el) => {
      for (const child of el.children) {
        if (ALWAYS_SKIP.has(child.tagName)) continue;
        if (skipCode && CODE_SKIP.has(child.tagName)) continue;
        if (!INLINE_TAGS.has(child.tagName)) return false;
      }
      return true;
    };

    /** 是否是「一堆链接拼起来的导航/面包屑」（这种情况要拆成单个链接） */
    const isLinkList = (el) => {
      let links = 0;
      for (const child of el.children) {
        if (ALWAYS_SKIP.has(child.tagName)) continue;
        if (child.tagName === 'A') links++;
        else if (INLINE_TAGS.has(child.tagName) && !child.firstElementChild) continue;
        else if (INLINE_TAGS.has(child.tagName) && child.querySelector('a')) links++;
        else return false;
      }
      if (links < 2) return false;
      let leftover = '';
      for (const n of el.childNodes) {
        if (n.nodeType === 3) leftover += n.nodeValue;
        else if (n.nodeType === 1 && n.tagName !== 'A' && !n.querySelector('a')) leftover += n.textContent;
      }
      return leftover.replace(/[\p{L}\p{N}]/gu, '').length <= 2 && leftover.replace(/[\p{L}\p{N}]/gu, '').length === leftover.trim().length;
    };

    /**
     * 是否只是「一个链接」：例如目录/导航里的 <li><a>…</a></li>。
     * 这种情况不要拿 li 当段落（会多出一行），而是下钻到 a，让译文跟在链接后面或直接替换。
     */
    const isLinkOnly = (el) => {
      let link = null;
      for (const child of el.children) {
        if (ALWAYS_SKIP.has(child.tagName)) continue;
        if (child.tagName !== 'A') return false;
        if (link) return false;
        link = child;
      }
      if (!link) return false;
      let leftover = '';
      for (const n of el.childNodes) {
        if (n === link) continue;
        if (n.nodeType === 3) leftover += n.nodeValue;
        else if (n.nodeType === 1 && !ALWAYS_SKIP.has(n.tagName)) return false;
      }
      return leftover.replace(/[\p{L}\p{N}]/gu, '').length === 0;
    };

    const visit = (el, inNav) => {
      if (el.nodeType !== 1) return;
      if (shouldSkip(el)) return;
      const nav = inNav || W.isNavLike(el);
      // 目录/导航栏：默认整个跳过
      if (nav && navMode === 'skip') return;

      if (isLeafBlock(el) && !isLinkList(el) && !isLinkOnly(el)) {
        const text = W.extractText(el);
        if (U.worthTranslating(text)) {
          if (el.getClientRects().length === 0) {
            // 不可见（display:none / 折叠菜单等），跳过
            return;
          }
          out.push({ el, text, nav });
        }
        return;
      }
      for (const child of el.children) visit(child, nav);
    };

    const start = root && root.nodeType === 1 ? root : document.body;
    if (!start) return out;
    W.resetDisplayCache();
    let visitRoot = start;
    // 整页翻译时自动收窄到正文容器（article / main），把导航、页脚、侧栏排除在外
    if (scope === 'auto' && (start === document.body || start === document.documentElement)) {
      const contentRoot = W.findContentRoot();
      if (contentRoot) visitRoot = contentRoot;
    }
    if (visitRoot === document.body || visitRoot === document.documentElement) {
      for (const child of visitRoot.children) visit(child, false);
    } else {
      visit(visitRoot, false);
    }
    return out;
  };

  /**
   * 取出元素里「人看到的文本」。
   * 跳过代码/隐藏节点，<br> 保留为换行；相邻行内节点之间缺少空白时补一个空格
   * （例如目录里的 <span>01</span><span>Introduction</span> 否则会拼成 01Introduction）。
   */
  W.extractText = function (el, opts = {}) {
    const skipCode = opts.skipCode !== false;
    let out = '';

    const charClass = (ch) => {
      if (!ch) return '';
      if (ch >= '0' && ch <= '9') return 'num';
      if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(ch)) return 'cjk';
      if (/\p{L}/u.test(ch)) return 'latin';
      return '';
    };
    const needSpace = (a, b) => {
      const ca = charClass(a);
      const cb = charClass(b);
      if (!ca || !cb || ca === cb) return false;
      // 只在「数字 / 拉丁 / 中日韩」交界处补空格，避免把被标签切开的单词拆开（eval<b>uation</b>）
      return true;
    };
    const append = (s) => {
      if (!s) return;
      if (out && needSpace(out[out.length - 1], s[0])) out += ' ';
      out += s;
    };

    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          append(child.nodeValue);
        } else if (child.nodeType === 1) {
          const tag = child.tagName;
          if (ALWAYS_SKIP.has(tag)) {
            append(' ');
            continue;
          }
          if (skipCode && CODE_SKIP.has(tag)) {
            append(' ');
            continue;
          }
          if (isOurNode(child)) continue;
          if (child.hasAttribute('data-tn-skip')) continue;
          if (child.getAttribute('aria-hidden') === 'true') continue;
          if (tag === 'BR') {
            append('\n');
            continue;
          }
          walk(child);
        }
      }
    };
    walk(el);
    return normalize(out);
  };

  function normalize(s) {
    return String(s)
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t\f\v]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  W.normalize = normalize;

  /** 从任意节点向上找到最近的「段落元素」 */
  W.closestParagraph = function (node) {
    let el = node && node.nodeType === 1 ? node : node && node.parentElement;
    let hops = 0;
    while (el && el !== document.body && hops++ < 12) {
      if (isOurNode(el)) return null;
      let leaf = true;
      for (const child of el.children) {
        if (!INLINE_TAGS.has(child.tagName) && !ALWAYS_SKIP.has(child.tagName)) {
          leaf = false;
          break;
        }
      }
      if (leaf && U.worthTranslating(W.extractText(el))) return el;
      el = el.parentElement;
    }
    return null;
  };

  /**
   * 插入译文时放在元素内部还是后面。
   *
   * 关键在于父级布局：如果父元素是 flex / grid 容器，把译文插成兄弟节点会被当成一个新的
   * flex/grid 子项，宽高由布局算法分配（比如 12 栅格的页面里只分到 1 格 ≈100px，中文就被
   * 挤成一列）。这种情况下必须插到「段落元素内部」，让它跟着段落本身的宽度走。
   */
  W.insertInside = function (el) {
    if (CONTAINER_TAGS.has(el.tagName)) return true;
    // 元素自己就是 flex/grid 容器：插进去会变成一个布局子项，只能放在后面
    const selfDisplay = W.displayOf(el);
    if (selfDisplay === 'flex' || selfDisplay === 'grid' || selfDisplay === 'inline-flex' || selfDisplay === 'inline-grid') {
      return false;
    }
    const parent = el.parentElement;
    if (parent) {
      const pd = W.displayOf(parent);
      if (pd === 'flex' || pd === 'grid' || pd === 'inline-flex' || pd === 'inline-grid') return true;
    }
    // 行内元素：译文作为兄弟节点跟在后面（插进去会继承链接下划线等样式）
    return false;
  };

  /** 带缓存的 display 查询（一次翻译里同一元素只查一次） */
  let displayCache = new Map();
  W.displayOf = function (el) {
    if (!el || el.nodeType !== 1) return '';
    const hit = displayCache.get(el);
    if (hit !== undefined) return hit;
    let d = '';
    try {
      d = (getComputedStyle(el).display || '').toLowerCase();
    } catch (e) {
      d = '';
    }
    displayCache.set(el, d);
    return d;
  };
  W.resetDisplayCache = function () {
    displayCache = new Map();
  };

  /** 是否属于「导航 / 目录栏」类容器 */
  W.isNavLike = function (el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.tagName === 'NAV') return true;
    const role = el.getAttribute('role');
    if (role && role.toLowerCase() === 'navigation') return true;
    if (el.tagName === 'ASIDE' && el.querySelector && el.querySelector('a[href^="#"]')) {
      // 侧边栏里如果全是锚点链接，基本就是目录
      const links = el.querySelectorAll('a');
      let anchors = 0;
      for (const a of links) if ((a.getAttribute('href') || '').startsWith('#')) anchors++;
      if (links.length && anchors === links.length) return true;
    }
    const cls = typeof el.className === 'string' ? el.className : '';
    const id = el.id || '';
    const label = (id + ' ' + cls).trim().toLowerCase();
    if (!label) return false;
    return /(^|[\s_-])(toc|table-of-contents|tableofcontents|breadcrumbs?)([\s_-]|$)/.test(label);
  };

  W.isInline = function (el) {
    return INLINE_TAGS.has(el.tagName);
  };
})();
