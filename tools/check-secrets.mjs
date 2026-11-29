#!/usr/bin/env node
// 密钥检查：发布前扫描会进仓库 / 会打进 bundle 的文本，防止把 key 带上去。
// 用法：node tools/check-secrets.mjs
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SKIP_DIRS = new Set(['node_modules', '.git', '.tmp', '.harness', 'dist', 'anna']);
const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.json', '.md', '.html', '.css', '.ps1', '.cmd', '.yml', '.yaml', '.txt', '.env']);

// 真正的 key 形态；占位符（sk-...、<your-key>、YOUR_KEY）不算
const PATTERNS = [
  { name: 'OpenAI/DeepSeek key', re: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'Anthropic key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'Bearer token', re: /Bearer\s+[A-Za-z0-9._-]{30,}/g },
  { name: 'private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
  { name: '明文赋值', re: /(?:api[_-]?key|secret|token)\s*[:=]\s*["'][A-Za-z0-9_-]{24,}["']/gi },
];

const files = [];
function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith('.') && ent.name !== '.env') continue;
    const full = path.join(dir, ent.name);
    const rel = path.relative(ROOT, full);
    if (SKIP_DIRS.has(rel.split(path.sep)[0])) continue;
    if (ent.isDirectory()) walk(full);
    else if (TEXT_EXT.has(path.extname(ent.name).toLowerCase()) || ent.name === 'app.json') files.push(full);
  }
}
walk(ROOT);

// 只扫 git 跟踪的 + bundle 内的（bundle 会随发布上传）
let tracked = new Set();
try {
  tracked = new Set(
    execSync('git ls-files', { cwd: ROOT, encoding: 'utf8' })
      .split(/\r?\n/)
      .filter(Boolean)
      .map((p) => path.resolve(ROOT, p))
  );
} catch {
  /* 没 git 就全扫 */
}

const scan = files.filter((f) => tracked.size === 0 || tracked.has(path.resolve(f)) || f.includes(`${path.sep}bundle${path.sep}`));
const hits = [];
for (const f of scan) {
  const text = fs.readFileSync(f, 'utf8');
  for (const { name, re } of PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      const line = text.slice(0, m.index).split(/\r?\n/).length;
      hits.push({ file: path.relative(ROOT, f), line, kind: name, sample: m[0].slice(0, 12) + '…' });
    }
  }
}

if (!hits.length) {
  console.log(`✓ 没发现密钥（扫描 ${scan.length} 个文件）`);
  process.exit(0);
}
console.error('✗ 发现疑似密钥：');
for (const h of hits) console.error(`  ${h.file}:${h.line}  ${h.kind}  ${h.sample}`);
console.error('\n发布前必须移除这些内容，并轮换已泄露的 key。');
process.exit(1);
