/**
 * 真实 Chrome 测试：目录栏 / 导航栏的三种处理方式（不翻译 / 追加 / 替换）。
 * 结构照搬 anthropic.com 那篇文档的目录：<nav><ul><li><a><span>01</span><span>Title</span></a></li>
 * 运行: node tests/test-nav.cjs
 */
const puppeteer = require('puppeteer-core');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 18918;

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
  body { margin:0; font: 15px/1.6 sans-serif; display:flex; gap:24px; padding:16px; }
  nav.toc { width: 224px; font-size: 13px; }
  nav.toc ul { list-style:none; margin:0; padding:0; }
  nav.toc li { margin: 0 0 4px; }
  nav.toc a { display:flex; gap:10px; text-decoration:none; color:#333; }
  nav.toc .num { color:#999; }
  article { flex:1; max-width: 640px; }
</style></head><body>
  <nav class="F4VsqW_TableOfContentsDesktop toc">
    <ul>
      <li><a href="#introduction"><span class="num">01</span><span>Introduction</span></a></li>
      <li><a href="#structure"><span class="num">02</span><span>The structure of an evaluation</span></a></li>
      <li><a href="#why"><span class="num">03</span><span>Why build evaluations?</span></a></li>
    </ul>
  </nav>
  <article>
    <h2>Introduction</h2>
    <p>Good evaluations help teams ship AI agents more confidently.</p>
  </article>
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
        content = JSON.stringify({ translations: segs.map((s) => 'ZH ' + s) });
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
const setNavMode = (sw, mode) => sw.evaluate(async (m) => { await TN.settings.save({ ui: { navMode: m } }); }, mode);

(async () => {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    userDataDir: path.join(require('os').tmpdir(), 'tn-nav-' + Date.now()),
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
    await TN.settings.save({ providers, activeProviderId: 'p_openai', engine: { cacheEnabled: false } });
  }, PORT);

  const open = async () => {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-tn-loaded'), { timeout: 8000 });
    return page;
  };
  const liHeights = (page) =>
    page.evaluate(() => Array.from(document.querySelectorAll('nav.toc li')).map((li) => Math.round(li.getBoundingClientRect().height)));
  const translate = (page) => page.evaluate(() => document.getElementById('tn-ui-root').shadowRoot.querySelector('.ball').click());

  /* ---------- 1. 默认：跳过目录 ---------- */
  await setNavMode(sw, 'skip');
  let page = await open();
  await translate(page);
  await page
    .waitForFunction(() => document.querySelectorAll('article .tn-block:not(.tn-loading)').length >= 2, { timeout: 15000 })
    .catch(() => {});
  await new Promise((r) => setTimeout(r, 800));
  const skipInfo = await page.evaluate(() => ({
    navBlocks: document.querySelectorAll('nav.toc .tn-block').length,
    artBlocks: document.querySelectorAll('article .tn-block:not(.tn-loading)').length,
  }));
  ok('skip：目录栏不翻译', skipInfo.navBlocks === 0, skipInfo);
  ok('skip：正文照常翻译', skipInfo.artBlocks >= 2, skipInfo);
  await page.close();

  /* ---------- 2. replace：只显示译文 ---------- */
  await setNavMode(sw, 'replace');
  page = await open();
  const h0 = await liHeights(page);
  const titles = await page.evaluate(() =>
    Array.from(document.querySelectorAll('nav.toc li a')).map((a) => a.innerText.trim().replace(/\s+/g, ' '))
  );
  await translate(page);
  await page
    .waitForFunction(() => document.querySelectorAll('nav.toc .tn-block:not(.tn-loading)').length >= 1, { timeout: 15000 })
    .catch(() => {});
  await new Promise((r) => setTimeout(r, 900));
  const rep = await page.evaluate(() => {
    const li = document.querySelector('nav.toc li');
    const block = li.querySelector('.tn-block');
    const orig = li.querySelector('[data-tn-orig]');
    return {
      text: block ? block.textContent : '',
      origHidden: orig ? getComputedStyle(orig).display === 'none' : false,
      heights: Array.from(document.querySelectorAll('nav.toc li')).map((x) => Math.round(x.getBoundingClientRect().height)),
      visible: Array.from(document.querySelectorAll('nav.toc li')).map((x) => x.innerText.trim()),
    };
  });
  ok('replace：目录有译文', rep.text.includes('ZH'), rep.text);
  ok('replace：原文被隐藏', rep.origHidden, rep.origHidden);
  ok('replace：数字与标题间有空格', rep.text.includes('01 Introduction'), rep.text);
  ok(
    'replace：条目可见文字只剩译文（没有中英两份）',
    rep.visible.every((t, i) => t === 'ZH ' + titles[i]),
    { visible: rep.visible, expect: titles.map((t) => 'ZH ' + t) }
  );
  await page.close();

  /* ---------- 3. append：保留原文并追加 ---------- */
  await setNavMode(sw, 'append');
  page = await open();
  await translate(page);
  await page
    .waitForFunction(() => document.querySelectorAll('nav.toc .tn-block:not(.tn-loading)').length >= 1, { timeout: 15000 })
    .catch(() => {});
  await new Promise((r) => setTimeout(r, 900));
  const app = await page.evaluate(() => {
    const li = document.querySelector('nav.toc li');
    const block = li.querySelector('.tn-block');
    const a = li.querySelector('a');
    return {
      insideLink: a ? !!a.querySelector('.tn-block') : false,
      insideLi: !!block,
      inline: block ? getComputedStyle(block).display === 'inline' : false,
      text: block ? block.textContent : '',
      aText: a ? a.textContent : '',
    };
  });
  ok('append：目录追加译文', app.text.includes('ZH'), app);
  ok('append：译文不再套在链接里', !app.insideLink && app.insideLi, app);
  ok('append：译文为行内显示（不强制换行）', app.inline, app);
  ok('append：原文保留', app.aText.includes('Introduction'), app.aText);

  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close();
  server.close();
  process.exit(fail ? 1 : 0);
})();
