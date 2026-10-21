// Zero-dependency icon generator. Run: pnpm icons (writes extension/icons/*.png)
// Draws a rounded blue-to-indigo tile with a white bookmark-like "W" mark.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = join(dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'icons');

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x + 0.5, y + 0.5, size);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Signed distance helpers (in unit square coordinates 0..1)
const sdRoundRect = (px, py, cx, cy, hw, hh, r) => {
  const dx = Math.abs(px - cx) - hw + r, dy = Math.abs(py - cy) - hh + r;
  return Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) - r;
};
const sdSegment = (px, py, ax, ay, bx, by) => {
  const vx = bx - ax, vy = by - ay, wx = px - ax, wy = py - ay;
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy)));
  return Math.hypot(wx - t * vx, wy - t * vy);
};
const coverage = (d, aa) => Math.max(0, Math.min(1, 0.5 - d / aa));

function pixel(x, y, size) {
  const u = x / size, v = y / size, aa = 1 / size;
  // background tile
  const tile = coverage(sdRoundRect(u, v, 0.5, 0.5, 0.5, 0.5, 0.22), aa);
  // vertical gradient indigo -> violet
  const t = v;
  const bg = [Math.round(10 + (88 - 10) * t), Math.round(132 + (86 - 132) * t), Math.round(255 + (214 - 255) * t)]; // #0A84FF -> #5856D6
  // "W" mark: four strokes
  const stroke = 0.085;
  const pts = [[0.24, 0.30], [0.35, 0.70], [0.50, 0.42], [0.65, 0.70], [0.76, 0.30]];
  let dW = Infinity;
  for (let i = 0; i < 4; i++) dW = Math.min(dW, sdSegment(u, v, ...pts[i], ...pts[i + 1]) - stroke / 2);
  const w = coverage(dW, aa);
  const r = Math.round(bg[0] + (255 - bg[0]) * w);
  const g = Math.round(bg[1] + (255 - bg[1]) * w);
  const b = Math.round(bg[2] + (255 - bg[2]) * w);
  return [r, g, b, Math.round(255 * tile)];
}

for (const s of [16, 32, 48, 128]) {
  writeFileSync(join(here, `icon${s}.png`), png(s, pixel));
  console.log(`icon${s}.png`);
}
