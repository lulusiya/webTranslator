/**
 * 生成扩展图标（无第三方依赖，直接手写 PNG）。
 * 用法: node tools/make-icons.mjs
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
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ------------------------------------------------------------------- 绘制 */

/** 点到线段的距离 */
function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let t = l2 === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  return Math.hypot(px - cx, py - cy);
}

// 「文」字的四笔（归一化坐标，箱子内 0..1）
const STROKES = [
  [0.5, 0.1, 0.5, 0.245],
  [0.18, 0.355, 0.82, 0.355],
  [0.63, 0.45, 0.25, 0.87],
  [0.37, 0.45, 0.75, 0.87],
];

function renderIcon(size) {
  const SS = 4;
  const S = size * SS;
  const buf = Buffer.alloc(size * size * 4);
  const acc = new Float32Array(size * size * 4);

  const radius = S * 0.24;
  const pad = S * 0.2;
  const box = S - pad * 2;
  const halfW = 0.042; // 笔画半宽（归一化）
  const strokeHalfPx = halfW * box;

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      // 圆角矩形覆盖
      const cx = Math.min(Math.max(x, radius), S - radius);
      const cy = Math.min(Math.max(y, radius), S - radius);
      const d = Math.hypot(x - cx, y - cy);
      let cover = d <= radius ? 1 : Math.max(0, 1 - (d - radius));
      if (cover <= 0) continue;

      // 渐变底色
      const t = (x / S) * 0.5 + (y / S) * 0.5;
      const r = Math.round(59 + (139 - 59) * t);
      const g = Math.round(130 + (92 - 130) * t);
      const b = Math.round(246 + (246 - 246) * t);

      // 「文」字覆盖度
      const gx = (x - pad) / box;
      const gy = (y - pad) / box;
      let ink = 0;
      for (const [x1, y1, x2, y2] of STROKES) {
        const dd = distToSeg(gx, gy, x1, y1, x2, y2) * box;
        const a = Math.max(0, Math.min(1, strokeHalfPx + 0.5 - dd));
        if (a > ink) ink = a;
      }

      // 白字叠加
      const fr = (r * (1 - ink) + 255 * ink) / 255;
      const fg = (g * (1 - ink) + 255 * ink) / 255;
      const fb = (b * (1 - ink) + 255 * ink) / 255;

      const i = (Math.floor(y / SS) * size + Math.floor(x / SS)) * 4;
      acc[i] += fr * cover;
      acc[i + 1] += fg * cover;
      acc[i + 2] += fb * cover;
      acc[i + 3] += cover;
    }
  }

  const n = SS * SS;
  for (let i = 0; i < size * size; i++) {
    const a = acc[i * 4 + 3] / n;
    buf[i * 4] = Math.round((acc[i * 4] / n / Math.max(a, 1e-6)) * 255);
    buf[i * 4 + 1] = Math.round((acc[i * 4 + 1] / n / Math.max(a, 1e-6)) * 255);
    buf[i * 4 + 2] = Math.round((acc[i * 4 + 2] / n / Math.max(a, 1e-6)) * 255);
    buf[i * 4 + 3] = Math.round(a * 255);
  }
  return encodePng(size, size, buf);
}

fs.mkdirSync(OUT, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const png = renderIcon(size);
  const file = path.join(OUT, `${size}.png`);
  fs.writeFileSync(file, png);
  console.log('wrote', file, png.length + 'B');
}
