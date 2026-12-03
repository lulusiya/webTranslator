/**
 * 端到端测试：真实 Chrome 加载扩展 + 本地 mock 的 OpenAI 兼容接口，跑完整用户流程。
 * 覆盖：整页翻译 / 动态内容 / 模式切换 / 还原 / 划词内嵌 / 面板模式 / 设置页 / 弹窗页
 * 运行: node tests/test-e2e.cjs
 */
const http = require('http');
const path = require('path');
const puppeteer = require('puppeteer-core');

const ROOT = path.resolve(__dirname, '..');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 18912;

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Test Page</title></head>
<body>
  <h1>Getting Started</h1>
  <p>This is the first paragraph of the test page.</p>
  <p>This is the second paragraph with <strong>bold</strong> text.</p>
  <ul><li>List item one</li><li>List item two</li></ul>
  <pre><code>const x = 1;</code></pre>
  <div id="late"></div>
  <script>
    setTimeout(() => {
      const p = document.createElement('p');
      p.textContent = 'Injected later paragraph.';
      document.getElementById('late').appendChild(p);
    }, 1200);
  </script>
</body></html>`;

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': '*',
    });
    return res.end();
  }
  if (req.url.startsWith('/v1/chat/completions')) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let out = { translations: [] };
      try {
        const parsed = JSON.parse(body);
        const userMsg = parsed.messages[parsed.messages.length - 1].content;
        const segs = JSON.parse(userMsg).segments;
        out = { translations: segs.map((s) => '[zh] ' + s) };
      } catch (e) {
        out = { translations: ['[zh] parse-error'] };
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }], usage: { total_tokens: 1 } }));
    });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(PAGE);
});

let pass = 0;
let fail = 0;
const ok = (n, c, i) => {
  if (c) {
    pass++;
    console.log('OK  ', n);
  } else {
    fail++;
    console.log('FAIL', n, i === undefined ? '' : JSON.stringify(i));
  }
};

(async () => {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    userDataDir: path.join(require('os').tmpdir(), 'tn-e2e-' + Date.now()),
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--no-first-run', '--no-default-browser-check', '--enable-unsafe-extension-debugging'],
  });

  const pageErrors = [];
  try {
    const browserSession = await browser.target().createCDPSession();
    const loaded = await browserSession.send('Extensions.loadUnpacked', { path: ROOT });
    const extId = loaded.id;
    let swTarget = null;
    for (let i = 0; i < 40 && !swTarget; i++) {
      swTarget = (await browser.targets()).find((t) => t.type() === 'service_worker' && t.url().includes(extId));
      if (!swTarget) await new Promise((r) => setTimeout(r, 250));
    }
    ok('service worker 已注册', !!swTarget, swTarget && swTarget.url());
    if (!swTarget) throw new Error('no service worker');
    const sw = await swTarget.worker();

    const settings = await sw.evaluate(async () => {
      const s = await TN.settings.get(true);
      return {
        providers: s.providers.map((p) => ({ id: p.id, type: p.type })),
        active: s.activeProviderId,
        target: s.languages.target,
      };
    });
    ok('默认配置含 3 个服务', settings.providers.length === 3, settings.providers);
    ok('默认 active 是大模型接口', settings.active === 'p_openai');

    await sw.evaluate(async (port) => {
      const s = await TN.settings.get(true);
      const providers = s.providers.map((p) =>
        p.id === 'p_openai' ? { ...p, baseUrl: 'http://127.0.0.1:' + port + '/v1', apiKey: 'test-key', model: 'mock-model' } : p
      );
      await TN.settings.save({ providers, activeProviderId: 'p_openai', engine: { cacheEnabled: false } });
    }, PORT);

    const page = await browser.newPage();
    page.on('pageerror', (e) => pageErrors.push('pageerror: ' + e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') pageErrors.push('console: ' + m.text());
    });
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-tn-loaded'), { timeout: 8000 });
    ok('内容脚本已注入', true);
    ok('悬浮球已创建', await page.evaluate(() => !!document.getElementById('tn-ui-root')?.shadowRoot?.querySelector('.ball')));

    await page.evaluate(() => document.getElementById('tn-ui-root').shadowRoot.querySelector('.ball').click());
    await page.waitForFunction(() => document.querySelectorAll('.tn-block:not(.tn-loading)').length >= 4, { timeout: 20000 }).catch(() => {});
    const blocks = await page.evaluate(() => Array.from(document.querySelectorAll('.tn-block')).map((n) => n.textContent));
    ok('段落译文已插入', blocks.length >= 4, blocks);
    ok('译文内容正确（1）', blocks.some((b) => b === '[zh] This is the first paragraph of the test page.'), blocks);
    ok('译文内容正确（2）', blocks.some((b) => b.includes('bold')), blocks);
    ok('列表项被翻译', blocks.some((b) => b === '[zh] List item one'));
    ok('代码块未被翻译', !blocks.some((b) => b.includes('const x')));

    const lateOk = await page
      .waitForFunction(
        () => Array.from(document.querySelectorAll('.tn-block')).some((n) => n.textContent === '[zh] Injected later paragraph.'),
        { timeout: 12000 }
      )
      .then(() => true)
      .catch(() => false);
    ok('动态内容自动翻译', lateOk, await page.evaluate(() => Array.from(document.querySelectorAll('.tn-block')).map((n) => n.textContent)));

    await sw.evaluate(async () => {
      await TN.settings.save({ display: { mode: 'translationOnly' } });
    });
    await page
      .waitForFunction(() => document.documentElement.getAttribute('data-tn-mode') === 'translationOnly', { timeout: 5000 })
      .catch(() => {});
    ok('模式切换生效', await page.evaluate(() => document.documentElement.getAttribute('data-tn-mode') === 'translationOnly'));
    ok('原文被隐藏', await page.evaluate(() => !!document.querySelector('p [data-tn-orig]')));
    await sw.evaluate(async () => {
      await TN.settings.save({ display: { mode: 'bilingual' } });
    });

    await page.evaluate(() => document.getElementById('tn-ui-root').shadowRoot.querySelector('.ball').click());
    await page.waitForFunction(() => document.querySelectorAll('.tn-block').length === 0, { timeout: 5000 }).catch(() => {});
    ok('还原后译文被清除', (await page.evaluate(() => document.querySelectorAll('.tn-block').length)) === 0);
    ok('还原后原文完好', (await page.evaluate(() => document.querySelector('p').textContent)) === 'This is the first paragraph of the test page.');

    // 通过后台消息切换（弹窗按钮走的就是这条路径）
    const toggleViaMessage = async () => {
      await sw.evaluate(async (port) => {
        const tabs = await chrome.tabs.query({});
        const tab = tabs.find((t) => (t.url || '').includes('127.0.0.1:' + port));
        if (tab) await chrome.tabs.sendMessage(tab.id, { type: 'tn:page-toggle' });
      }, PORT);
    };
    await toggleViaMessage();
    const reopened = await page
      .waitForFunction(() => document.querySelectorAll('.tn-block:not(.tn-loading)').length >= 3, { timeout: 20000 })
      .then(() => true)
      .catch(() => false);
    ok('后台消息可以重新开启翻译', reopened);
    await toggleViaMessage();
    await page.waitForFunction(() => document.querySelectorAll('.tn-block').length === 0, { timeout: 5000 }).catch(() => {});
    ok('后台消息可以关闭翻译', (await page.evaluate(() => document.querySelectorAll('.tn-block').length)) === 0);

    // 划词翻译：默认直接插入 DOM（不弹面板）
    const selectFirstParagraph = () =>
      page.evaluate(() => {
        const range = document.createRange();
        range.selectNodeContents(document.querySelector('p'));
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      });
    const showSelection = () =>
      sw.evaluate(async (port) => {
        const tabs = await chrome.tabs.query({});
        const tab = tabs.find((t) => (t.url || '').includes('127.0.0.1:' + port));
        if (tab) await chrome.tabs.sendMessage(tab.id, { type: 'tn:show-selection' });
      }, PORT);

    await selectFirstParagraph();
    await showSelection();
    const inlineSel = await page
      .waitForFunction(() => {
        const b = document.querySelector('.tn-block.tn-sel');
        return b && !b.classList.contains('tn-loading') && b.textContent.includes('[zh]');
      }, { timeout: 12000 })
      .then(() => true)
      .catch(() => false);
    const selInfo = await page.evaluate(() => {
      const b = document.querySelector('.tn-block.tn-sel');
      return {
        text: b ? b.textContent : '',
        panelExists: !!document.getElementById('tn-ui-root').shadowRoot.querySelector('.panel'),
        insideP: b ? b.parentElement.tagName === 'P' : false,
        prevIsP: b && b.previousElementSibling ? b.previousElementSibling.tagName : '',
      };
    });
    ok('划词翻译直接插入页面', inlineSel, selInfo);
    ok('划词翻译不弹面板', !selInfo.panelExists, selInfo);
    ok('划词译文紧贴选中的段落', selInfo.insideP || selInfo.prevIsP === 'P', selInfo);

    await page.evaluate(() => document.querySelector('.tn-block.tn-sel').click());
    await new Promise((r) => setTimeout(r, 200));
    ok('点击可移除划词译文', (await page.evaluate(() => document.querySelectorAll('.tn-block.tn-sel').length)) === 0);

    await sw.evaluate(async () => {
      await TN.settings.save({ ui: { selectionMode: 'panel' } });
    });
    await selectFirstParagraph();
    await showSelection();
    const gotPanel = await page
      .waitForFunction(
        () => {
          const root = document.getElementById('tn-ui-root');
          const out = root && root.shadowRoot.querySelector('.panel .out');
          return out && out.textContent.includes('[zh]');
        },
        { timeout: 12000 }
      )
      .then(() => true)
      .catch(() => false);
    ok('面板模式仍可用', gotPanel);
    await sw.evaluate(async () => {
      await TN.settings.save({ ui: { selectionMode: 'inline' } });
    });

    // 设置页
    const opt = await browser.newPage();
    const optErrors = [];
    opt.on('pageerror', (e) => optErrors.push(e.message));
    await opt.goto(`chrome-extension://${extId}/src/options/options.html`, { waitUntil: 'load' });
    await opt.waitForFunction(() => document.querySelectorAll('.card').length > 0, { timeout: 8000 }).catch(() => {});
    ok('设置页渲染服务卡片', (await opt.evaluate(() => document.querySelectorAll('.card[data-pid]').length)) >= 1);
    for (const tab of ['general', 'display', 'prompt', 'sites', 'about']) {
      await opt.evaluate((t) => {
        location.hash = '#' + t;
      }, tab);
      await new Promise((r) => setTimeout(r, 350));
      ok('设置页标签 ' + tab, await opt.evaluate(() => !!document.querySelector('#view h1')));
    }
    ok('设置页无 JS 报错', optErrors.length === 0, optErrors);

    await opt.evaluate(() => {
      location.hash = '#general';
    });
    await new Promise((r) => setTimeout(r, 300));
    await opt.evaluate(() => {
      const el = document.querySelector('[data-setting="engine.batchSize"]');
      el.value = '9';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await new Promise((r) => setTimeout(r, 800));
    const batchSize = await sw.evaluate(async () => (await TN.settings.get(true)).engine.batchSize);
    ok('设置页改动已保存', batchSize === 9, 'batchSize=' + batchSize);

    // 弹窗页
    const pop = await browser.newPage();
    const popErrors = [];
    pop.on('pageerror', (e) => popErrors.push(e.message));
    await pop.goto(`chrome-extension://${extId}/src/popup/popup.html`, { waitUntil: 'load' });
    await new Promise((r) => setTimeout(r, 600));
    ok('弹窗渲染', await pop.evaluate(() => !!document.querySelector('#toggle') && document.querySelectorAll('#target option').length > 5));
    ok('弹窗无 JS 报错', popErrors.length === 0, popErrors);

    ok('页面无 JS 报错', pageErrors.length === 0, pageErrors.slice(0, 5));
  } catch (e) {
    fail++;
    console.log('EXCEPTION:', e.message);
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
