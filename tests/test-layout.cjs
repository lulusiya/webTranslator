/**
 * 真实 Chrome 测试：译文插入位置（普通块 / 12 栅格 / flex 行 / 列表项）。
 * 用本地 mock 的 OpenAI 兼容接口，不依赖外网。
 * 运行: node tests/test-layout.cjs
 */
const puppeteer = require('puppeteer-core');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 18915;

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
  body { margin: 0; font: 16px/1.7 sans-serif; width: 1200px; }
  .grid { display: grid; grid-template-columns: repeat(12, 1fr); gap: 12px; padding: 12px; }
  .grid > p { grid-column: 1 / -1; }
  .row { display: flex; gap: 8px; align-items: flex-start; padding: 12px; }
  .row > .icon { flex: 0 0 24px; }
  .row > p { flex: 1; }
  .plain { padding: 12px; }
</style></head><body>
  <div class="grid">
    <p id="gridp">Good evaluations help teams ship AI agents more confidently. Without them it is easy to get stuck in reactive loops, catching issues only in production.</p>
  </div>
  <div class="row">
    <span class="icon">★</span>
    <p id="flexp">This paragraph lives inside a flex row next to an icon, which is a very common layout on docs sites.</p>
  </div>
  <div class="plain">
    <p id="plainp">A perfectly ordinary paragraph inside a normal block container.</p>
  </div>
  <ul><li id="li">A list item that should keep its bullet point.</li></ul>
</body></html>`;

const server = http.createServer((req, res) => {
  if (req.url.includes('/v1/chat/completions')) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let content = '{"translations":[]}';
      try {
        const parsed = JSON.parse(body);
        const segs = JSON.parse(parsed.messages[parsed.messages.length - 1].content).segments;
        content = JSON.stringify({ translations: segs.map((s) => '【译文】' + s) });
      } catch (e) {}
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(PAGE);
});

let pass = 0;
let fail = 0;
const ok = (n, c, i) => {
  if (c) pass++;
  else {
    fail++;
    console.log('FAIL', n, i === undefined ? '' : JSON.stringify(i));
  }
};

(async () => {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    userDataDir: path.join(require('os').tmpdir(), 'tn-layout-' + Date.now()),
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--no-first-run', '--no-default-browser-check', '--enable-unsafe-extension-debugging'],
  });
  const bs = await browser.target().createCDPSession();
  const { id } = await bs.send('Extensions.loadUnpacked', { path: ROOT });
  let swTarget = null;
  for (let i = 0; i < 40 && !swTarget; i++) {
    swTarget = (await browser.targets()).find((t) => t.type() === 'service_worker' && t.url().includes(id));
    if (!swTarget) await new Promise((r) => setTimeout(r, 250));
  }
  const sw = await swTarget.worker();
  await sw.evaluate(async (port) => {
    const s = await TN.settings.get(true);
    const providers = s.providers.map((p) =>
      p.id === 'p_openai' ? { ...p, baseUrl: 'http://127.0.0.1:' + port + '/v1', apiKey: 'k', model: 'mock' } : p
    );
    await TN.settings.save({
      providers,
      activeProviderId: 'p_openai',
      engine: { cacheEnabled: false },
      display: { mode: 'bilingual', separator: true },
    });
  }, PORT);

  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-tn-loaded'), { timeout: 8000 });
  await page.evaluate(() => document.getElementById('tn-ui-root').shadowRoot.querySelector('.ball').click());
  await page
    .waitForFunction(() => document.querySelectorAll('.tn-block:not(.tn-loading)').length >= 4, { timeout: 20000 })
    .catch(() => {});
  await new Promise((r) => setTimeout(r, 600)); // 等宽度兜底检查

  const report = await page.evaluate(() => {
    const out = {};
    for (const key of ['gridp', 'flexp', 'plainp', 'li']) {
      const el = document.getElementById(key);
      const block = el.querySelector('.tn-block') || el.nextElementSibling;
      out[key] = {
        found: !!block && block.classList.contains('tn-block'),
        inside: !!el.querySelector('.tn-block'),
        blockW: block ? Math.round(block.getBoundingClientRect().width) : 0,
        elW: Math.round(el.getBoundingClientRect().width),
        text: block ? block.textContent.slice(0, 12) : '',
      };
    }
    return out;
  });

  ok('grid 段落：译文已插入', report.gridp.found && report.gridp.text.includes('【译文】'), report.gridp);
  ok('grid 段落：译文宽度正常（不是窄列）', report.gridp.blockW > report.gridp.elW * 0.8, report.gridp);
  ok('flex 段落：译文已插入', report.flexp.found && report.flexp.text.includes('【译文】'), report.flexp);
  ok('flex 段落：译文宽度正常', report.flexp.blockW > report.flexp.elW * 0.8, report.flexp);
  ok('普通段落：译文插在后面且宽度正常', report.plainp.found && !report.plainp.inside && report.plainp.blockW > report.plainp.elW * 0.8, report.plainp);
  ok('列表项：仍插在内部', report.li.found && report.li.inside, report.li);

  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close();
  server.close();
  process.exit(fail ? 1 : 0);
})();
