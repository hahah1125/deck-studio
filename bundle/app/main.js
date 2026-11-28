// Deck Studio bundle：看板 / 幻灯片两种视图，全部写操作走 core 的 applyOp。
import { createSession, applyOp, undo, redo, snapshot } from '../core/session.js';
import { renderSlideHTML } from '../core/render-html.js';
import { mountBoard } from './board.js';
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
  {
    bullets: ['参展企业 1200+ 家，境外展商占 35%', '静态展示 12 万㎡，每天 3 场飞行表演', '首设"无人系统"独立展区'],
    notes: '数字只讲三个，别念表',
  },
  {
    bullets: ['歼-35A 首次公开静态展示', '攻击-11 与歼-20 编队飞行', '无人僚机概念实物首秀'],
    media: [{ caption: '歼-35A 静态展示 · 横版', ratio: '16:9' }],
  },
  {
    bullets: ['歼-20 大迎角通场', '直-20 编队低空通场', '无人机编队灯光秀'],
    media: [{ caption: '歼-20 起飞瞬间', ratio: '16:9' }],
  },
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

const PREF_KEY = 'ds.ui.v1';
const prefs = (() => {
  try {
    return JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
  } catch {
    return {};
  }
})();
const params = new URLSearchParams(location.search);
const savePrefs = () => {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify({ view: state.view, mode: state.mode }));
  } catch {
    /* 忽略 */
  }
};

const state = {
  session: buildDemo(),
  active: Number(params.get('p') ?? prefs.active ?? 0),
  view: params.get('view') || (prefs.view === 'slides' ? 'slides' : 'board'),
  mode: params.get('mode') || (prefs.mode === 'step' ? 'step' : 'one-shot'),
  editing: false,
};

const app = document.getElementById('app');
app.innerHTML = `
  <header class="topbar">
    <div class="brand"><span class="spark">◆</span> Deck Studio <span class="badge">v0.0.3</span></div>
    <div class="title">${esc(state.session.title)}</div>
    <div class="actions">
      <div class="seg" id="viewSeg" role="group" aria-label="视图">
        <button data-view="board" class="is-on">看板</button>
        <button data-view="slides">幻灯片</button>
      </div>
      <div class="seg" id="modeSeg" role="group" aria-label="生成模式">
        <button data-mode="one-shot" class="is-on">一步生成</button>
        <button data-mode="step">一步步来</button>
      </div>
      <button class="ghost" id="undoBtn" title="撤销 Ctrl+Z">撤销</button>
      <button class="ghost" id="exportBtn">导出 .pptx</button>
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
    <section class="board-wrap" id="boardWrap"></section>
    <aside class="chat">
      <div class="chat-log" id="chatLog"></div>
      <div class="composer"><textarea id="input" rows="1" placeholder="说说你想怎么改…"></textarea><button class="primary">发送</button></div>
    </aside>
  </main>
`;

const outlineEl = document.getElementById('outline');
const thumbsEl = document.getElementById('thumbs');
const boardWrap = document.getElementById('boardWrap');

/* ---------- actions ---------- */
const actions = {
  select(i) {
    state.active = Math.max(0, Math.min(i, state.session.pages.length - 1));
    render();
  },
  updateBlock(pageIndex, block, value) {
    try {
      applyOp(state.session, { type: 'update_block', pageIndex, block, value }, { actor: 'user' });
      render();
    } catch (e) {
      console.warn('编辑被拒绝:', e.message);
      render();
    }
  },
  reorder(from, to) {
    try {
      applyOp(state.session, { type: 'reorder', from, to }, { actor: 'user' });
      state.active = to;
      render();
    } catch (e) {
      console.warn('排序失败:', e.message);
    }
  },
  doUndo() {
    undo(state.session, { actor: 'user' });
    render();
  },
  doRedo() {
    redo(state.session, { actor: 'user' });
    render();
  },
};

/* ---------- 渲染 ---------- */
function render() {
  const deck = snapshot(state.session);
  state.active = Math.min(state.active, deck.pages.length - 1);
  renderOutline(outlineEl, deck, state.active);
  renderThumbs(thumbsEl, deck, state.active, deck.theme);

  if (state.view === 'slides') renderSlides(deck);
  else mountBoard(boardWrap, deck, state.active, actions);

  document.querySelectorAll('#viewSeg button').forEach((b) => b.classList.toggle('is-on', b.dataset.view === state.view));
  document.querySelectorAll('#modeSeg button').forEach((b) => b.classList.toggle('is-on', b.dataset.mode === state.mode));
}

function renderSlides(deck) {
  const page = deck.pages[state.active];
  if (!page) {
    boardWrap.innerHTML = '<div class="empty">还没有页面</div>';
    return;
  }
  boardWrap.innerHTML = `
    <div class="slides">
      <div class="slide-fit"></div>
      <div class="slides-nav">
        <button class="ghost" data-nav="-1" ${state.active === 0 ? 'disabled' : ''}>←</button>
        <span>${state.active + 1} / ${deck.pages.length}</span>
        <button class="ghost" data-nav="1" ${state.active === deck.pages.length - 1 ? 'disabled' : ''}>→</button>
      </div>
    </div>`;
  const fit = boardWrap.querySelector('.slide-fit');
  const draw = () => {
    const w = fit.clientWidth - 24;
    const h = fit.clientHeight - 16;
    const k = Math.max(0.2, Math.min(w / 1280, h / 720));
    fit.innerHTML = `<div class="slide-holder" style="width:${1280 * k}px;height:${720 * k}px">${renderSlideHTML(
      page,
      deck.theme,
      { scale: k }
    )}</div>`;
  };
  requestAnimationFrame(draw);
  new ResizeObserver(draw).observe(fit);
  boardWrap.querySelectorAll('[data-nav]').forEach((b) => {
    b.onclick = () => actions.select(state.active + Number(b.dataset.nav));
  });
}

/* ---------- 事件 ---------- */
outlineEl.addEventListener('click', (e) => {
  const row = e.target.closest('.orow');
  if (row) actions.select(Number(row.dataset.index));
});
thumbsEl.addEventListener('click', (e) => {
  const t = e.target.closest('.thumb');
  if (t) actions.select(Number(t.dataset.index));
});

document.getElementById('viewSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.view = b.dataset.view;
  savePrefs();
  render();
});
document.getElementById('modeSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.mode = b.dataset.mode;
  savePrefs();
  render();
});
document.getElementById('undoBtn').addEventListener('click', () => actions.doUndo());
document.getElementById('exportBtn').addEventListener('click', () => {
  document
    .getElementById('chatLog')
    .insertAdjacentHTML('beforeend', '<div class="msg note">导出还没接（M5）。</div>');
});

window.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    e.shiftKey ? actions.doRedo() : actions.doUndo();
    return;
  }
  if (!mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    const target = e.target;
    if (target && (target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) return;
    actions.select(state.active + (e.key === 'ArrowRight' ? 1 : -1));
  }
});

document.getElementById('chatLog').innerHTML =
  '<div class="msg bot">你好，我是 Deck Studio。\n双击卡片上的文字就能直接改；拖动卡片顶部可以排序；Ctrl+Z 撤销。</div>';

render();
