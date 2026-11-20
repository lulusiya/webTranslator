/**
 * 提示词构建与模型输出解析。
 * 三种协议：
 *  - json   : 一次请求多个段落，用 JSON 数组收发（最稳，推荐给能力强的模型）
 *  - lines  : 一次请求多个段落，用「序号. 译文」逐行收发（兼容性最好）
 *  - single : 一次请求一个段落（最稳但最贵/最慢，弱模型必备）
 */
(function () {
  const TN = (globalThis.TN = globalThis.TN || {});
  const U = TN.util || (TN.util = {});
  if (TN.prompt) return;

  const P = (TN.prompt = {});

  function fillTemplate(tpl, from, to) {
    return String(tpl || '')
      .replace(/\{source\}/g, TN.langName(from))
      .replace(/\{target\}/g, TN.langName(to))
      .replace(/\{from\}/g, TN.langName(from))
      .replace(/\{to\}/g, TN.langName(to));
  }

  function glossaryBlock(glossary) {
    const rows = (glossary || []).filter((g) => g && g.from && g.to);
    if (!rows.length) return '';
    return (
      '\n\n术语表（必须严格使用下列译法）：\n' +
      rows.map((g) => '- ' + g.from + ' => ' + g.to).join('\n')
    );
  }

  /**
   * @param {object} o
   * @param {string[]} o.texts
   * @param {string} o.from
   * @param {string} o.to
   * @param {string} o.systemPrompt 用户自定义提示词模板
   * @param {Array}  o.glossary
   * @param {'json'|'lines'|'single'} o.protocol
   * @returns {{system: string, user: string}}
   */
  P.build = function ({ texts, from, to, systemPrompt, glossary, protocol }) {
    let system = fillTemplate(systemPrompt || TN.settings.DEFAULT_SYSTEM_PROMPT, from, to);
    system += glossaryBlock(glossary);

    let user;
    if (protocol === 'json') {
      system +=
        '\n\n输出格式：只输出一个 JSON 对象，形如 {"translations": ["译文1", "译文2"]}。' +
        '数组长度必须等于输入的片段数量（' +
        texts.length +
        '），顺序一一对应。不要在 JSON 之外输出任何文字。';
      user = JSON.stringify({ segments: texts });
    } else if (protocol === 'lines') {
      system +=
        '\n\n输入是编号列表，请逐行输出同样编号的译文，格式为「序号. 译文」，' +
        '共 ' +
        texts.length +
        ' 行，顺序与编号必须一致。除编号和译文外不要输出任何内容。';
      user = texts
        .map((t, i) => i + 1 + '. ' + String(t).replace(/\s+/g, ' '))
        .join('\n');
    } else {
      user = texts[0] || '';
    }
    return { system, user };
  };

  function cleanItem(v) {
    if (v === null || v === undefined) return '';
    let s = typeof v === 'string' ? v : String(v.text ?? v.translation ?? v.translated_text ?? v.target ?? '');
    s = s.trim();
    // 去掉模型偶尔加的整体引号
    if (s.length > 1) {
      const a = s[0];
      const b = s[s.length - 1];
      if ((a === '"' && b === '"') || (a === '“' && b === '”') || (a === "'" && b === "'")) {
        s = s.slice(1, -1).trim();
      }
    }
    return s;
  }

  const PREFERRED = ['translations', 'segments', 'result', 'results', 'data', 'output', 'items', 'texts'];
  const TEXT_KEYS = ['text', 'translation', 'translated_text', 'target', 'dst'];

  function isTextArray(arr) {
    if (!Array.isArray(arr) || !arr.length) return false;
    return arr.every((v) => {
      if (typeof v === 'string') return true;
      if (v && typeof v === 'object') return TEXT_KEYS.some((k) => typeof v[k] === 'string');
      return false;
    });
  }

  /** 在任意深度的响应结构里找译文数组 */
  function findTranslations(root, depth = 0) {
    if (!root || typeof root !== 'object' || depth > 3) return null;
    if (Array.isArray(root)) return isTextArray(root) ? root : null;
    for (const k of PREFERRED) {
      const v = root[k];
      if (Array.isArray(v) && isTextArray(v)) return v;
    }
    const keys = Object.keys(root);
    if (keys.length && keys.every((k) => /^\d+$/.test(k))) {
      keys.sort((a, b) => Number(a) - Number(b));
      const arr = keys.map((k) => root[k]);
      if (isTextArray(arr)) return arr;
    }
    for (const v of Object.values(root)) {
      const hit = findTranslations(v, depth + 1);
      if (hit) return hit;
    }
    return null;
  }

  function fromJson(raw, count) {
    const data = U.extractJson(raw);
    if (!data) return null;
    const arr = findTranslations(data);
    if (!arr) return null;
    const out = arr.map(cleanItem);
    if (!out.length) return null;
    while (out.length < count) out.push('');
    return out.slice(0, count);
  }

  function fromLines(raw, count) {
    const text = U.stripFence(raw);
    const lines = text.split(/\r?\n/);
    const out = new Array(count).fill(null);
    let cur = -1;
    const re = /^\s*(\d{1,3})\s*[.、)．:：|\-]\s*(.*)$/;
    for (const line of lines) {
      const m = line.match(re);
      if (m) {
        const idx = parseInt(m[1], 10) - 1;
        if (idx >= 0 && idx < count) {
          cur = idx;
          out[idx] = m[2];
          continue;
        }
      }
      if (cur >= 0 && line.trim()) {
        out[cur] = out[cur] ? out[cur] + '\n' + line.trim() : line.trim();
      }
    }
    if (out.every((v) => v === null)) return null;
    return out.map((v) => (v === null ? '' : cleanItem(v)));
  }

  /**
   * 解析模型输出。
   * @returns {{texts: string[], complete: boolean}}
   */
  P.parse = function (raw, count, protocol) {
    const text = String(raw || '');
    let out = null;
    if (protocol === 'json') out = fromJson(text, count);
    if (!out && protocol !== 'json') out = fromLines(text, count);
    if (!out) out = fromJson(text, count);
    if (!out) out = fromLines(text, count);
    if (!out) {
      const single = cleanItem(U.stripFence(text));
      if (count === 1 && single) out = [single];
    }
    if (!out) return { texts: new Array(count).fill(''), complete: false };
    const filled = out.filter((s) => s && s.trim()).length;
    return { texts: out, complete: filled === count };
  };

  /** 把段落文本规整成适合放进提示词的形式 */
  P.prepare = function (text, protocol) {
    if (protocol === 'lines') return String(text).replace(/\s+/g, ' ').trim();
    return String(text);
  };
})();
