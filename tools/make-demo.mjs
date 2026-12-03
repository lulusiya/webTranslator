/**
 * 生成 README 用的演示动图。
 *
 * 做法：起一个本地 mock 的 OpenAI 兼容接口（译文来自 tools/demo-translations.json），
 * 用真实 Chrome 加载扩展，在真实网页上点「翻译」并把过程录下来，最后用 gifenc 合成 GIF。
 * 这样既展示的是扩展的真实运行效果，又不会消耗任何 API 额度。
 *
 * 用法:
 *   node tools/make-demo.mjs --dry      只跑一遍，把没有译文的段落打印出来（用来补词典）
 *   node tools/make-demo.mjs            录制动图，输出 docs/demo.gif
 *   node tools/make-demo.mjs --keep     保留导出的帧，方便排查
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');
const { GIFEncoder, quantize, applyPalette } = require('gifenc');
const jpeg = require('jpeg-js');

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const ROOT = path.resolve(HERE, '..');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PAGE_URL = 'https://www.anthropic.com/research/team/interpretability';
const PORT = 18930;

// GIF 直接用这个尺寸录，避免再缩放导致文字发虚
const VIEW = { width: 900, height: 640 };
const COLORS = Number(process.env.DEMO_COLORS || 128);
const FRAME_MS = Number(process.env.DEMO_FRAME_MS || 100);
const MIN_FRAME_MS = Number(process.env.DEMO_MIN_FRAME_MS || 45); // 低于这个间隔的帧合并（≈15fps 上限）
const DIFF_TOL = 14; // 相邻帧这么小的差异当作没变（JPEG 噪声）

const DRY = process.argv.includes('--dry');
const KEEP = process.argv.includes('--keep');
const OUT_GIF = path.join(ROOT, 'docs', 'demo.gif');
const FRAME_DIR = path.join(ROOT, 'docs', '.frames');

/* --------------------------------------------------------------- 演示词典 */

const dictPath = path.join(ROOT, 'tools', 'demo-translations.json');
const dict = (fs.existsSync(dictPath) ? JSON.parse(fs.readFileSync(dictPath, 'utf8')) : [])
  // 长词条优先匹配，避免短词条抢走
  .sort((a, b) => b.match.length - a.match.length);
const missing = new Set();

const norm = (s) =>
  String(s)
    .replace(/[\u2018\u2019\u201b]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

function translateOne(text) {
  const key = norm(text);
  for (const item of dict) {
    const k = norm(item.match);
    if (item.exact ? key === k : key.includes(k)) return item.zh;
  }
  missing.add(String(text).replace(/\s+/g, ' ').trim());
  return text; // 没配译文就原样返回，避免演示里出现乱码
}

/* ---------------------------------------------------------------- mock 接口 */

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
      let translations = [];
      try {
        const parsed = JSON.parse(body);
        const segs = JSON.parse(parsed.messages[parsed.messages.length - 1].content).segments;
        translations = segs.map(translateOne);
      } catch (e) {
        translations = ['（演示接口解析失败）'];
      }
      // 加一点延迟，让译文是「一段一段出来」的
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ translations }) } }] }));
      }, 200);
    });
    return;
  }
  res.writeHead(404);
  res.end();
});

/* ------------------------------------------------------------------ 小工具 */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function addFakeCursor(page) {
  await page.evaluate(() => {
    if (document.getElementById('__demo_cursor')) return;
    const el = document.createElement('div');
    el.id = '__demo_cursor';
    el.style.cssText = [
      'position:fixed',
      'left:-100px',
      'top:-100px',
      'width:24px',
      'height:24px',
      'z-index:2147483647',
      'pointer-events:none',
      'transition:left .5s cubic-bezier(.2,.7,.3,1), top .5s cubic-bezier(.2,.7,.3,1)',
      'filter:drop-shadow(0 2px 4px rgba(0,0,0,.35))',
    ].join(';');
    el.innerHTML =
      '<svg viewBox="0 0 24 24" width="24" height="24"><path d="M5 2.5 19 12l-6.2 1.3L9.6 20z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    document.documentElement.appendChild(el);
  });
}

async function moveCursor(page, x, y) {
  await page.evaluate(
    (px, py) => {
      const el = document.getElementById('__demo_cursor');
      if (el) {
        el.style.left = px - 3 + 'px';
        el.style.top = py - 2 + 'px';
      }
    },
    x,
    y
  );
  await page.mouse.move(x, y);
}

async function clickAt(page, x, y) {
  await moveCursor(page, x, y);
  await sleep(280);
  await page.mouse.click(x, y);
}

async function smoothScroll(page, y, duration = 700) {
  await page.evaluate(
    (targetY, d) =>
      new Promise((resolve) => {
        const start = window.scrollY;
        const t0 = performance.now();
        const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
        const step = (now) => {
          const p = Math.min(1, (now - t0) / d);
          window.scrollTo(0, start + (targetY - start) * ease(p));
          if (p < 1) requestAnimationFrame(step);
          else resolve();
        };
        step(t0);
      }),
    y,
    duration
  );
}

const ballCenter = (page) =>
  page.evaluate(() => {
    const b = document.getElementById('tn-ui-root').shadowRoot.querySelector('.ball');
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });

/* -------------------------------------------------------------------- 主流程 */

(async () => {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    userDataDir: path.join(require('os').tmpdir(), 'tn-demo-' + Date.now()),
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--no-first-run', '--no-default-browser-check', '--enable-unsafe-extension-debugging', '--hide-scrollbars'],
  });
  const bs = await browser.target().createCDPSession();
  const { id } = await bs.send('Extensions.loadUnpacked', { path: ROOT });

  let swTarget = null;
  for (let i = 0; i < 60 && !swTarget; i++) {
    swTarget = (await browser.targets()).find((t) => t.type() === 'service_worker' && t.url().includes(id));
    if (!swTarget) await sleep(250);
  }
  if (!swTarget) throw new Error('service worker 没起来');
  const sw = await swTarget.worker();

  await sw.evaluate(async (port) => {
    const s = await TN.settings.get(true);
    const providers = s.providers.map((p) =>
      p.id === 'p_openai' ? { ...p, baseUrl: 'http://127.0.0.1:' + port + '/v1', apiKey: 'demo', model: 'demo-model' } : p
    );
    await TN.settings.save({
      providers,
      activeProviderId: 'p_openai',
      languages: { source: 'auto', target: 'zh-CN' },
      engine: { cacheEnabled: false, batchSize: 4, concurrency: 1, retries: 0 },
      display: { mode: 'bilingual', colorMode: 'subtle', loadingHint: true },
      ui: { scope: 'auto', navMode: 'skip', floatingBall: true },
    });
  }, PORT);

  const page = await browser.newPage();
  await page.setViewport(VIEW);
  await page.goto(PAGE_URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-tn-loaded'), { timeout: 30000 });
  await sleep(2500);
  await addFakeCursor(page);

  if (DRY) {
    const ball = await ballCenter(page);
    await clickAt(page, ball.x, ball.y);
    await sleep(6000);
    await smoothScroll(page, 700);
    await sleep(5000);
    await smoothScroll(page, 1150);
    await sleep(4000);
    console.log('\n=== 没有译文的段落（' + missing.size + ' 条）===');
    for (const m of missing) console.log('  ' + JSON.stringify(m));
    await browser.close();
    server.close();
    return;
  }

  if (process.argv.includes('--verify')) {
    // 逐屏检查：视口里有没有「译文块内容还是英文」的情况（说明没匹配上词典）
    const ball = await ballCenter(page);
    await clickAt(page, ball.x, ball.y);
    await sleep(9000);
    const stops = [0, 700, 1150];
    for (const top of stops) {
      await page.evaluate((t) => window.scrollTo(0, t), top);
      await sleep(900);
      const rows = await page.evaluate(() => {
        const out = [];
        for (const b of document.querySelectorAll('.tn-block')) {
          const r = b.getBoundingClientRect();
          if (r.bottom < 0 || r.top > window.innerHeight || r.height < 4) continue;
          out.push({ y: Math.round(r.top), text: b.textContent.replace(/\s+/g, ' ').slice(0, 90) });
        }
        return out;
      });
      const bad = rows.filter((r) => !/[\u4e00-\u9fff]/.test(r.text));
      console.log(`\n--- scrollTop=${top}  视口内译文块 ${rows.length} 个，其中未翻译 ${bad.length} 个 ---`);
      for (const r of bad) console.log('  未翻译: ' + JSON.stringify(r.text));
    }
    await browser.close();
    server.close();
    return;
  }

  /* ------------------------------ 录制 ------------------------------ */

  // 用 CDP 的 screencast 抓帧：只在画面变化时出帧，比逐帧截图快且天然去掉静止段
  const frames = [];
  const cdp = await page.target().createCDPSession();
  cdp.on('Page.screencastFrame', (f) => {
    frames.push({ buf: Buffer.from(f.data, 'base64'), ts: Date.now() });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 88,
    maxWidth: VIEW.width,
    maxHeight: VIEW.height,
    everyNthFrame: 1,
  });

  await sleep(600);
  const ball = await ballCenter(page);
  await moveCursor(page, ball.x - 70, ball.y - 50);
  await sleep(420);
  await clickAt(page, ball.x, ball.y);
  await sleep(3200);
  await smoothScroll(page, 700);
  await sleep(2200);
  await smoothScroll(page, 1150);
  await sleep(1700);
  await moveCursor(page, VIEW.width - 130, VIEW.height - 100);
  await sleep(300);

  await cdp.send('Page.stopScreencast').catch(() => {});
  await sleep(200);
  await browser.close();
  server.close();

  if (missing.size) {
    console.log('以下段落没有译文（会原样显示）：');
    for (const m of missing) console.log('  ' + JSON.stringify(m));
  }
  console.log('截图帧数:', frames.length);

  /* ------------------------------ 合成 GIF ------------------------------ */

  fs.mkdirSync(path.dirname(OUT_GIF), { recursive: true });
  if (KEEP) {
    fs.rmSync(FRAME_DIR, { recursive: true, force: true });
    fs.mkdirSync(FRAME_DIR, { recursive: true });
    frames.forEach((f, i) => fs.writeFileSync(path.join(FRAME_DIR, String(i).padStart(4, '0') + '.jpg'), f.buf));
  }

  const gif = GIFEncoder();
  const W = VIEW.width;
  const H = VIEW.height;
  const N = W * H;
  const shifted = new Uint8Array(N);
  let prev = null;
  let pending = 0;
  let written = 0;

  for (let i = 0; i < frames.length; i++) {
    const raw = jpeg.decode(frames[i].buf, { useTArray: true });
    const rgba = raw.data;
    const nextTs = frames[i + 1] ? frames[i + 1].ts : frames[i].ts + 60;
    const delay = Math.max(30, Math.min(1200, nextTs - frames[i].ts));

    if (prev) {
      // 与上一帧差异极小的像素标记为透明，只传变化的部分（GIF 体积能小好几倍）
      let changed = 0;
      for (let p = 0; p < N; p++) {
        const o = p * 4;
        if (
          Math.abs(rgba[o] - prev[o]) > DIFF_TOL ||
          Math.abs(rgba[o + 1] - prev[o + 1]) > DIFF_TOL ||
          Math.abs(rgba[o + 2] - prev[o + 2]) > DIFF_TOL
        )
          changed++;
      }
      // 几乎没变，或者距上一帧太近（限到 15fps 左右），就把时间合并到下一帧
      if (changed < N * 0.0006 || pending + delay < MIN_FRAME_MS) {
        pending += delay;
        continue;
      }
    }

    const palette = quantize(rgba, COLORS - 1, { format: 'rgb565' });
    const idx = applyPalette(rgba, palette, 'rgb565');
    for (let p = 0; p < N; p++) shifted[p] = idx[p] + 1; // 0 留给透明色

    if (prev) {
      for (let p = 0; p < N; p++) {
        const o = p * 4;
        if (
          Math.abs(rgba[o] - prev[o]) <= DIFF_TOL &&
          Math.abs(rgba[o + 1] - prev[o + 1]) <= DIFF_TOL &&
          Math.abs(rgba[o + 2] - prev[o + 2]) <= DIFF_TOL
        )
          shifted[p] = 0;
      }
    }

    gif.writeFrame(shifted, W, H, {
      palette: [[0, 0, 0]].concat(palette),
      delay: Math.min(1200, delay + pending),
      transparent: !!prev,
      transparentIndex: 0,
      dispose: 1,
    });
    pending = 0;
    prev = rgba;
    written++;
  }
  gif.finish();

  fs.writeFileSync(OUT_GIF, Buffer.from(gif.bytes()));
  const size = fs.statSync(OUT_GIF).size;
  const dur = frames.length ? Math.round((frames[frames.length - 1].ts - frames[0].ts) / 100) / 10 : 0;
  console.log(`已生成 ${OUT_GIF}  ${(size / 1024 / 1024).toFixed(2)} MB  约 ${dur}s  抓帧 ${frames.length} / 写入 ${written}  ${COLORS} 色`);
})();
