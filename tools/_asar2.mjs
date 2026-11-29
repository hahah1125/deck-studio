import fs from 'node:fs';
import path from 'node:path';
const asar = 'E:/dsh/resources/app.asar';
const fd = fs.openSync(asar, 'r');
const b16 = Buffer.alloc(16);
fs.readSync(fd, b16, 0, 16, 0);
const headerSize = b16.readUInt32LE(4);
const jsonLen = b16.readUInt32LE(12);
const jb = Buffer.alloc(jsonLen);
fs.readSync(fd, jb, 0, jsonLen, 16);
const json = JSON.parse(jb.toString('utf8'));
const base = 8 + headerSize;
const out = [];
function walk(node, prefix) {
  for (const [name, ent] of Object.entries(node.files || {})) {
    const p = prefix ? prefix + '/' + name : name;
    if (ent.files) walk(ent, p);
    else if (/\.(js|mjs|cjs)$/.test(name) && p.startsWith('dsh/') && !p.includes('node_modules/') && ent.size < 5_000_000) out.push({ p, ent });
  }
}
walk(json, '');
console.log('core matches', out.length);
for (const x of out.slice(0, 80)) console.log(x.p, x.ent.size);
const dir = 'E:/安卓app开发/deck-studio/.tmp/dshcore';
fs.mkdirSync(dir, { recursive: true });
for (const x of out) {
  const buf = Buffer.alloc(x.ent.size);
  fs.readSync(fd, buf, 0, x.ent.size, base + Number(x.ent.offset || 0));
  fs.writeFileSync(path.join(dir, x.p.replace(/[\\/]/g, '_')), buf);
}
fs.closeSync(fd);
console.log('extracted', out.length);
