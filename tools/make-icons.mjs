/**
 * 生成扩展图标（无第三方依赖，直接手写 PNG）。
 *
 * 设计：圆角渐变底 + 左上柔光/右下内阴影 + 一个粗壮的白色「文」字。
 * 笔画宽度按像素下限补偿（max(size*0.082, 1.25px)），16px 工具栏图标也不发虚。
 * 8x 超采样后降采样，边缘抗锯齿。
 *
 * 用法:
 *   node tools/make-icons.mjs            生成 icons/16|32|48|128.png
 *   node tools/make-icons.mjs --preview  额外打印 ASCII 预览，检查小尺寸辨识度
 */
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.join(process.cwd(), 'icons');

/* ------------------------------------------------------------------ PNG 编码 */

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ------------------------------------------------------------------- 绘制 */

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;

/** 点到线段的距离 */
function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let t = l2 === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// 「文」的四笔（归一化 0..1）：点、横、撇、捺
// 撇/捺在横下方不远处交叉（交点 ≈ 0.5, 0.53），再向两边张开，避免看成「大」或「X」
const STROKES = [
  [0.487, 0.125, 0.526, 0.23],
  [0.17, 0.355, 0.83, 0.355],
  [0.63, 0.44, 0.19, 0.9],
  [0.37, 0.44, 0.81, 0.9],
];

function renderIcon(size) {
  const SS = 8; // 超采样倍数
  const S = size * SS;
  const acc = new Float32Array(S * S * 4);

  const radius = S * 0.225;
  // 笔画半宽（超采样坐标系）：最终像素不小于 1.25px
  const halfStroke = (Math.max(size * 0.075, 1.25) / 2) * SS;

  const c0 = [88, 92, 246]; // indigo
  const c1 = [147, 51, 234]; // purple
  const hiX = S * 0.26;
  const hiY = S * 0.14;
  const hiR = S * 0.85;
  const shX = S * 0.82;
  const shY = S * 0.9;
  const shR = S * 0.75;

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      // 圆角矩形覆盖率
      const cx = Math.min(Math.max(x, radius), S - radius);
      const cy = Math.min(Math.max(y, radius), S - radius);
      const d = Math.hypot(x - cx, y - cy);
      const cover = clamp01(radius + 0.5 - d);
      if (cover <= 0) continue;

      // 对角渐变
      const t = clamp01(((x / S) * 0.45 + (y / S) * 0.55) * 1.15);
      let r = lerp(c0[0], c1[0], t);
      let g = lerp(c0[1], c1[1], t);
      let b = lerp(c0[2], c1[2], t);

      // 左上柔光
      const hi = clamp01(1 - Math.hypot(x - hiX, y - hiY) / hiR) ** 2 * 0.22;
      r = lerp(r, 255, hi);
      g = lerp(g, 255, hi);
      b = lerp(b, 255, hi);

      // 右下内阴影（做出一点厚度）
      const sh = clamp01(1 - Math.hypot(x - shX, y - shY) / shR) ** 2 * 0.14;
      r = lerp(r, 30, sh);
      g = lerp(g, 20, sh);
      b = lerp(b, 60, sh);

      // 「文」字的覆盖率
      let ink = 0;
      const gx = x / S;
      const gy = y / S;
      for (let i = 0; i < STROKES.length; i++) {
        const [x1, y1, x2, y2] = STROKES[i];
        const dd = distToSeg(gx, gy, x1, y1, x2, y2) * S;
        const a = clamp01(halfStroke + 0.5 - dd);
        if (a > ink) ink = a;
      }

      const i4 = (y * S + x) * 4;
      acc[i4] += lerp(r, 255, ink) / 255;
      acc[i4 + 1] += lerp(g, 255, ink) / 255;
      acc[i4 + 2] += lerp(b, 255, ink) / 255;
      acc[i4 + 3] += 1;
    }
  }

  // 降采样
  const n = SS * SS;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const i4 = ((y * SS + sy) * S + (x * SS + sx)) * 4;
          r += acc[i4];
          g += acc[i4 + 1];
          b += acc[i4 + 2];
          a += acc[i4 + 3];
        }
      }
      const o = (y * size + x) * 4;
      const cov = Math.min(1, a / n);
      if (cov <= 0) {
        buf[o] = buf[o + 1] = buf[o + 2] = buf[o + 3] = 0;
        continue;
      }
      // 颜色按覆盖率求和过，这里除以实际覆盖数
      buf[o] = Math.round((r / Math.max(a, 1e-6)) * 255);
      buf[o + 1] = Math.round((g / Math.max(a, 1e-6)) * 255);
      buf[o + 2] = Math.round((b / Math.max(a, 1e-6)) * 255);
      buf[o + 3] = Math.round(cov * 255);
    }
  }
  return encodePng(size, size, buf);
}

/* ------------------------------------------------------------------- 预览 */

function preview(png, size) {
  const idat = [];
  let off = 8;
  let w = 0;
  let h = 0;
  while (off < png.length) {
    const len = png.readUInt32BE(off);
    const type = png.toString('ascii', off + 4, off + 8);
    const data = png.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
    }
    if (type === 'IDAT') idat.push(data);
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const px = (x, y) => {
    const i = y * (w * 4 + 1) + 1 + x * 4;
    return [raw[i], raw[i + 1], raw[i + 2], raw[i + 3]];
  };
  let out = `\n--- ${size}px ---\n`;
  for (let y = 0; y < h; y++) {
    let line = '';
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = px(x, y);
      if (a < 40) {
        line += ' ';
        continue;
      }
      const lum = (r * 0.3 + g * 0.59 + b * 0.11) / 255;
      line += lum > 0.82 ? '#' : lum > 0.62 ? '+' : lum > 0.4 ? '.' : ':';
    }
    out += line + '\n';
  }
  return out;
}

/* ------------------------------------------------------------------- 入口 */

fs.mkdirSync(OUT, { recursive: true });
const showPreview = process.argv.includes('--preview');
const previews = [];
for (const size of [16, 32, 48, 128]) {
  const png = renderIcon(size);
  const file = path.join(OUT, size + '.png');
  fs.writeFileSync(file, png);
  console.log('wrote', file, png.length + 'B');
  if (showPreview && (size === 16 || size === 32 || size === 48)) previews.push(preview(png, size));
}
if (previews.length) console.log(previews.join(''));
