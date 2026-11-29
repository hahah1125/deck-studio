#!/usr/bin/env node
// 生成一张测试用 PNG（渐变 + 色块），不依赖任何图像库。
import fs from 'node:fs';
import zlib from 'node:zlib';

const W = 640;
const H = 360;
const raw = Buffer.alloc((W * 3 + 1) * H);
let p = 0;
for (let y = 0; y < H; y++) {
  raw[p++] = 0; // filter none
  for (let x = 0; x < W; x++) {
    const r = Math.round(40 + (x / W) * 180);
    const g = Math.round(90 + (y / H) * 120);
    const b = Math.round(200 - (x / W) * 120);
    const inBox = x > 80 && x < 240 && y > 80 && y < 240;
    raw[p++] = inBox ? 255 : r;
    raw[p++] = inBox ? 220 : g;
    raw[p++] = inBox ? 120 : b;
  }
}

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;
ihdr[9] = 2;
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw)),
  chunk('IEND', Buffer.alloc(0)),
]);

const out = process.argv[2] || '.tmp/test-image.png';
fs.mkdirSync('.tmp', { recursive: true });
fs.writeFileSync(out, png);
console.log(`${out} ${(png.length / 1024).toFixed(1)}KB ${W}x${H}`);
