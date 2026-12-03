/**
 * 纯逻辑单测：提示词模板、模型输出解析、语言工具、长度/哈希等。
 * 运行: node tests/test-prompt.cjs
 */
const { makeEnv } = require('./env.cjs');
let pass = 0;
let fail = 0;
function eq(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) pass++;
  else {
    fail++;
    console.log('FAIL', name, '\n  got:', JSON.stringify(actual), '\n  exp:', JSON.stringify(expected));
  }
}
function ok(name, cond, info) {
  if (cond) pass++;
  else {
    fail++;
    console.log('FAIL', name, info === undefined ? '' : info);
  }
}

/* ------------------------------- 提示词 / 解析 ------------------------------- */
{
  const { w, run } = makeEnv();
  run(['src/common/core.js', 'src/common/settings.js', 'src/common/prompt.js']);
  const TN = w.TN;

  const built = TN.prompt.build({
    texts: ['Hello', 'World'],
    from: 'en',
    to: 'zh-CN',
    systemPrompt: '翻译 {source} 到 {target}',
    glossary: [{ from: 'GPU', to: '显卡' }],
    protocol: 'json',
  });
  ok('build.json 替换占位符', built.system.includes('English') && built.system.includes('zh-CN') && built.system.includes('简体中文'));
  ok('build.json 含术语', built.system.includes('GPU => 显卡'));
  ok('build.json 要求 JSON', built.system.includes('translations'));
  eq('build.json user', JSON.parse(built.user), { segments: ['Hello', 'World'] });

  const built2 = TN.prompt.build({ texts: ['a\nb', 'c'], from: 'en', to: 'zh-CN', systemPrompt: 'x', protocol: 'lines' });
  eq('build.lines 压平换行', built2.user, '1. a b\n2. c');

  eq('parse json', TN.prompt.parse('{"translations":["你好","世界"]}', 2, 'json').texts, ['你好', '世界']);
  eq('parse fenced json', TN.prompt.parse('```json\n{"translations":["你好"]}\n```', 1, 'json').texts, ['你好']);
  eq('parse array root', TN.prompt.parse('["a","b"]', 2, 'json').texts, ['a', 'b']);
  eq('parse object index', TN.prompt.parse('{"1":"a","2":"b"}', 2, 'json').texts, ['a', 'b']);
  eq('parse nested data', TN.prompt.parse('{"data":{"translations":["x","y"]}}', 2, 'json').texts, ['x', 'y']);
  eq('parse lines', TN.prompt.parse('1. 你好\n2. 世界', 2, 'lines').texts, ['你好', '世界']);
  eq('parse lines 续行', TN.prompt.parse('1. aaa\nbbb\n2. ccc', 2, 'lines').texts, ['aaa\nbbb', 'ccc']);
  eq('parse lines 冒号', TN.prompt.parse('1: 你好\n2: 世界', 2, 'lines').texts, ['你好', '世界']);
  eq('parse single fallback', TN.prompt.parse('你好世界', 1, 'single').texts, ['你好世界']);
  eq('parse 去引号', TN.prompt.parse('"你好"', 1, 'single').texts, ['你好']);
  ok('parse 不完整标记', TN.prompt.parse('1. 你好', 2, 'lines').complete === false);
  eq('parse 补齐长度', TN.prompt.parse('[]', 2, 'json').texts.length, 2);
}

/* --------------------------------- 工具函数 --------------------------------- */
{
  const { w, run } = makeEnv();
  run(['src/common/core.js']);
  const U = w.TN.util;
  ok('looksLikeTarget 中文', U.looksLikeTarget('这是一个中文句子，用来测试。', 'zh-CN') === true);
  ok('looksLikeTarget 英文不是中文', U.looksLikeTarget('This is an English sentence for testing.', 'zh-CN') === false);
  ok('looksLikeTarget 英文目标', U.looksLikeTarget('This is an English sentence for testing.', 'en') === false);
  ok('worthTranslating 过滤纯数字', U.worthTranslating('12345 6789 --') === false);
  ok('worthTranslating 正常文本', U.worthTranslating('Hello world') === true);
  ok('hash 稳定', U.hash('abc') === U.hash('abc') && U.hash('abc') !== U.hash('abd'));
  eq('langCode deepl', w.TN.langCode('zh-CN', 'deepl'), 'ZH');
  eq('getPath', U.getPath({ a: { b: [{ c: 1 }] } }, 'a.b[0].c'), 1);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
