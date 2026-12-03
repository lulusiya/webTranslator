/**
 * 真实 Chrome 测试：译文缓存、设置页的「测试」按钮、失败报错。
 * 运行: node tests/test-cache.cjs
 */
const puppeteer = require('puppeteer-core');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 18914;

let hits = 0;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.url.includes('/v1/chat/completions')) {
      hits++;
      let content = '{"translations":["译文"]}';
      try {
        const parsed = JSON.parse(body);
        const user = parsed.messages[parsed.messages.length - 1].content;
        let segs;
        try {
          segs = JSON.parse(user).segments;
        } catch (e) {
          segs = [user];
        }
        content = JSON.stringify({ translations: segs.map((s) => '译:' + s) });
      } catch (e) {}
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<!doctype html><html><body><p>Hello</p></body></html>');
  });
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
    userDataDir: path.join(require('os').tmpdir(), 'tn-cache-' + Date.now()),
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
      engine: { cacheEnabled: true, cacheTTLDays: 30, retries: 0, batchSize: 5 },
    });
    await TN.cache.clear();
  }, PORT);

  hits = 0;
  let r = await sw.evaluate(() => TN.translator.translate({ texts: ['Hello', 'World'], from: 'en', to: 'zh-CN' }));
  ok('首次翻译结果', JSON.stringify(r.results) === JSON.stringify(['译:Hello', '译:World']), r.results);
  ok('首次翻译发了请求', hits === 1, hits);

  hits = 0;
  r = await sw.evaluate(() => TN.translator.translate({ texts: ['Hello', 'World'], from: 'en', to: 'zh-CN' }));
  ok('缓存命中结果一致', JSON.stringify(r.results) === JSON.stringify(['译:Hello', '译:World']), r.results);
  ok('缓存命中不发请求', hits === 0, hits);
  ok('缓存命中计数', r.stats.cacheHits === 2, r.stats);

  hits = 0;
  r = await sw.evaluate(() => TN.translator.translate({ texts: ['Hello'], from: 'en', to: 'ja' }));
  ok('换语言后重新请求', hits === 1, hits);

  const stats = await sw.evaluate(() => TN.cache.stats());
  ok('缓存有条目', stats.count >= 3, stats);
  await sw.evaluate(() => TN.cache.clear());
  const stats2 = await sw.evaluate(() => TN.cache.stats());
  ok('清空缓存', stats2.count === 0, stats2);

  const t = await sw.evaluate(() => TN.translator.test('p_openai'));
  ok('测试按钮返回译文', t.ok && t.output === '译:Hello, world! This is a translation test.', t);

  const t2 = await sw.evaluate(async () => {
    try {
      const s = await TN.settings.get(true);
      const bad = { ...s.providers[0], baseUrl: 'http://127.0.0.1:1/v1' };
      return await TN.translator.test(bad);
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
  ok('测试按钮能报错', t2.ok === false && /网络请求失败|超时/.test(t2.error || ''), t2);

  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close();
  server.close();
  process.exit(fail ? 1 : 0);
})();
