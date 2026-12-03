/**
 * jsdom 测试环境：提供 window / chrome API / 布局桩，用于跑内容脚本的纯逻辑测试。
 */
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function makeEnv(html) {
  const dom = new JSDOM(html || '<!doctype html><html><body></body></html>', {
    url: 'https://example.com/page',
    pretendToBeVisual: true,
    runScripts: 'outside-only',
  });
  const w = dom.window;

  // jsdom 没有布局引擎，这里给个固定尺寸，让「可见性」判断能通过
  w.Element.prototype.getClientRects = function () {
    return [{ width: 100, height: 20, top: 0, left: 0, bottom: 20, right: 100 }];
  };
  w.Element.prototype.getBoundingClientRect = function () {
    return { width: 100, height: 20, top: 0, left: 0, bottom: 20, right: 100, x: 0, y: 0 };
  };

  const store = {};
  w.chrome = {
    storage: {
      local: {
        get(k) {
          if (typeof k === 'string') return Promise.resolve({ [k]: store[k] });
          return Promise.resolve({ ...store });
        },
        set(o) {
          Object.assign(store, o);
          return Promise.resolve();
        },
      },
      onChanged: { addListener() {}, removeListener() {} },
    },
    runtime: {
      getManifest: () => ({ version: '0.1.0' }),
      openOptionsPage() {},
      sendMessage(m, cb) {
        if (cb) cb({ ok: true });
      },
      connect() {
        throw new Error('no port');
      },
      onMessage: { addListener() {} },
      lastError: null,
    },
    i18n: { getMessage: (s) => s },
  };
  w.__store = store;

  const run = (files) => files.forEach((f) => w.eval(read(f)));
  return { dom, w, run };
}

module.exports = { makeEnv, read, ROOT };
