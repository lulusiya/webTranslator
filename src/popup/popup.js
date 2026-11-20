/* 弹出面板逻辑 */
(function () {
  const TN = globalThis.TN;
  const $ = (id) => document.getElementById(id);

  let settings = null;
  let tab = null;
  let pageState = { active: false };

  function send(msg) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(msg, (res) => {
        const err = chrome.runtime.lastError;
        if (err) reject(new Error(err.message));
        else resolve(res);
      });
    });
  }

  function providerNeedsKey(p) {
    return ['openai', 'claude', 'gemini', 'deepl'].includes(p.type) && !(p.apiKey || '').trim();
  }

  function renderToggle() {
    const btn = $('toggle');
    const label = btn.querySelector('.cta-label');
    btn.classList.toggle('on', !!pageState.active);
    label.textContent = pageState.active ? '还原原文' : '翻译此页面';
  }

  function renderHost() {
    let host = '';
    try {
      host = tab && tab.url ? new URL(tab.url).hostname : '';
    } catch (e) {}
    $('host').textContent = host || '当前页面';
  }

  function renderLangs() {
    const sel = $('target');
    sel.innerHTML = '';
    for (const l of TN.LANGS) {
      if (l.code === 'auto') continue;
      const o = document.createElement('option');
      o.value = l.code;
      o.textContent = l.name;
      sel.appendChild(o);
    }
    sel.value = settings.languages.target;
    sel.addEventListener('change', async () => {
      await TN.settings.save({ languages: { target: sel.value } });
    });
  }

  function renderProviders() {
    const sel = $('provider');
    sel.innerHTML = '';
    for (const p of settings.providers) {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = p.name + (providerNeedsKey(p) ? '（未填 Key）' : '');
      sel.appendChild(o);
    }
    sel.value = settings.activeProviderId;
    sel.addEventListener('change', async () => {
      settings = await TN.settings.save({ activeProviderId: sel.value });
      renderTip();
    });
  }

  function updateModeUI() {
    for (const b of $('mode').querySelectorAll('button')) {
      b.classList.toggle('on', b.dataset.v === settings.display.mode);
    }
  }

  function bindMode() {
    for (const b of $('mode').querySelectorAll('button')) {
      b.addEventListener('click', async () => {
        settings = await TN.settings.save({ display: { mode: b.dataset.v } });
        updateModeUI();
      });
    }
  }

  function renderTip() {
    const tip = $('tip');
    const p = settings.providers.find((x) => x.id === settings.activeProviderId);
    const msgs = [];
    if (p && providerNeedsKey(p)) {
      msgs.push('当前服务「' + p.name + '」还没填 API Key，页面翻译会临时回落到免费接口。');
    }
    if (!settings.providers.length) msgs.push('还没有配置任何翻译服务，去设置页添加一个。');
    if (msgs.length) {
      tip.hidden = false;
      tip.textContent = msgs.join(' ');
    } else {
      tip.hidden = true;
    }
  }

  async function renderUsage() {
    try {
      const res = await send({ type: 'tn:cache-stats' });
      const u = (res && res.usage) || {};
      const cache = (res && res.cache && res.cache.count) || 0;
      $('usage').textContent =
        '今日 ' + (u.chars || 0).toLocaleString() + ' 字 · ' + (u.requests || 0) + ' 次请求 · 缓存 ' + cache + ' 条';
    } catch (e) {
      $('usage').textContent = '';
    }
  }

  async function togglePage() {
    const btn = $('toggle');
    btn.disabled = true;
    try {
      const res = await send({ type: 'tn:bg-toggle-active-tab' });
      if (res && res.ok === false) {
        pageState.active = false;
        $('tip').hidden = false;
        $('tip').textContent = res.error || '无法在此页面运行';
      } else {
        pageState.active = !pageState.active;
        if (res && typeof res.active === 'boolean') pageState.active = res.active;
      }
    } catch (e) {
      $('tip').hidden = false;
      $('tip').textContent = e.message;
    }
    btn.disabled = false;
    renderToggle();
  }

  async function init() {
    settings = await TN.settings.get(true);
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    renderHost();
    renderLangs();
    renderProviders();
    bindMode();
    updateModeUI();
    renderTip();
    renderUsage();

    try {
      if (tab && tab.id) {
        const st = await chrome.tabs.sendMessage(tab.id, { type: 'tn:page-state' });
        if (st && st.ok) pageState = st;
      }
    } catch (e) {
      pageState = { active: false };
    }
    if (!tab || !tab.id || /^(chrome|edge|about|devtools|chrome-extension):/i.test(tab.url || '')) {
      $('toggle').disabled = true;
      $('tip').hidden = false;
      $('tip').textContent = '浏览器内置页面无法翻译，请在有内容的网页上使用。';
    }
    renderToggle();

    $('toggle').addEventListener('click', togglePage);
    $('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
    $('open-options-2').addEventListener('click', (e) => {
      e.preventDefault();
      chrome.runtime.openOptionsPage();
    });
    $('shortcuts').addEventListener('click', (e) => {
      e.preventDefault();
      chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
    });
  }

  init();
})();
