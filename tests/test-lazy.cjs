/**
 * 真实 Chrome 测试：懒加载模式（只翻视口附近，滚动后继续翻）。
 * 运行: node tests/test-lazy.cjs
 */
const puppeteer = require('puppeteer-core');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 18919;

const paras = Array.from(
  { length: 80 },
  (_, i) =>
    `<p id="p${i}">Paragraph number ${i + 1}. ` +
    'This paragraph is deliberately long so that the page is tall enough for the lazy mode test to be meaningful, and so that each item takes a few lines of text. '.repeat(2) +
    '</p>'
).join('\n');

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
  body { margin:0; font: 16px/1.7 sans-serif; max-width: 760px; padding: 20px; }
  p { margin: 0 0 12px; }
</style></head><body><h1>Lazy mode test page</h1>${paras}</body></html>`;

const server = http.createServer((req, res) => {
  if (req.url.includes('/v1/chat/completions')) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let content = '{"translations":[]}';
      try {
        const parsed = JSON.parse(body);
        const segs = JSON.parse(parsed.messages[parsed.messages.length - 1].content).segments;
        content = JSON.stringify({ translations: segs.map((s) => 'ZH ' + s.slice(0, 30)) });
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
    userDataDir: path.join(require('os').tmpdir(), 'tn-lazy-' + Date.now()),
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
      engine: { cacheEnabled: false, lazy: true, batchSize: 5, concurrency: 2 },
      ui: { scope: 'page' },
    });
  }, PORT);

  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-tn-loaded'), { timeout: 8000 });
  await page.evaluate(() => document.getElementById('tn-ui-root').shadowRoot.querySelector('.ball').click());
  await new Promise((r) => setTimeout(r, 3500));

  const first = await page.evaluate(() => ({
    total: document.querySelectorAll('p').length,
    blocks: document.querySelectorAll('.tn-block:not(.tn-loading)').length,
    p0: !!document.querySelector('#p0 .tn-block, #p0 + .tn-block'),
    p79: !!document.querySelector('#p79 .tn-block, #p79 + .tn-block'),
  }));
  ok('懒加载：只翻了视口附近的一部分', first.blocks > 0 && first.blocks < 30, first);
  ok('懒加载：首屏段落已翻译', first.p0, first);
  ok('懒加载：页面底部的段落还没翻', !first.p79, first);

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page
    .waitForFunction(() => !!document.querySelector('#p79 .tn-block:not(.tn-loading), #p79 + .tn-block:not(.tn-loading)'), {
      timeout: 20000,
    })
    .then(() => ok('懒加载：滚到底部后底部段落被翻译', true))
    .catch(async () => {
      ok('懒加载：滚到底部后底部段落被翻译', false, await page.evaluate(() => document.querySelectorAll('.tn-block').length));
    });

  await page.evaluate(() => document.getElementById('tn-ui-root').shadowRoot.querySelector('.ball').click());
  await page.waitForFunction(() => document.querySelectorAll('.tn-block').length === 0, { timeout: 5000 }).catch(() => {});
  ok('懒加载：还原后清干净', (await page.evaluate(() => document.querySelectorAll('.tn-block').length)) === 0);

  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close();
  server.close();
  process.exit(fail ? 1 : 0);
})();
