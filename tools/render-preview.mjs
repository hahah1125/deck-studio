// 生成版式预览页（截图验收用）：三套主题 × 五种版式，全部走 layouts.js。
// 用法：node tools/render-preview.mjs [out.html]
import fs from 'node:fs';
import path from 'node:path';
import { renderDeckHTML } from '../bundle/core/render-html.js';

const pages = [
  { layoutHint: 'hero', title: '珠海航展 2026：从"看飞机"到"看体系"', lead: '六页看懂这届航展真正的变化' },
  {
    layoutHint: 'text-only',
    title: '三个关键判断',
    lead: '规模创纪录，但真正的变化在"体系"',
    bullets: ['参展企业 1200+ 家，境外展商占 35%', '静态展示 12 万㎡，每天 3 场飞行表演', '首设"无人系统"独立展区'],
  },
  {
    layoutHint: 'left-image',
    title: '亮点装备',
    lead: '重点不是新机型，是有人/无人协同',
    bullets: ['歼-35A 首次公开静态展示', '攻击-11 与歼-20 编队飞行', '无人僚机概念实物首秀'],
    media: [{ caption: '歼-35A 静态展示 · 横版', ratio: '16:9' }],
  },
  {
    layoutHint: 'right-image',
    title: '飞行表演',
    lead: '三个动作决定这届的观感',
    bullets: ['歼-20 大迎角通场', '直-20 编队低空通场', '无人机编队灯光秀'],
    media: [{ caption: '歼-20 起飞瞬间 · 竖构图', ratio: '16:9' }],
  },
  {
    layoutHint: 'two-col',
    title: '两种做法',
    lead: '一次生成到底，还是结构先行',
    bullets: ['上手快', '风格会漂', '改一页要重来', '先对齐再细化', '风格锁在版式里', '局部可重算'],
  },
  {
    layoutHint: 'text-only',
    title: '接下来九十天',
    lead: '三件事，按顺序推进',
    bullets: ['打通导入导出', '把看板做成默认视图', '接入平台并发布'],
  },
];

const themes = ['biz', 'minimal', 'warm'];
const out = process.argv[2] || path.join(process.cwd(), '.tmp', 'preview.html');

const head = `<!doctype html><meta charset="utf-8"><style>
  body{margin:0;background:#0b0d12;color:#e6e7ee;font:14px system-ui,"Microsoft YaHei"}
  h2{margin:24px 24px 0;font-size:14px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:#a6a8b5}
</style>`;

const body = themes.map((t) => `<h2>${t}</h2>${renderDeckHTML(pages, t)}`).join('');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, head + body, 'utf8');
console.log(`wrote ${out}`);
