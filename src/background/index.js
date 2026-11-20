/**
 * Service Worker：消息路由、右键菜单、快捷键、流式翻译端口。
 */
importScripts(
  '/src/common/core.js',
  '/src/common/settings.js',
  '/src/common/prompt.js',
  '/src/common/providers.js',
  '/src/common/cache.js',
  '/src/common/translator.js'
);

const TN = globalThis.TN;
const U = TN.util;

const CONTENT_FILES = [
  'src/common/core.js',
  'src/common/settings.js',
  'src/content/walker.js',
  'src/content/render.js',
  'src/content/ui.js',
  'src/content/index.js',
];

const MENU_IDS = {
  translatePage: 'tn-translate-page',
  restorePage: 'tn-restore-page',
  translateSelection: 'tn-translate-selection',
  options: 'tn-options',
};

/* ------------------------------------------------------------------ 右键菜单 */

function createMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_IDS.translatePage,
      title: '翻译此页面（双语对照）',
      contexts: ['page'],
    });
    chrome.contextMenus.create({
      id: MENU_IDS.restorePage,
      title: '还原此页面（取消翻译）',
      contexts: ['page'],
    });
    chrome.contextMenus.create({
      id: MENU_IDS.translateSelection,
      title: '翻译选中文字：%s',
      contexts: ['selection'],
    });
    chrome.contextMenus.create({
      id: MENU_IDS.options,
      title: '翻译设置…',
      contexts: ['page', 'selection'],
    });
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  createMenus();
  const s = await TN.settings.get(true);
  TN.cache.prune((s.engine && s.engine.cacheTTLDays) || 30).catch(() => {});
});
chrome.runtime.onStartup.addListener(async () => {
  createMenus();
  const s = await TN.settings.get(true);
  TN.cache.prune((s.engine && s.engine.cacheTTLDays) || 30).catch(() => {});
});

/* ------------------------------------------------------------- 向标签页发消息 */

async function injectContent(tabId) {
  await chrome.scripting
    .insertCSS({ target: { tabId }, files: ['src/content/content.css'] })
    .catch(() => {});
  await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
}

async function sendToTab(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch (e) {
    try {
      await injectContent(tabId);
      return await chrome.tabs.sendMessage(tabId, msg);
    } catch (e2) {
      return { ok: false, error: '无法在此页面运行（可能是浏览器内置页或应用商店页面）' };
    }
  }
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab || !tab.id) return;
  if (info.menuItemId === MENU_IDS.options) {
    chrome.runtime.openOptionsPage();
    return;
  }
  if (info.menuItemId === MENU_IDS.translatePage) {
    sendToTab(tab.id, { type: 'tn:page-translate', mode: 'on' });
  } else if (info.menuItemId === MENU_IDS.restorePage) {
    sendToTab(tab.id, { type: 'tn:page-translate', mode: 'off' });
  } else if (info.menuItemId === MENU_IDS.translateSelection) {
    sendToTab(tab.id, { type: 'tn:show-selection', text: info.selectionText || '' });
  }
});

chrome.commands.onCommand.addListener(async (cmd) => {
  const tab = await activeTab();
  if (!tab || !tab.id) return;
  if (cmd === 'toggle-translate-page') sendToTab(tab.id, { type: 'tn:page-toggle' });
  else if (cmd === 'translate-selection') sendToTab(tab.id, { type: 'tn:show-selection' });
});

/* ------------------------------------------------------------------ 用量统计 */

async function bumpUsage(stat) {
  const today = new Date().toISOString().slice(0, 10);
  const { usage } = await chrome.storage.local.get('usage');
  const base = usage && usage.date === today ? usage : { date: today, chars: 0, requests: 0, cacheHits: 0, total: usage?.total || { chars: 0, requests: 0 } };
  base.chars += stat.chars || 0;
  base.requests += stat.requests || 0;
  base.cacheHits += stat.cacheHits || 0;
  base.total = base.total || { chars: 0, requests: 0 };
  base.total.chars += stat.chars || 0;
  base.total.requests += stat.requests || 0;
  await chrome.storage.local.set({ usage: base });
  return base;
}

/* ---------------------------------------------------------------- 消息路由 */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const type = msg && msg.type;
  if (!type) return;

  (async () => {
    try {
      switch (type) {
        case 'tn:get-state': {
          const settings = await TN.settings.get();
          sendResponse({ ok: true, settings, version: chrome.runtime.getManifest().version });
          break;
        }
        case 'tn:translate': {
          const res = await TN.translator.translate({
            texts: msg.texts || [],
            from: msg.from,
            to: msg.to,
            providerId: msg.providerId,
          });
          await bumpUsage(res.stats);
          sendResponse(Object.assign({ ok: true }, res));
          break;
        }
        case 'tn:test-provider': {
          const res = await TN.translator.test(msg.provider);
          sendResponse(Object.assign({ ok: true }, res));
          break;
        }
        case 'tn:cache-stats': {
          const [s, { usage }] = await Promise.all([
            TN.cache.stats().catch(() => ({ count: 0 })),
            chrome.storage.local.get('usage'),
          ]);
          sendResponse({ ok: true, cache: s, usage: usage || null });
          break;
        }
        case 'tn:cache-clear': {
          await TN.cache.clear();
          sendResponse({ ok: true });
          break;
        }
        case 'tn:usage': {
          const { usage } = await chrome.storage.local.get('usage');
          sendResponse({ ok: true, usage: usage || null });
          break;
        }
        case 'tn:bg-toggle-active-tab': {
          const tab = await activeTab();
          if (!tab || !tab.id) {
            sendResponse({ ok: false, error: '找不到当前标签页' });
            break;
          }
          const res = await sendToTab(tab.id, { type: 'tn:page-toggle' });
          sendResponse(res && typeof res === 'object' ? res : { ok: true });
          break;
        }
        case 'tn:bg-translate-tab': {
          const tab = await activeTab();
          if (!tab || !tab.id) {
            sendResponse({ ok: false, error: '找不到当前标签页' });
            break;
          }
          const res = await sendToTab(tab.id, { type: 'tn:page-translate', mode: msg.mode || 'on' });
          sendResponse(res && typeof res === 'object' ? res : { ok: true });
          break;
        }
        case 'tn:open-options': {
          chrome.runtime.openOptionsPage();
          sendResponse({ ok: true });
          break;
        }
        case 'tn:save-settings': {
          const next = await TN.settings.save(msg.patch || {});
          sendResponse({ ok: true, settings: next });
          break;
        }
        default:
          sendResponse({ ok: false, error: 'unknown message: ' + type });
      }
    } catch (e) {
      sendResponse({ ok: false, error: (e && e.message) || String(e) });
    }
  })();
  return true;
});

/* ------------------------------------------------------- 流式端口（划词翻译） */

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'tn-stream') return;
  let ctl = null;

  port.onMessage.addListener(async (msg) => {
    if (!msg) return;
    if (msg.type === 'abort') {
      if (ctl) ctl.abort();
      return;
    }
    if (msg.type !== 'start') return;

    const settings = await TN.settings.get();
    const { provider, fallbackFrom } = TN.translator.resolveProvider(settings);
    if (!provider) {
      port.postMessage({ type: 'error', error: '还没有配置翻译服务' });
      return;
    }
    ctl = new AbortController();
    try {
      await TN.providers.translateStream({
        provider,
        text: msg.text,
        from: msg.from || settings.languages.source,
        to: msg.to || settings.languages.target,
        settings,
        signal: ctl.signal,
        onDelta: (text, done) => {
          try {
            port.postMessage({ type: 'delta', text, done });
          } catch (e) {}
        },
      });
      port.postMessage({ type: 'done' });
      await bumpUsage({ chars: msg.text.length, requests: 1, cacheHits: 0 });
    } catch (e) {
      try {
        port.postMessage({ type: 'error', error: (e && e.message) || String(e) });
      } catch (_) {}
    }
  });

  port.onDisconnect.addListener(() => {
    if (ctl) ctl.abort();
  });
});
