/* 设置页逻辑 */
(function () {
  const TN = globalThis.TN;
  const U = TN.util;
  const esc = (s) => U.escapeHtml(s === undefined || s === null ? '' : s);
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  let settings = null;
  let pending = {};
  let saveTimer = 0;

  /* ------------------------------------------------------------ 保存队列 */

  function setSaveState(text) {
    const el = document.getElementById('save-state');
    if (el) el.textContent = text;
  }

  function queueSave(patch) {
    pending = TN.settings.merge(pending, patch);
    setSaveState('未保存…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 350);
  }

  async function flush() {
    if (!Object.keys(pending).length) return;
    const patch = pending;
    pending = {};
    try {
      settings = await TN.settings.save(patch);
      setSaveState('已保存');
    } catch (e) {
      setSaveState('保存失败：' + ((e && e.message) || e));
    }
  }

  function setPath(obj, path, val) {
    const parts = String(path).split('.');
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
      cur[parts[i]] = cur[parts[i]] && typeof cur[parts[i]] === 'object' ? cur[parts[i]] : {};
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = val;
  }

  function applySetting(path, val) {
    const patch = {};
    setPath(patch, path, val);
    settings = TN.settings.merge(settings, patch);
    queueSave(patch);
  }

  function send(msg) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(msg, (res) => {
        const err = chrome.runtime.lastError;
        if (err) reject(new Error(err.message));
        else resolve(res);
      });
    });
  }

  /* -------------------------------------------------------------- 控件工厂 */

  function wrapField(labelText, control, { hint, full } = {}) {
    return `<div class="field${full ? ' full' : ''}">
      <label>${labelText}</label>
      ${control}
      ${hint ? `<div class="hint">${hint}</div>` : ''}
    </div>`;
  }

  function input(path, value, { type = 'text', placeholder = '' } = {}) {
    return `<input type="${type}" data-setting="${path}" value="${esc(value)}" placeholder="${esc(placeholder)}" spellcheck="false" />`;
  }

  function select(path, value, options) {
    return `<select data-setting="${path}">${options
      .map(
        (o) =>
          `<option value="${esc(o.value)}"${String(o.value) === String(value) ? ' selected' : ''}>${esc(
            o.label
          )}</option>`
      )
      .join('')}</select>`;
  }

  function checkbox(path, checked, label) {
    return `<label class="check"><input type="checkbox" data-setting="${path}"${
      checked ? ' checked' : ''
    } /><span>${esc(label)}</span></label>`;
  }

  /* ---------------------------------------------------------------- 视图：服务 */

  function providerField(p, f) {
    const val = p[f.key] === undefined ? '' : p[f.key];
    const attrs = `data-pid="${p.id}" data-field="${f.key}"`;
    let control;
    if (f.type === 'select') {
      control = `<select ${attrs}>${f.options
        .map(
          (o) =>
            `<option value="${esc(o.value)}"${String(o.value) === String(val) ? ' selected' : ''}>${esc(
              o.label
            )}</option>`
        )
        .join('')}</select>`;
    } else if (f.type === 'checkbox') {
      control = `<label class="check"><input type="checkbox" ${attrs}${val ? ' checked' : ''} /><span>${
        f.label
      }</span></label>`;
      return `<div class="field full">${control}${f.hint ? `<div class="hint">${f.hint}</div>` : ''}</div>`;
    } else if (f.type === 'textarea') {
      control = `<textarea ${attrs} placeholder="${esc(f.placeholder || '')}">${esc(val)}</textarea>`;
    } else {
      const type = f.type === 'password' ? 'password' : f.type === 'number' ? 'number' : 'text';
      control = `<input type="${type}" ${attrs} value="${esc(val)}" placeholder="${esc(
        f.placeholder || ''
      )}" spellcheck="false"${f.step ? ` step="${f.step}"` : ''} />`;
    }
    const label =
      f.label +
      (f.required ? ' <span style="color:var(--err)">*</span>' : '') +
      (f.type === 'password' && val ? ' <button class="btn small" data-act="reveal">显示</button>' : '');
    return wrapField(label, control, { hint: f.hint, full: f.type === 'textarea' });
  }

  function providerCard(p, isActive) {
    const type = TN.providers.TYPES[p.type] || { label: p.type };
    const fields = TN.providers.fieldsFor(p.type).map((f) => providerField(p, f)).join('');
    const presets =
      p.type === 'openai'
        ? `<div class="add-row" style="margin-bottom:12px">
             <select data-preset-for="${p.id}">
               <option value="">快速填充常见服务商…</option>
               ${TN.providers.PRESETS.map(
                 (pre) => `<option value="${esc(pre.label)}">${esc(pre.label)}</option>`
               ).join('')}
             </select>
             <span class="hint">只会填写地址和模型名，Key 需要你自己填。</span>
           </div>`
        : '';
    return `<div class="card" data-pid="${p.id}">
      <div class="card-head">
        <div class="ttl">
          <span class="dot${isActive ? ' on' : ''}"></span>
          <input class="name-input" data-pid="${p.id}" data-field="name" value="${esc(p.name)}" />
          <span class="badge">${esc(type.label)}</span>
        </div>
        <div class="actions">
          ${
            isActive
              ? '<span class="badge" style="color:var(--ok);border-color:rgba(5,150,105,.4)">使用中</span>'
              : `<button class="btn small" data-act="use">设为使用</button>`
          }
          <button class="btn small" data-act="test">测试</button>
          <button class="btn small danger" data-act="delete">删除</button>
        </div>
      </div>
      ${presets}
      <div class="grid">${fields}</div>
      <div class="test-result" hidden></div>
    </div>`;
  }

  function viewProviders() {
    const types = TN.providers.list();
    const cards = settings.providers
      .map((p) => providerCard(p, p.id === settings.activeProviderId))
      .join('');
    return `
      <h1>翻译服务</h1>
      <p class="page-desc">填你自己的 API Key。配置只保存在本机浏览器里，不经过任何服务器。</p>
      <div class="note">
        <b>怎么选？</b> 想省钱/质量好 → 用大模型接口（OpenAI 兼容，DeepSeek 便宜、GLM-4-Flash 免费）；
        想要快 → 用 DeepL；国内能直连、不需要 Key 的免费接口越来越少了，自带的
        「Google 翻译」需要能访问 Google，「必应翻译」是抓的 Edge 内部接口，可能失效。
        <br />提示词与术语表在「提示词与术语」里调。
      </div>
      <div class="add-row" style="margin-bottom:16px">
        <select id="add-type">
          ${types.map((t) => `<option value="${t.id}">${esc(t.label)}</option>`).join('')}
        </select>
        <button class="btn primary" data-act="add-provider">+ 添加翻译服务</button>
      </div>
      ${cards || '<div class="note">还没有任何翻译服务，先添加一个。</div>'}
    `;
  }

  /* -------------------------------------------------------------- 视图：通用 */

  function viewGeneral() {
    const e = settings.engine;
    const l = settings.languages;
    const langOptions = TN.LANGS.map((x) => ({ value: x.code, label: x.name }));
    return `
      <h1>通用设置</h1>
      <p class="page-desc">语言、批量与缓存策略。默认值已经调过，一般不用动。</p>

      <div class="card">
        <h2>语言</h2>
        <div class="grid">
          ${wrapField('源语言', select('languages.source', l.source, langOptions), {
            hint: '推荐「自动检测」。',
          })}
          ${wrapField('目标语言', select('languages.target', l.target, langOptions.slice(1)))}
        </div>
      </div>

      <div class="card">
        <h2>批量与并发</h2>
        <div class="note">
          <b>省钱的三个关键参数。</b>每次请求都会带上系统提示词，所以把多个段落合并到一次请求里能显著减少开销；
          段落太长或模型容易漏译时，把 batchSize 调小、协议换成「逐段」。
        </div>
        <div class="grid">
          ${wrapField('输出格式协议', select('engine.protocol', e.protocol, [
            { value: 'json', label: 'JSON（推荐，最稳）' },
            { value: 'lines', label: '编号列表（兼容性最好）' },
            { value: 'single', label: '逐段翻译（最稳最贵）' },
          ]), { hint: '模型不支持 JSON 输出时可换成编号列表。' })}
          ${wrapField('每批段落数', input('engine.batchSize', e.batchSize, { type: 'number' }), {
            hint: '默认 6。小段落可调到 10~20 更省钱。',
          })}
          ${wrapField('每批最大字符数', input('engine.batchMaxChars', e.batchMaxChars, { type: 'number' }), {
            hint: '超过就自动拆批，避免被截断。',
          })}
          ${wrapField('并发请求数', input('engine.concurrency', e.concurrency, { type: 'number' }), {
            hint: '免费/低配 Key 建议 1~2，避免 429。',
          })}
          ${wrapField('失败重试次数', input('engine.retries', e.retries, { type: 'number' }))}
          <div class="field full">${checkbox('engine.lazy', e.lazy, '只翻译滚动到的区域（懒加载）')}</div>
          <div class="field full">
            <div class="hint">开启后只翻当前屏幕附近的内容，往下滚动才继续翻，能大幅减少不必要的 token 消耗；关闭则是打开就翻译整页。</div>
          </div>
          <div class="field full">${checkbox('engine.skipSameLang', e.skipSameLang, '跳过已经是目标语言的段落')}</div>
        </div>
      </div>

      <div class="card">
        <h2>缓存</h2>
        <div class="note">译文会缓存到本地：同一段文字 + 同一服务商 + 同一提示词，只翻译一次。</div>
        <div class="grid">
          <div class="field full">${checkbox('engine.cacheEnabled', e.cacheEnabled, '启用译文缓存')}</div>
          ${wrapField('缓存有效期（天）', input('engine.cacheTTLDays', e.cacheTTLDays, { type: 'number' }))}
          <div class="field">
            <label>缓存操作</label>
            <div class="add-row">
              <button class="btn small" data-act="cache-clear">清空缓存</button>
              <span class="hint" id="cache-count"></span>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  /* -------------------------------------------------------------- 视图：外观 */

  function viewDisplay() {
    const d = settings.display;
    const ui = settings.ui;
    return `
      <h1>显示与外观</h1>
      <p class="page-desc">译文怎么显示在页面上。</p>

      <div class="card">
        <h2>译文外观</h2>
        <div class="grid">
          ${wrapField('显示模式', select('display.mode', d.mode, [
            { value: 'bilingual', label: '双语对照（原文 + 译文）' },
            { value: 'translationOnly', label: '仅显示译文（隐藏原文）' },
          ]))}
          ${wrapField('译文颜色', select('display.colorMode', d.colorMode, [
            { value: 'subtle', label: '灰色（低调）' },
            { value: 'inherit', label: '跟随原文颜色' },
            { value: 'blue', label: '蓝色' },
            { value: 'green', label: '绿色' },
            { value: 'highlight', label: '高亮底色' },
          ]))}
          <div class="field full">
            <label>译文大小</label>
            <div class="slider-row">
              <input type="range" id="font-scale" data-setting="display.fontScale" min="0.7" max="1.5" step="0.05" value="${d.fontScale}" />
              <span class="slider-val" id="font-scale-val">${Number(d.fontScale).toFixed(2)}×</span>
            </div>
          </div>
          <div class="field full">${checkbox('display.separator', d.separator, '译文上方显示细分隔线')}</div>
          <div class="field full">${checkbox('display.loadingHint', d.loadingHint, '翻译过程中显示占位提示')}</div>
        </div>
      </div>

      <div class="card">
        <h2>页面控件</h2>
        <div class="grid">
          <div class="field full">${checkbox('ui.floatingBall', ui.floatingBall, '显示右下角悬浮球')}</div>
          ${wrapField('悬浮球位置', select('ui.toolbarPosition', ui.toolbarPosition, [
            { value: 'right-bottom', label: '右下角' },
            { value: 'left-bottom', label: '左下角' },
            { value: 'right-top', label: '右上角' },
            { value: 'left-top', label: '左上角' },
          ]))}
          <div class="field full">${checkbox('ui.selectionPopup', ui.selectionPopup, '选中文字时显示翻译小气泡')}</div>
          ${wrapField(
            '划词翻译方式',
            select('ui.selectionMode', ui.selectionMode, [
              { value: 'inline', label: '直接插入页面（推荐）' },
              { value: 'panel', label: '悬浮面板（流式输出）' },
            ]),
            { hint: '内嵌模式会在选中内容所属段落后面追加一段译文，点一下译文即可移除。' }
          )}
          <div class="field full">${checkbox('ui.hoverTranslate', ui.hoverTranslate, '鼠标悬停时翻译该段落（不翻译整页）')}</div>
        </div>
      </div>

      <div class="card">
        <h2>跳过规则</h2>
        <div class="grid">
          <div class="field full">${checkbox('ui.skipCode', ui.skipCode, '不翻译代码块（代码/命令行）')}</div>
          ${wrapField(
            '翻译范围',
            select('ui.scope', ui.scope, [
              { value: 'auto', label: '只翻正文（自动识别 article / main）' },
              { value: 'page', label: '整页（含页头页脚）' },
            ]),
            { hint: '自动模式会排除页面级 header / footer / aside，以及广告、Cookie、订阅框这类容器。' }
          )}
          ${wrapField('侧边目录 / 导航栏', select('ui.navMode', ui.navMode, [
            { value: 'skip', label: '不翻译（推荐，避免条目变两行）' },
            { value: 'append', label: '追加译文（保留原文）' },
            { value: 'replace', label: '只显示译文（替换原文，不改变布局）' },
          ]), {
            hint: '自动识别 <nav>、role=navigation、目录/面包屑容器。目录栏空间窄，追加译文会把每个条目挤成两行。',
          })}
          ${wrapField(
            '额外跳过的选择器',
            `<textarea data-setting="ui.skipSelectors" placeholder=".ad-banner, #footer, nav.main">${esc(
              ui.skipSelectors
            )}</textarea>`,
            { hint: 'CSS 选择器，逗号或换行分隔。命中的元素及其子元素都不会被翻译。', full: true }
          )}
        </div>
      </div>
    `;
  }

  /* -------------------------------------------------------------- 视图：提示词 */

  function viewPrompt() {
    const rows = (settings.glossary || [])
      .map(
        (g, i) => `<div class="row-item" data-glossary="${i}">
          <input type="text" data-gi="${i}" data-gk="from" value="${esc(g.from)}" placeholder="原文术语，如 Transformer" />
          <span class="sep">→</span>
          <input type="text" data-gi="${i}" data-gk="to" value="${esc(g.to)}" placeholder="期望译法，如 变换器" />
          <button class="btn small danger" data-act="glossary-del" data-gi="${i}">删除</button>
        </div>`
      )
      .join('');
    return `
      <h1>提示词与术语表</h1>
      <p class="page-desc">大模型翻译的质量，八成取决于这里的提示词。</p>

      <div class="card">
        <h2>系统提示词</h2>
        <div class="note">
          可用占位符：<code>{source}</code> 源语言、<code>{target}</code> 目标语言，运行时自动替换。
          输出格式的指令（JSON / 编号列表）会自动追加在末尾，这里不用写。
        </div>
        <textarea data-setting="prompt.system" style="min-height:220px">${esc(settings.prompt.system)}</textarea>
        <div class="add-row" style="margin-top:10px">
          <button class="btn small" data-act="prompt-reset">恢复默认提示词</button>
        </div>
      </div>

      <div class="card">
        <h2>术语表（可选）</h2>
        <div class="note">专业名词、人名、产品名在这里固定译法，会拼进每次请求的提示词里。</div>
        <div class="rows" id="glossary-rows">${rows || '<div class="hint">还没有术语。</div>'}</div>
        <button class="btn small" data-act="glossary-add">+ 添加术语</button>
      </div>
    `;
  }

  /* -------------------------------------------------------------- 视图：站点 */

  function viewSites() {
    const sites = settings.rules.sites || {};
    const rows = Object.keys(sites)
      .map(
        (host) => `<div class="row-item" data-site-row="1">
          <input type="text" data-site-part="host" value="${esc(host)}" placeholder="example.com" />
          <select data-site-part="mode" style="width:130px">
            <option value="on"${sites[host] === 'on' ? ' selected' : ''}>自动翻译</option>
            <option value="off"${sites[host] === 'off' ? ' selected' : ''}>不自动翻译</option>
          </select>
          <button class="btn small danger" data-act="site-del">删除</button>
        </div>`
      )
      .join('');
    return `
      <h1>站点规则</h1>
      <p class="page-desc">哪些网站打开就自动翻译。</p>
      <div class="card">
        <h2>默认行为</h2>
        <div class="grid">
          ${wrapField('打开网页时', select('rules.autoTranslate', settings.rules.autoTranslate, [
            { value: 'off', label: '不自动翻译（推荐）' },
            { value: 'always', label: '自动翻译所有网页' },
          ]))}
        </div>
      </div>
      <div class="card">
        <h2>按网站设置</h2>
        <div class="note">域名不含协议，例如 <code>news.ycombinator.com</code>。子域名需要单独添加。</div>
        <div class="rows" id="site-rows">${rows || '<div class="hint">还没有站点规则。</div>'}</div>
        <button class="btn small" data-act="site-add">+ 添加站点</button>
      </div>
    `;
  }

  /* -------------------------------------------------------------- 视图：关于 */

  async function viewAbout() {
    let usage = {};
    let cache = 0;
    try {
      const res = await send({ type: 'tn:cache-stats' });
      usage = (res && res.usage) || {};
      cache = (res && res.cache && res.cache.count) || 0;
    } catch (e) {}
    const version = chrome.runtime.getManifest().version;
    return `
      <h1>数据与关于</h1>
      <p class="page-desc">用量统计、配置导入导出、缓存清理。</p>

      <div class="card">
        <h2>用量</h2>
        <div class="kv">
          <div class="k">今日消耗</div><div>${(usage.chars || 0).toLocaleString()} 字符 · ${usage.requests || 0} 次请求</div>
          <div class="k">累计消耗</div><div>${((usage.total && usage.total.chars) || 0).toLocaleString()} 字符 · ${(usage.total && usage.total.requests) || 0} 次请求</div>
          <div class="k">缓存条目</div><div>${cache} 条</div>
        </div>
      </div>

      <div class="card">
        <h2>配置备份</h2>
        <div class="note">导出的 JSON 里包含 API Key，请勿分享给他人。</div>
        <textarea id="io-box" style="min-height:120px" placeholder="点击「导出」把当前配置生成到这里；粘贴配置后点「导入」可恢复。"></textarea>
        <div class="add-row" style="margin-top:10px">
          <button class="btn small" data-act="export">导出配置</button>
          <button class="btn small" data-act="import">导入配置</button>
          <button class="btn small danger" data-act="reset">恢复出厂设置</button>
        </div>
      </div>

      <div class="card">
        <h2>关于</h2>
        <div class="kv">
          <div class="k">版本</div><div>${esc(version)}</div>
          <div class="k">快捷键</div><div><code>Alt+A</code> 翻译/还原整页 · <code>Alt+T</code> 翻译选中文字（可在 chrome://extensions/shortcuts 修改）</div>
          <div class="k">隐私</div><div>译文请求直接由你的浏览器发给你配置的服务商，本扩展不上传任何数据。</div>
        </div>
      </div>
    `;
  }

  /* ------------------------------------------------------------------ 渲染 */

  const VIEWS = {
    providers: viewProviders,
    general: viewGeneral,
    display: viewDisplay,
    prompt: viewPrompt,
    sites: viewSites,
    about: viewAbout,
  };

  let currentTab = 'providers';

  async function render() {
    const tab = (location.hash || '#providers').slice(1) || 'providers';
    currentTab = VIEWS[tab] ? tab : 'providers';
    $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.tab === currentTab));
    const html = await VIEWS[currentTab]();
    document.getElementById('view').innerHTML = html;
    if (currentTab === 'general') refreshCacheCount();
  }

  async function refreshCacheCount() {
    const el = document.getElementById('cache-count');
    if (!el) return;
    try {
      const res = await send({ type: 'tn:cache-stats' });
      el.textContent = '当前 ' + ((res && res.cache && res.cache.count) || 0) + ' 条缓存';
    } catch (e) {}
  }

  /* ------------------------------------------------------------- 事件绑定 */

  function readControl(el) {
    if (el.type === 'checkbox') return el.checked;
    if (el.type === 'number' || el.type === 'range') return el.value === '' ? '' : Number(el.value);
    return el.value;
  }

  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!el || !el.dataset) return;

    if (el.dataset.setting) {
      applySetting(el.dataset.setting, readControl(el));
      if (el.id === 'font-scale') {
        const v = document.getElementById('font-scale-val');
        if (v) v.textContent = Number(el.value).toFixed(2) + '×';
      }
    }

    if (el.dataset.pid && el.dataset.field) {
      updateProviderField(el.dataset.pid, el.dataset.field, readControl(el));
    }

    if (el.dataset.gi !== undefined && el.dataset.gk) {
      const i = Number(el.dataset.gi);
      if (settings.glossary && settings.glossary[i]) {
        settings.glossary[i][el.dataset.gk] = el.value;
        queueSave({ glossary: settings.glossary });
      }
    }
  });

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (!el) return;

    if (el.dataset && el.dataset.setting) applySetting(el.dataset.setting, readControl(el));

    if (el.dataset && el.dataset.pid && el.dataset.field) {
      updateProviderField(el.dataset.pid, el.dataset.field, readControl(el));
    }

    if (el.id === 'add-type') return;

    if (el.dataset && el.dataset.presetFor) {
      const preset = TN.providers.PRESETS.find((p) => p.label === el.value);
      if (preset) {
        const pid = el.dataset.presetFor;
        settings = {
          ...settings,
          providers: settings.providers.map((p) => (p.id === pid ? { ...p, ...preset.patch } : p)),
        };
        queueSave({ providers: settings.providers });
        render();
        flush();
      }
      return;
    }

    if (el.dataset && el.dataset.gi !== undefined) {
      const i = Number(el.dataset.gi);
      const key = el.dataset.gk;
      settings.glossary[i][key] = el.value;
      queueSave({ glossary: settings.glossary });
      return;
    }

    if (el.dataset && el.dataset.sitePart) {
      syncSites();
    }
  });

  function updateProviderField(pid, field, value) {
    settings = {
      ...settings,
      providers: settings.providers.map((p) => (p.id === pid ? Object.assign({}, p, { [field]: value }) : p)),
    };
    queueSave({ providers: settings.providers });
  }

  function syncSites() {
    const rows = $$('#site-rows .row-item');
    const sites = {};
    for (const row of rows) {
      const host = ($('[data-site-part="host"]', row).value || '').trim().toLowerCase();
      const mode = $('[data-site-part="mode"]', row).value;
      if (host) sites[host] = mode;
    }
    settings = { ...settings, rules: { ...settings.rules, sites } };
    queueSave({ rules: { sites } });
  }

  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const card = btn.closest('.card');
    const pid = card ? card.dataset.pid : null;

    if (act === 'add-provider') {
      const type = $('#add-type').value;
      const t = TN.providers.TYPES[type];
      const p = Object.assign(
        { id: U.uid('p'), type, name: t.label, enabled: true },
        JSON.parse(JSON.stringify(t.defaultConfig || {}))
      );
      settings = await TN.settings.save({
        providers: settings.providers.concat([p]),
        activeProviderId: p.id,
      });
      render();
      return;
    }

    if (act === 'use' && pid) {
      settings = await TN.settings.save({ activeProviderId: pid });
      render();
      return;
    }

    if (act === 'delete' && pid) {
      const p = settings.providers.find((x) => x.id === pid);
      if (!confirm('删除翻译服务「' + (p ? p.name : pid) + '」？')) return;
      const providers = settings.providers.filter((x) => x.id !== pid);
      const patch = { providers };
      if (settings.activeProviderId === pid) patch.activeProviderId = providers[0] ? providers[0].id : '';
      settings = await TN.settings.save(patch);
      render();
      return;
    }

    if (act === 'reveal') {
      const input = card.querySelector('input[type="password"]');
      if (input) input.type = input.type === 'password' ? 'text' : 'password';
      return;
    }

    if (act === 'test' && pid) {
      const p = settings.providers.find((x) => x.id === pid);
      const box = card.querySelector('.test-result');
      box.hidden = false;
      box.className = 'test-result';
      box.textContent = '测试中…';
      try {
        await flush();
        const res = await send({ type: 'tn:test-provider', provider: p });
        if (res && res.ok) {
          box.className = 'test-result ok';
          box.textContent = '✓ ' + res.ms + 'ms · ' + (res.output || '(空)');
        } else {
          box.className = 'test-result err';
          box.textContent = '✗ ' + ((res && res.error) || '测试失败');
        }
      } catch (err) {
        box.className = 'test-result err';
        box.textContent = '✗ ' + ((err && err.message) || err);
      }
      return;
    }

    if (act === 'cache-clear') {
      await send({ type: 'tn:cache-clear' });
      refreshCacheCount();
      setSaveState('缓存已清空');
      return;
    }

    if (act === 'prompt-reset') {
      if (!confirm('恢复默认系统提示词？')) return;
      settings = await TN.settings.save({ prompt: { system: TN.settings.DEFAULT_SYSTEM_PROMPT } });
      render();
      return;
    }

    if (act === 'glossary-add') {
      settings.glossary = (settings.glossary || []).concat([{ from: '', to: '' }]);
      queueSave({ glossary: settings.glossary });
      await flush();
      render();
      return;
    }

    if (act === 'glossary-del') {
      const i = Number(btn.dataset.gi);
      settings.glossary.splice(i, 1);
      queueSave({ glossary: settings.glossary });
      await flush();
      render();
      return;
    }

    if (act === 'site-add') {
      const host = prompt('要添加的域名（例如 news.ycombinator.com）');
      if (!host) return;
      const sites = Object.assign({}, settings.rules.sites || {}, { [host.trim().toLowerCase()]: 'on' });
      settings = await TN.settings.save({ rules: { sites } });
      render();
      return;
    }

    if (act === 'site-del') {
      const row = btn.closest('.row-item');
      row.remove();
      syncSites();
      return;
    }

    if (act === 'export') {
      const clean = JSON.parse(JSON.stringify(settings));
      $('#io-box').value = JSON.stringify(clean, null, 2);
      setSaveState('已导出到文本框');
      return;
    }

    if (act === 'import') {
      const text = $('#io-box').value.trim();
      if (!text) return alert('请先粘贴配置 JSON');
      try {
        const obj = JSON.parse(text);
        if (!obj || typeof obj !== 'object') throw new Error('格式不对');
        settings = await TN.settings.replace(obj);
        render();
        setSaveState('配置已导入');
      } catch (err) {
        alert('导入失败：' + err.message);
      }
      return;
    }

    if (act === 'reset') {
      if (!confirm('恢复出厂设置？所有翻译服务和 Key 都会被清空。')) return;
      settings = await TN.settings.reset();
      render();
      setSaveState('已恢复出厂设置');
      return;
    }
  });

  window.addEventListener('hashchange', render);
  window.addEventListener('beforeunload', () => {
    if (Object.keys(pending).length) TN.settings.save(pending);
  });

  /* --------------------------------------------------------------- 启动 */

  (async function boot() {
    settings = await TN.settings.get(true);
    if (!location.hash) location.hash = '#providers';
    await render();
  })();
})();
