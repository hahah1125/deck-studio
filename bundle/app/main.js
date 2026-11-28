// 看板骨架：核心（session）→ 渲染（board / rail）。交互在这一版只做选中与跳转。
import { createSession, applyOp, snapshot } from '../core/session.js';
import { renderBoard } from './board.js';
import { renderOutline, renderThumbs } from './rail.js';
import { esc } from './util.js';

const DEMO = [
  { title: '珠海航展 2026：从"看飞机"到"看体系"', lead: '六页看懂这届航展真正的变化', layoutHint: 'hero' },
  { title: '一页看懂', lead: '规模创纪录，但真正的变化在"体系"', layoutHint: 'text-only' },
  { title: '亮点装备', lead: '重点不是新机型，是有人/无人协同', layoutHint: 'left-image' },
  { title: '飞行表演', lead: '三个动作决定这届的观感', layoutHint: 'right-image' },
  { title: '两种做法', lead: '一次生成到底，还是结构先行', layoutHint: 'two-col' },
  { title: '接下来九十天', lead: '三件事，按顺序推进', layoutHint: 'text-only' },
];

const CONTENT = [
  {},
  { bullets: ['参展企业 1200+ 家，境外展商占 35%', '静态展示 12 万㎡，每天 3 场飞行表演', '首设"无人系统"独立展区'], notes: '数字只讲三个，别念表' },
  { bullets: ['歼-35A 首次公开静态展示', '攻击-11 与歼-20 编队飞行', '无人僚机概念实物首秀'], media: [{ caption: '歼-35A 静态展示 · 横版', ratio: '16:9' }] },
  { bullets: ['歼-20 大迎角通场', '直-20 编队低空通场', '无人机编队灯光秀'], media: [{ caption: '歼-20 起飞瞬间', ratio: '16:9' }] },
  { bullets: ['上手快', '风格会漂', '改一页要重来', '先对齐再细化', '风格锁在版式里', '局部可重算'] },
  { bullets: ['打通导入导出', '把看板做成默认视图', '接入平台并发布'] },
];

function buildDemo() {
  const s = createSession({ title: '珠海航展 2026', brief: { scene: 'report', pages: 6 } });
  applyOp(s, { type: 'set_outline', pages: DEMO }, { actor: 'agent' });
  CONTENT.forEach((c, i) => {
    if (c.bullets || c.media) applyOp(s, { type: 'fill_page', pageIndex: i, ...c }, { actor: 'agent' });
  });
  return s;
}

const state = { session: buildDemo(), active: 0 };

const app = document.getElementById('app');
app.innerHTML = `
  <header class="topbar">
    <div class="brand"><span class="spark">◆</span> Deck Studio <span class="badge">v0.0.2</span></div>
    <div class="title">${esc(state.session.title)}</div>
    <div class="actions">
      <div class="modes" role="group" aria-label="生成模式">
        <button class="is-on" data-mode="one-shot">一步生成</button>
        <button data-mode="step">一步步来</button>
      </div>
      <button class="ghost" id="export">导出 .pptx</button>
    </div>
  </header>
  <main>
    <aside class="rail">
      <section class="outline-wrap">
        <h2>大纲 <span class="count">${state.session.pages.length} 页</span></h2>
        <ol id="outline" class="outline"></ol>
      </section>
      <section class="thumbs-wrap">
        <h2>页面 <span class="count">${esc(state.session.theme)}</span></h2>
        <div id="thumbs" class="thumbs"></div>
      </section>
    </aside>
    <section class="board-wrap">
      <div id="board" class="board"></div>
    </section>
    <aside class="chat">
      <div class="chat-log" id="chatLog"></div>
      <div class="composer"><textarea id="input" rows="1" placeholder="说说你想怎么改…"></textarea><button class="primary">发送</button></div>
    </aside>
  </main>
`;

const outlineEl = document.getElementById('outline');
const thumbsEl = document.getElementById('thumbs');
const boardEl = document.getElementById('board');

function render() {
  const deck = snapshot(state.session);
  renderOutline(outlineEl, deck, state.active);
  renderThumbs(thumbsEl, deck, state.active, deck.theme);
  renderBoard(boardEl, deck, state.active);
}

function setActive(i) {
  state.active = Math.max(0, Math.min(i, state.session.pages.length - 1));
  render();
}

outlineEl.addEventListener('click', (e) => {
  const row = e.target.closest('.orow');
  if (row) setActive(Number(row.dataset.index));
});
thumbsEl.addEventListener('click', (e) => {
  const t = e.target.closest('.thumb');
  if (t) setActive(Number(t.dataset.index));
});
document.getElementById('export').addEventListener('click', () => {
  document.getElementById('chatLog').insertAdjacentHTML(
    'beforeend',
    '<div class="msg note">导出还没接（M5），先看板与幻灯片。</div>'
  );
});

document.getElementById('chatLog').innerHTML =
  '<div class="msg bot">你好，我是 Deck Studio。\n这份是演示数据：左栏大纲常驻，中间看板一屏看全，右边说话改稿。</div>';

render();
