/**
 * DM 抽取与渲染测试：哪些内容该翻、文本怎么取、译文插到哪里、模式切换与还原。
 * 运行: node tests/test-dom.cjs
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
const eq = (n, a, b) => ok(n, JSON.stringify(a) === JSON.stringify(b), 'got ' + JSON.stringify(a) + ' exp ' + JSON.stringify(b));

const HTML = `<!doctype html><html lang="en"><body>
  <nav><a href="/a">Home</a><a href="/b">Documents</a></nav>
  <nav class="toc"><ul><li><a href="#a"><span>01</span><span>Introduction</span></a></li></ul></nav>
  <h1>Deep Learning Basics</h1>
  <p>Neural networks are <strong>powerful</strong> models.</p>
  <div><span>Inline text inside div</span></div>
  <ul><li>First item</li><li>Second <em>item</em></li></ul>
  <table><tbody><tr><td>Cell one</td><td>Cell two</td></tr></tbody></table>
  <pre><code>const x = 1;</code></pre>
  <p>Mixed <code>code()</code> call here</p>
  <p hidden>Hidden text should skip</p>
  <p translate="no">Do not translate</p>
  <p class="notranslate">Also not translated</p>
  <p>12345 -- ++</p>
  <article><p>Article paragraph one.</p><div><p>Nested paragraph two.</p></div></article>
</body></html>`;

const { w, run } = makeEnv(HTML);
run(['src/common/core.js', 'src/common/settings.js', 'src/content/walker.js', 'src/content/render.js']);
const W = w.TN.walker;
const R = w.TN.render;

const items = W.collect(w.document.body, { skipCode: true });
const texts = items.map((i) => i.text);

ok('默认不翻译导航/目录栏', !texts.includes('Home') && !texts.includes('Documents'), texts);
const navItems = W.collect(w.document.body, { skipCode: true, navMode: 'append' });
const navTexts = navItems.map((i) => i.text);
ok('navMode=append 时拆成单个链接', navTexts.includes('Home') && navTexts.includes('Documents'), navTexts);
ok('目录项数字与标题之间有空格', navTexts.includes('01 Introduction'), navTexts);
ok(
  '目录项被标记为 nav',
  navItems.some((i) => i.nav && i.text === '01 Introduction'),
  navItems.filter((i) => i.nav).map((i) => i.text)
);

ok('标题', texts.includes('Deep Learning Basics'));
ok('段落含行内标签', texts.includes('Neural networks are powerful models.'));
ok('div 包 span', texts.includes('Inline text inside div'));
ok('列表项', texts.includes('First item') && texts.includes('Second item'));
ok('表格单元格', texts.includes('Cell one') && texts.includes('Cell two'));
ok('跳过 pre/code', !texts.some((t) => t.includes('const x')));
ok('段落里的 code 被剔除', texts.includes('Mixed call here'), texts);
ok('跳过 hidden', !texts.some((t) => t.includes('Hidden')));
ok('跳过 translate=no', !texts.some((t) => t.includes('Do not translate')));
ok('跳过 .notranslate', !texts.some((t) => t.includes('Also not')));
ok('跳过纯数字符号', !texts.some((t) => t.includes('12345')));
ok('文章段落', texts.includes('Article paragraph one.') && texts.includes('Nested paragraph two.'));

/* ---------------- 渲染 ---------------- */
const doc = w.document;
const p = doc.querySelector('p');
R.set(p, '神经网络是强大的模型。', { srcText: 'Neural networks are powerful models.' });
const node = p.nextElementSibling;
ok('双语模式插到段落后面', node && node.classList.contains('tn-block'), node && node.className);
eq('译文内容', node.textContent, '神经网络是强大的模型。');
eq('原文还在', p.textContent, 'Neural networks are powerful models.');
ok('标记了 translate=no', node.getAttribute('translate') === 'no');
ok('标记了 data-tn-block', node.getAttribute('data-tn-block') === '1');

// li 应该插到内部
const li = Array.from(doc.querySelectorAll('li')).find((l) => l.textContent.includes('First item'));
R.set(li, '第一项');
ok('li 译文插在内部', li.querySelector('.tn-block') !== null && li.querySelector('.tn-block').textContent === '第一项');
ok('li 原文保留', li.textContent.startsWith('First item'));

// td 应该插到内部
const td = doc.querySelector('td');
R.set(td, '单元格一');
ok('td 译文插在内部', td.querySelector('.tn-block') !== null);

// 仅译文模式
R.setMode('translationOnly');
ok('仅译文模式：原文被包裹隐藏', p.querySelector('[data-tn-orig]') !== null, p.innerHTML);
eq('仅译文模式：译文在内部', p.querySelector('.tn-block').textContent, '神经网络是强大的模型。');
eq('仅译文模式：html 标记', doc.documentElement.getAttribute('data-tn-mode'), 'translationOnly');

// 切回双语
R.setMode('bilingual');
eq('切回双语：原文恢复', p.textContent, 'Neural networks are powerful models.');
ok('切回双语：无 orig 包裹', p.querySelector('[data-tn-orig]') === null);
ok('切回双语：译文仍在外层', p.nextElementSibling && p.nextElementSibling.classList.contains('tn-block'));

// 加载态与错误态
R.loading(doc.querySelector('h1'));
ok('加载占位', doc.querySelector('h1').nextElementSibling.classList.contains('tn-loading'));
R.error(doc.querySelector('h1'), '网络错误');
const errNode = doc.querySelector('h1').nextElementSibling;
ok('错误态样式', errNode.classList.contains('tn-error') && errNode.textContent.includes('网络错误'));

// 划词翻译插入的独立块
const selRec = R.addBlock(p, '', { lang: 'zh-CN' });
ok('划词块进入加载态', selRec.node.classList.contains('tn-loading'));
R.updateBlock(selRec, '划词结果');
eq('划词块内容', selRec.node.textContent, '划词结果');
ok(
  '划词块紧贴段落（或排在已有译文之后）',
  selRec.node.parentElement === p ||
    (selRec.node.previousElementSibling && selRec.node.previousElementSibling.classList.contains('tn-block')),
  (selRec.node.parentElement && selRec.node.parentElement.tagName) + ' / prev=' + (selRec.node.previousElementSibling && selRec.node.previousElementSibling.className)
);
R.removeBlock(selRec);
ok('划词块可移除', selRec.node.parentNode === null);

// 清理
R.clear();
eq('清理后没有译文节点', doc.querySelectorAll('.tn-block').length, 0);
eq('清理后 h1 内容未变', doc.querySelector('h1').textContent, 'Deep Learning Basics');
ok('清理后 li 原文完整', li.textContent.trim() === 'First item', li.textContent);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
