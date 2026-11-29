import fs from 'node:fs';
const asar = 'E:/dsh/resources/app.asar';
const fd = fs.openSync(asar, 'r');
const b16 = Buffer.alloc(16);
fs.readSync(fd, b16, 0, 16, 0);
const jsonLen = b16.readUInt32LE(12);
const jb = Buffer.alloc(jsonLen);
fs.readSync(fd, jb, 0, jsonLen, 16);
const json = JSON.parse(jb.toString('utf8'));
const all = [];
function walk(node, prefix) {
  for (const [name, ent] of Object.entries(node.files || {})) {
    const p = prefix ? prefix + '/' + name : name;
    if (ent.files) walk(ent, p);
    else if (/\.(js|mjs|cjs)$/.test(name) && !p.includes('node_modules/')) all.push([p, ent.size]);
  }
}
walk(json, '');
console.log('js files not node_modules:', all.length);
for (const [p, s] of all.slice(0, 120)) console.log(s, p);
