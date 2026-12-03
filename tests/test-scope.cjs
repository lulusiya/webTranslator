/**
 * 正文范围识别测试：只翻正文 / 整页两种模式，以及页面级 header/footer/广告的排除。
 * 运行: node tests/test-scope.cjs
 */
const { makeEnv } = require('./env.cjs');
let pass = 0;
let fail = 0;
const ok = (n, c, i) => {
  if (c) pass++;
  else {
    fail++;
    console.log('FAIL', n, i === undefined ? '' : JSON.stringify(i));
  }
};

const LONG =
  'This paragraph exists only to make the article long enough to be recognised as the main content of the page by the heuristic. '.repeat(4);

const HTML = `<!doctype html><html lang="en"><body>
  <header class="site-header">
    <a href="/">Home page</a><a href="/about">About us</a>
    <p>Site tagline that belongs to the page chrome.</p>
  </header>
  <div class="ad-banner"><p>Buy now with a huge discount for the first hundred customers.</p></div>
  <main>
    <article>
      <header><h1>The Article Title Goes Here</h1></header>
      <p>${LONG}</p>
      <p>${LONG}</p>
      <footer><p>Published in January by the research team.</p></footer>
    </article>
    <div class="related"><h2>Related articles</h2><p>Another post about machine learning topics.</p></div>
    <aside class="newsletter-signup"><p>Subscribe to our newsletter for weekly updates.</p></aside>
  </main>
  <footer class="site-footer"><p>Copyright 2026 Example Corporation, all rights reserved.</p></footer>
</body></html>`;

const { w, run } = makeEnv(HTML);
run(['src/common/core.js', 'src/common/settings.js', 'src/content/walker.js']);
const W = w.TN.walker;

const texts = (opts) => W.collect(w.document.body, Object.assign({ skipCode: true }, opts)).map((i) => i.text);
const has = (arr, s) => arr.some((t) => t.includes(s));

/* ---------------- 自动识别正文 ---------------- */
const auto = texts({ scope: 'auto' });
ok('auto: 包含正文标题', has(auto, 'The Article Title Goes Here'));
ok('auto: 包含正文段落', has(auto, 'This paragraph exists only to make the article'));
ok('auto: 保留正文内的 footer（发布信息）', has(auto, 'Published in January'));
ok('auto: 排除页面级 header', !has(auto, 'Site tagline'), auto);
ok('auto: 排除广告位', !has(auto, 'Buy now with a huge discount'));
ok('auto: 排除订阅框', !has(auto, 'Subscribe to our newsletter'));
ok('auto: 排除页面级 footer', !has(auto, 'Copyright 2026 Example'));
ok('auto: 排除正文容器外的相关内容', !has(auto, 'Another post about machine learning'), auto);

/* ---------------- 整页模式 ---------------- */
const page = texts({ scope: 'page' });
ok('page: 包含正文外的相关内容块', has(page, 'Another post about machine learning'));
ok('page: 仍然排除页面级 header', !has(page, 'Site tagline'));
ok('page: 仍然排除广告位', !has(page, 'Buy now with a huge discount'));
ok('page: 仍然排除页面级 footer', !has(page, 'Copyright 2026 Example'));

/* ---------------- 正文判定失败时退回整页 ---------------- */
const { w: w2, run: run2 } = makeEnv('<!doctype html><html><body></body></html>');
w2.document.body.innerHTML = '<div class="wrap"><p>Short note one here.</p><p>Short note two here.</p></div>';
run2(['src/common/core.js', 'src/common/settings.js', 'src/content/walker.js']);
const shortPage = w2.TN.walker.collect(w2.document.body, { scope: 'auto' }).map((i) => i.text);
ok('没有明显正文容器时翻译整页', shortPage.length === 2, shortPage);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
