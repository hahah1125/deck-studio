// Deck Studio bundle：看板 / 幻灯片两种视图；所有写操作走 core 的 applyOp。
// 平台差异收敛在 platform.js（llm / storage / files / window）。
import { createSession, applyOp, undo, redo, snapshot, beginTransaction, commitTransaction, saveVersion, restoreVersion } from '../core/session.js';
import { renderSlideHTML } from '../core/render-html.js';
import { readPptxBuffer, toPages } from '../core/pptx.js';
import { paintBoard, beginEdit } from './board.js';
import { paintOutline, paintThumbs, paintWorkspaces, paintProjects, paintFiles } from './rail.js';
import { createClient } from './llm.js';
import { generateOutline, fillPages, createToken, revisePage } from './pipeline.js';
import { downloadPresentation } from './export.js';
import { pageToDataURL, compressImage, compressDataUrl } from './canvas-render.js';
import { detectPlatform } from './platform.js';
import { loadLibrary, loadDeck, saveDeck, loadChat, saveChat, loadWorkspaces, saveWorkspaces, removeDeck, loadExports, addExport } from './storage.js';
import { chatOnce } from './chat.js';
import { chatWithTools } from './chat-tools.js';
import { localRoute } from './router.js';
import { runAgentLoop } from './agent.js';
import { reviewPage } from './vision.js';
import { esc } from './util.js';
import { LIMITS } from '../core/schema.js';
import { filesFromSession, fileTree, projectSize } from '../core/project.js';
import { materialize, blockId, withChartBottom } from '../core/blocks.js';

/* ---------- 演示数据（首次启动用） ---------- */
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

/* ---------- 偏好与参数 ---------- */
const PREF_KEY = 'ds.ui.v1';
const params = new URLSearchParams(location.search);
const prefs = (() => {
  try {
    return JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
  } catch {
    return {};
  }
})();
const savePrefs = () => {
  try {
    localStorage.setItem(
      PREF_KEY,
      JSON.stringify({ view: state.view, mode: state.mode, railCollapsed: state.railCollapsed, activeWs: state.activeWs })
    );
  } catch {
    /* 忽略 */
  }
};

/* ---------- 平台与状态 ---------- */
const platform = await detectPlatform();
globalThis.__dsPlatform = platform.kind;

const state = {
  session: null,
  library: [],
  active: Number(params.get('p') ?? prefs.active ?? 0),
  view: params.get('view') || (prefs.view === 'slides' ? 'slides' : 'board'),
  mode: params.get('mode') || (prefs.mode === 'step' ? 'step' : 'one-shot'),
  railCollapsed: params.get('rail') === 'min' ? true : Boolean(prefs.railCollapsed),
  busy: false,
  agentRunning: false,
  steerQueue: [],
  token: null,
  messages: [],
  workspaces: [],
  activeWs: null,
  exports: [],
  files: {},
  chatOpen: false,
  chatUnread: false,
  client: createClient(platform),
};

async function boot() {
  if (params.get('fresh')) {
    try {
      localStorage.clear();
    } catch {
      /* 忽略 */
    }
    // prefs 是在清空前读的，这里把 UI 状态也重置回默认（但保留显式 URL 参数）
    state.view = params.get('view') || 'board';
    state.mode = params.get('mode') || 'one-shot';
    state.railCollapsed = params.get('rail') === 'min';
  }
  state.library = await loadLibrary();
  const wantId = params.get('d') || state.library[0]?.id;
  const loaded = wantId ? await loadDeck(wantId) : null;

  if (loaded && loaded.pages) {
    state.session = loaded;
    state.messages = await loadChat(loaded.id);
  } else {
    const demo = buildDemo();
    state.session = demo;
    await saveDeck(demo);
    state.library = await loadLibrary();
  }

  state.exports = await loadExports();
  state.workspaces = await loadWorkspaces();
  state.activeWs = params.get('ws') || prefs.activeWs || state.workspaces[0].id;
  if (!state.workspaces.some((w) => w.id === state.activeWs)) state.activeWs = state.workspaces[0].id;
  reconcileWorkspaces();
  ensureDeckInWorkspace(state.session.id);
  state.files = filesFromSession(state.session, { exports: state.exports });
}

/** 当前工作区的稿子（顶部下拉与「工程」列表共用同一来源） */
function currentWorkspaceDecks() {
  const ws = state.workspaces.find((w) => w.id === state.activeWs);
  const ids = ws ? ws.decks || [] : [];
  const decks = ids.map((id) => state.library.find((d) => d.id === id)).filter(Boolean);
  // 当前稿兜底：万一还没挂进工作区，也要出现在列表里
  if (state.session && !decks.some((d) => d.id === state.session.id)) {
    const cur = state.library.find((d) => d.id === state.session.id);
    if (cur) decks.unshift(cur);
  }
  return decks;
}

/** 修复历史数据：库里没挂到任何工作区的稿子补挂；工作区里已删除的 id 摘掉 */
function reconcileWorkspaces() {
  if (!state.workspaces.length) {
    state.workspaces = [{ id: `ws_${Date.now().toString(36)}`, name: '我的项目', decks: [] }];
  }
  const ids = new Set(state.library.map((d) => d.id));
  let changed = false;
  for (const w of state.workspaces) {
    const before = (w.decks || []).length;
    w.decks = (w.decks || []).filter((id) => ids.has(id));
    if (w.decks.length !== before) changed = true;
  }
  const covered = new Set(state.workspaces.flatMap((w) => w.decks));
  for (const d of state.library) {
    if (!covered.has(d.id)) {
      state.workspaces[0].decks.push(d.id);
      covered.add(d.id);
      changed = true;
    }
  }
  if (changed) saveWorkspaces(state.workspaces).catch(() => {});
}

/** 把稿子挂到当前工作区（并从其它工作区摘掉） */
function ensureDeckInWorkspace(deckId, wsId = state.activeWs) {
  let changed = false;
  for (const w of state.workspaces) {
    w.decks = w.decks || [];
    const has = w.decks.includes(deckId);
    if (w.id === wsId && !has) {
      w.decks = [...w.decks, deckId];
      changed = true;
    } else if (w.id !== wsId && has) {
      w.decks = w.decks.filter((d) => d !== deckId);
      changed = true;
    }
  }
  if (changed) saveWorkspaces(state.workspaces).catch(() => {});
}

await boot();
globalThis.__dsState = state;

/* ---------- 落盘（同步更新缓存，异步写存储） ---------- */
function persist() {
  const s = state.session;
  const entry = { id: s.id, title: s.title, theme: s.theme, pages: s.pages.length, updatedAt: Date.now() };
  const lib = state.library.slice();
  const i = lib.findIndex((d) => d.id === s.id);
  if (i >= 0) lib[i] = entry;
  else lib.unshift(entry);
  state.library = lib;
  ensureDeckInWorkspace(s.id);
  state.files = filesFromSession(s, { exports: state.exports });
  const size = projectSize(state.files);
  if (size > 220_000 && !state.warnedSize) {
    state.warnedSize = true;
    chatNote(`工程已 ${Math.round(size / 1024)}KB，接近 Anna 单值 256KB 上限；建议少放图或降低图片质量。`, {
      persist: false,
    });
  }
  const saveEl = document.getElementById('saveState');
  if (saveEl) {
    saveEl.textContent = '保存中…';
    saveEl.classList.remove('is-saved');
  }
  saveDeck(s, { exports: state.exports })
    .then(() => {
      const el = document.getElementById('saveState');
      if (!el) return;
      el.textContent = `已保存 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
      el.classList.add('is-saved');
    })
    .catch(() => {});
}

/* ---------- 外壳 ---------- */
const app = document.getElementById('app');
app.innerHTML = `
  <header class="topbar">
    <div class="brand"><span class="spark">◆</span> Deck Studio <span class="badge">v0.0.61</span></div>
    <select id="deckSel" class="deck-select" title="切换演示稿"></select>
    <div class="title">${esc(state.session.title)}</div>
    <span id="saveState" class="save-state"></span>
    <div class="actions">
      <div class="themes" id="themeSeg" title="主题">
        <button class="sw biz" data-theme="biz" title="商务深蓝"></button>
        <button class="sw minimal" data-theme="minimal" title="极简"></button>
        <button class="sw warm" data-theme="warm" title="暖色"></button>
      </div>
      <div class="seg" id="viewSeg" role="group" aria-label="视图">
        <button data-view="board" class="is-on">看板</button>
        <button data-view="slides">幻灯片</button>
      </div>
      <div class="seg" id="modeSeg" role="group" aria-label="生成模式">
        <button data-mode="one-shot" class="is-on">一步生成</button>
        <button data-mode="step">一步步来</button>
      </div>
      <button class="ghost" id="undoBtn" title="撤销 Ctrl+Z">撤销</button>
      <button class="ghost" id="versionsBtn" title="保存版本 / 回滚">版本</button>
      <button class="ghost" id="importBtn" title="导入 .pptx（只导文字）">导入</button>
      <button class="ghost" id="assetsBtn" title="导入图片素材（可多选）">图片</button>
      <button class="ghost" id="exportBtn">导出 .pptx</button>
    </div>
  </header>

  <div class="versions-pop" id="versionsPop" hidden>
    <div class="vp-head">
      <span>版本快照</span>
      <button class="ghost" id="saveVersionBtn">保存当前版本</button>
    </div>
    <ul id="versionList" class="vp-list"></ul>
    <p class="vp-hint">每次保存会在工程里生成 versions/*.json；最多保留 5 个。</p>
  </div>
  <main>
    <aside class="rail">
      <div class="rail-head"><button id="railBtn" class="rail-toggle" title="收起 / 展开左栏">⟨</button></div>
      <section class="ws-wrap">
        <h2><span class="label">工作区</span><button id="addWsBtn" class="rail-add" title="新建工作区">＋</button></h2>
        <ul id="wsList" class="ws-list"></ul>
      </section>
      <section class="proj-wrap">
        <h2><span class="label">工程</span><button id="addProjBtn" class="rail-add" title="新建工程">＋</button></h2>
        <ul id="projList" class="proj-list tree"></ul>
      </section>
      <section class="proj-wrap files-wrap" hidden aria-hidden="true">
        <h2><span class="label">文件</span><button id="addPageBtn" class="rail-add" title="新建一页">＋</button></h2>
        <ul id="fileList" class="file-list tree"></ul>
      </section>
      <section class="outline-wrap">
        <h2><span class="label">大纲</span> <span class="count">${state.session.pages.length} 页</span></h2>
        <ol id="outline" class="outline"></ol>
      </section>
    </aside>

    <section class="stage">
      <div class="board-wrap" id="boardWrap"></div>
      <div class="composer-wrap">
        <div class="composer chat-entry">
          <span class="chat-entry-label">对话</span>
          <textarea id="input" rows="1" readonly placeholder="和 AI 说…（点击打开对话）"></textarea>
          <button class="primary">展开</button>
        </div>
      </div>

      <button id="chatDock" class="chat-dock" title="打开对话（Ctrl+J）">
        <span>对 话</span><i class="dot" hidden></i>
      </button>

      <div class="chat-overlay" id="chatOverlay" hidden>
        <div class="chat-panel" role="dialog" aria-label="对话">
          <header class="chat-panel-head">
            <span class="chat-panel-title">对话</span>
            <button class="ghost" id="chatClose" title="收起（Esc）">收起</button>
          </header>
          <div class="chat-log" id="chatLogOverlay"></div>
          <div class="composer">
            <textarea id="inputOverlay" rows="1" placeholder="和 AI 说：第 3 页改成对比 / 整份稿补备注…"></textarea>
            <button class="primary">发送</button>
          </div>
        </div>
      </div>
    </section>

    <aside class="side">
      <section class="pages-wrap">
        <h2><span class="label">页面</span> <span class="count pages-count">${state.session.pages.length} 页</span></h2>
        <div id="thumbs" class="thumbs"></div>
      </section>
      <!-- 对话只保留在覆盖层；这里只是隐藏镜像，供旧逻辑/测试读写，不占版面 -->
      <div class="chat-log" id="chatLog" hidden aria-hidden="true"></div>
    </aside>
  </main>
  <div id="ctxMenu" class="ctx-menu" hidden></div>
  <div id="bgMenu" class="ctx-menu" hidden></div>

  <div id="imgSearch" class="modal" hidden>
    <div class="modal-panel">
      <header class="modal-head">
        <span>联网找图</span>
        <select id="imgSearchMode">
          <option value="image">插入本页</option>
          <option value="background">设为背景</option>
        </select>
        <button class="ghost" id="imgSearchClose">关闭</button>
      </header>
      <div class="search-row">
        <input id="imgSearchInput" placeholder="搜索图片，例如：珠海航展 战斗机" />
        <button class="primary" id="imgSearchGo">搜索</button>
      </div>
      <div class="search-row url-row">
        <input id="imgUrlInput" placeholder="或粘贴图片直链：https://…/a.jpg" />
        <button class="ghost" id="imgUrlUse">用链接</button>
      </div>
      <div id="imgSearchResults" class="search-results"></div>
      <p class="search-hint">图片来自 Openverse / Wikimedia Commons；使用前请确认授权（版权）。</p>
    </div>
  </div>

  <div id="chartModal" class="modal" hidden>
    <div class="modal-panel chart-panel">
      <header class="modal-head">
        <span>插入图表</span>
        <button class="ghost" id="chartClose">关闭</button>
      </header>
      <div class="chart-form">
        <label>类型
          <select id="chartType">
            <option value="bar">柱状图</option>
            <option value="line">折线图</option>
          </select>
        </label>
        <label>标题<input id="chartTitle" placeholder="可选，例如：季度出货量（万台）" /></label>
        <label>标签（逗号分隔）<input id="chartLabels" placeholder="Q1,Q2,Q3,Q4" /></label>
        <label>数值（逗号分隔）<input id="chartValues" placeholder="12,18,25,31" /></label>
        <p class="search-hint">2~12 组数据；标签和数值数量必须一致。</p>
        <button class="primary" id="chartAdd">插入图表</button>
      </div>
    </div>
  </div>
`;

const outlineEl = document.getElementById('outline');
const thumbsEl = document.getElementById('thumbs');
const boardWrap = document.getElementById('boardWrap');
const chatLog = () => document.getElementById('chatLog');

const chatEls = () =>
  [document.getElementById('chatLog'), document.getElementById('chatLogOverlay')].filter(Boolean);

const pushMsg = (role, text, opts = {}) => {
  const nodes = [];
  for (const box of chatEls()) {
    const node = document.createElement('div');
    node.className = `msg ${role}`;
    node.textContent = text;
    box.append(node);
    box.scrollTop = box.scrollHeight;
    nodes.push(node);
  }
  if (opts.persist !== false) {
    state.messages.push({ role, text, ts: Date.now() });
    if (opts.save !== false) saveChat(state.session.id, state.messages).catch(() => {});
  }
  if (!state.chatOpen && role !== 'user') setChatUnread(true);

  // 两处镜像：返回一个句柄，改文字/加类/删除会同时作用到两份
  return {
    get textContent() {
      return nodes[0] ? nodes[0].textContent : '';
    },
    set textContent(v) {
      for (const n of nodes) n.textContent = v;
    },
    remove() {
      for (const n of nodes) n.remove();
    },
    classList: {
      add: (c) => nodes.forEach((n) => n.classList.add(c)),
      remove: (c) => nodes.forEach((n) => n.classList.remove(c)),
      contains: (c) => nodes.some((n) => n.classList.contains(c)),
    },
  };
};
const chatNote = (text, opts = {}) => pushMsg('note', text, opts);

/** 两步确认：点一次变"确认?"，3 秒内再点才执行 */
function twoStep(btn, fn) {
  if (btn.dataset.confirm === '1') {
    delete btn.dataset.confirm;
    btn.textContent = '✕';
    fn();
    return;
  }
  btn.dataset.confirm = '1';
  const prev = btn.textContent;
  btn.textContent = '确认?';
  setTimeout(() => {
    if (btn.isConnected && btn.dataset.confirm === '1') {
      delete btn.dataset.confirm;
      btn.textContent = prev;
    }
  }, 3000);
}

/** 按持久化的消息重建聊天区（切稿/刷新时用） */
function renderChat() {
  for (const box of chatEls()) box.innerHTML = '';
  if (!state.messages.length) {
    const welcome =
      '你好，我是 Deck Studio。说一句主题，我出一份稿；之后可以直接说"第 3 页改成对比"，我只改那一页，不会新建。';
    for (const box of chatEls()) {
      const el = document.createElement('div');
      el.className = 'msg assistant';
      el.textContent = welcome;
      box.append(el);
    }
    return;
  }
  for (const m of state.messages) {
    for (const box of chatEls()) {
      const el = document.createElement('div');
      el.className = `msg ${m.role}`;
      el.textContent = m.text;
      box.append(el);
    }
  }
  for (const box of chatEls()) box.scrollTop = box.scrollHeight;
}

/* ---------- 对话层：盖住画布，可随时召唤 ---------- */
function setChatUnread(on) {
  state.chatUnread = on;
  const dot = document.querySelector('#chatDock .dot');
  if (dot) dot.hidden = !on;
}

function openChat() {
  if (state.chatOpen) return;
  state.chatOpen = true;
  document.getElementById('chatOverlay').hidden = false;
  document.getElementById('chatDock').hidden = true;
  setChatUnread(false);
  const base = document.getElementById('input');
  const over = document.getElementById('inputOverlay');
  over.value = base.value;
  over.focus();
}

function closeChat() {
  if (!state.chatOpen) return;
  state.chatOpen = false;
  document.getElementById('chatOverlay').hidden = true;
  document.getElementById('chatDock').hidden = false;
  const base = document.getElementById('input');
  const over = document.getElementById('inputOverlay');
  base.value = over.value;
  // 不把焦点交回底部输入框：否则会立刻再次触发"点输入框打开对话"
  base.blur();
}

function toggleChat() {
  state.chatOpen ? closeChat() : openChat();
}

/* ---------- actions ---------- */
const actions = {
  select(i) {
    const next = Math.max(0, Math.min(i, state.session.pages.length - 1));
    if (next === state.active) return; // 同一页不再重渲染，避免双击时节点被替换
    state.active = next;
    render();
  },
  updateBlock(pageIndex, block, value) {
    try {
      const page = state.session.pages[pageIndex];
      if (!page) return;
      // 值没变就不写历史（双击编辑的重复提交会污染撤销栈）
      if (JSON.stringify(page[block]) === JSON.stringify(value)) {
        render();
        return;
      }
      applyOp(state.session, { type: 'update_block', pageIndex, block, value }, { actor: 'user' });
      persist();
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
      persist();
      render();
    } catch (e) {
      console.warn('排序失败:', e.message);
    }
  },
  doUndo() {
    cancelActiveEdit();
    undo(state.session, { actor: 'user' });
    persist();
    render();
  },
  doRedo() {
    cancelActiveEdit();
    redo(state.session, { actor: 'user' });
    persist();
    render();
  },
  duplicate(i) {
    const src = state.session.pages[i];
    if (!src) return;
    try {
      applyOp(state.session, { type: 'insert_page', at: i + 1, page: JSON.parse(JSON.stringify(src)) }, { actor: 'user' });
      state.active = i + 1;
      persist();
      render();
      chatNote(`已复制第 ${i + 1} 页。`);
    } catch (e) {
      chatNote(`复制失败：${e.message}`);
    }
  },
  remove(i) {
    if (state.session.pages.length <= 1) {
      chatNote('只剩一页了，不能删。要重做的话直接说个新主题。');
      return;
    }
    try {
      applyOp(state.session, { type: 'delete_page', pageIndex: i }, { actor: 'user' });
      state.active = Math.max(0, Math.min(i, state.session.pages.length - 1));
      persist();
      render();
      chatNote(`已删除第 ${i + 1} 页（Ctrl+Z 可撤销）。`);
    } catch (e) {
      chatNote(`删除失败：${e.message}`);
    }
  },
  setTheme(theme) {
    try {
      applyOp(state.session, { type: 'set_theme', theme }, { actor: 'user' });
      persist();
      render();
    } catch (e) {
      chatNote(`换主题失败：${e.message}`);
    }
  },
  downloadPng(i) {
    const page = snapshot(state.session).pages[i];
    if (!page) return;
    pageToDataURL(page, state.session.theme)
      .then((url) => {
        const a = document.createElement('a');
        a.href = url;
        a.download = `slide-${String(i + 1).padStart(2, '0')}.png`;
        document.body.append(a);
        a.click();
        a.remove();
        chatNote(`已导出第 ${i + 1} 页 PNG（1280×720）。`);
      })
      .catch((e) => chatNote(`导出 PNG 失败：${e.message}`));
  },
  editPage(i) {
    state.view = 'slides';
    state.active = i;
    savePrefs();
    render();
  },
  pickImage(i) {
    imageTarget = i;
    imageInput.value = '';
    imageInput.click();
  },
};

/* ---------- 渲染 ---------- */
let lastTitle = '';
function render() {
  const deck = snapshot(state.session);
  state.active = Math.max(0, Math.min(state.active, deck.pages.length - 1));

  const titleEl = document.querySelector('.topbar .title');
  if (titleEl) titleEl.textContent = deck.title;
  if (deck.title !== lastTitle) {
    lastTitle = deck.title;
    platform.window.setTitle(deck.title).catch(() => {});
  }
  const countEl = document.querySelector('.outline-wrap h2 .count');
  if (countEl) countEl.textContent = `${deck.pages.length} 页`;
  const pagesCount = document.querySelector('.pages-wrap .pages-count');
  if (pagesCount) pagesCount.textContent = `${deck.pages.length} 页`;

  const sel = document.getElementById('deckSel');
  if (sel) {
    sel.innerHTML = currentWorkspaceDecks()
      .map((d) => `<option value="${d.id}"${d.id === state.session.id ? ' selected' : ''}>${esc(d.title)}</option>`)
      .join('');
  }

  const fileEl = document.getElementById('fileList');
  if (fileEl) paintFiles(fileEl, fileTree(state.files), state.session.pages[state.active]?.id);
  const wsEl = document.getElementById('wsList');
  if (wsEl) paintWorkspaces(wsEl, state.workspaces, state.activeWs);
  const projEl = document.getElementById('projList');
  if (projEl) {
    const ws = state.workspaces.find((w) => w.id === state.activeWs);
    const decks = (ws?.decks || []).map((id) => state.library.find((d) => d.id === id)).filter(Boolean);
    paintProjects(projEl, decks, state.session.id);
  }

  const appEl = document.getElementById('app');
  if (appEl) appEl.classList.toggle('rail-collapsed', state.railCollapsed);
  const railBtn = document.getElementById('railBtn');
  if (railBtn) {
    railBtn.textContent = state.railCollapsed ? '⟩' : '⟨';
    railBtn.title = state.railCollapsed ? '展开大纲' : '收起大纲';
  }

  paintOutline(outlineEl, deck, state.active);
  paintThumbs(thumbsEl, deck, state.active, deck.theme);

  if (!deck.pages.length) {
    boardWrap.innerHTML = `<div class="empty-state"><h2>还没有页</h2><p>在右边说一句主题（比如"给管理层汇报 Q4 增长策略"），我给你出结构再逐页写。</p></div>`;
  } else if (state.view === 'slides') {
    renderSlides(deck);
  } else {
    paintBoard(boardWrap, deck, state.active, actions);
  }

  document.querySelectorAll('#themeSeg button').forEach((b) => b.classList.toggle('is-on', b.dataset.theme === deck.theme));
  const undoBtn = document.getElementById('undoBtn');
  if (undoBtn) undoBtn.disabled = state.session.undoStack.length === 0;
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
      <div class="page-tools">
        <button class="ghost" id="notesBtn" title="编辑演讲备注">备注</button>
        <button class="ghost" id="visionBtn" title="让多模态模型看这一页有没有溢出/重叠">视觉检查</button>
        <button class="ghost" id="bgBtn" title="页面背景：导入 / 联网找图 / 清除">背景</button>
        ${page.media?.[0]?.src
          ? `<span class="pt-label">图片</span>
        <select id="imgFitSel" class="fit-sel" title="图片如何填满图框">
          <option value="cover"${(page.media[0].fit || 'cover') === 'cover' ? ' selected' : ''}>裁切</option>
          <option value="fill"${page.media[0].fit === 'fill' ? ' selected' : ''}>拉伸</option>
          <option value="contain"${page.media[0].fit === 'contain' ? ' selected' : ''}>适应</option>
        </select>`
          : ''}
        <span class="pt-group">
          <span class="pt-label">块</span>
          <button class="ghost" id="addTextBlockBtn" title="加一个文本框">＋文本</button>
          <button class="ghost" id="addImageBlockBtn" title="加一个图片框">＋图片</button>
          <button class="ghost" id="addRuleBlockBtn" title="加一条分隔线">＋线</button>
          <button class="ghost" id="addChartBlockBtn" title="加一个数据图表">＋图表</button>
          <button class="ghost" id="delBlockBtn" ${state.selectedBlock ? '' : 'disabled'} title="删除选中的块">删除块</button>
        </span>
        ${page.blocks ? '<button class="ghost" id="resetLayoutBtn" title="恢复自动版式（可撤销）">重置版式</button>' : ''}
        ${page.media?.[0]?.src ? '<button class="ghost" id="clearImgBtn" title="移除这一页的图片">移除图片</button>' : ''}
        <span class="pt-spacer"></span>
        <button class="ghost" id="dupPageBtn" title="复制这一页">复制</button>
        <button class="ghost" id="delPageBtn" title="删除这一页">删除</button>
      </div>
      <textarea id="notesEditor" class="notes-editor" placeholder="演讲备注：这一页打算怎么讲…" hidden></textarea>
      <div class="slide-fit"></div>
      <div class="slides-nav">
        <button class="ghost" data-nav="-1" ${state.active === 0 ? 'disabled' : ''}>←</button>
        <span>${state.active + 1} / ${deck.pages.length}</span>
        <button class="ghost" data-nav="1" ${state.active === deck.pages.length - 1 ? 'disabled' : ''}>→</button>
      </div>
    </div>`;

  const fit = boardWrap.querySelector('.slide-fit');
  let holder = null;
  const draw = () => {
    const w = fit.clientWidth - 24;
    const h = fit.clientHeight - 16;
    const k = Math.max(0.2, Math.min(w / 1280, h / 720));
    fit.innerHTML = `<div class="slide-holder" style="width:${1280 * k}px;height:${720 * k}px">${renderSlideHTML(
      page,
      deck.theme,
      { scale: k, interactive: true }
    )}</div>`;
    holder = fit.firstElementChild;
    wireSlideEditing(holder, state.active);
    wireBlockDrag(holder.querySelector('.slide'), state.active, k);
  };
  requestAnimationFrame(draw);
  new ResizeObserver(draw).observe(fit);
  boardWrap.querySelectorAll('[data-nav]').forEach((b) => {
    b.onclick = () => actions.select(state.active + Number(b.dataset.nav));
  });

  // 页面工具栏：备注 / 视觉检查 / 背景 / 块操作 / 复制 / 删除
  const notesEditor = boardWrap.querySelector('#notesEditor');
  const notesBtn = boardWrap.querySelector('#notesBtn');
  if (notesBtn) {
    notesBtn.onclick = () => {
      notesEditor.hidden = !notesEditor.hidden;
      if (!notesEditor.hidden) {
        notesEditor.value = page.notes || '';
        notesEditor.focus();
      }
    };
    notesEditor.onblur = () => {
      if (notesEditor.hidden) return;
      const value = notesEditor.value.trim();
      if (value !== (page.notes || '')) actions.updateBlock(state.active, 'notes', value);
    };
  }
  const dupBtn = boardWrap.querySelector('#dupPageBtn');
  if (dupBtn) dupBtn.onclick = () => actions.duplicate(state.active);
  const delBtn = boardWrap.querySelector('#delPageBtn');
  if (delBtn) delBtn.onclick = () => twoStep(delBtn, () => actions.remove(state.active));
  const clearImg = boardWrap.querySelector('#clearImgBtn');
  if (clearImg) clearImg.onclick = () => actions.updateBlock(state.active, 'media', []);

  const visionBtn = boardWrap.querySelector('#visionBtn');
  if (visionBtn) visionBtn.onclick = () => reviewCurrentPage();

  const fitSel = boardWrap.querySelector('#imgFitSel');
  if (fitSel) fitSel.onchange = () => setImageFit(fitSel.value);

  const bgBtn = boardWrap.querySelector('#bgBtn');
  if (bgBtn) bgBtn.onclick = (e) => {
    e.stopPropagation();
    showBgMenu(bgBtn);
  };

  const resetBtn = boardWrap.querySelector('#resetLayoutBtn');
  if (resetBtn) resetBtn.onclick = () => resetBlocks();

  const addText = boardWrap.querySelector('#addTextBlockBtn');
  if (addText) addText.onclick = () => addBlock('text');
  const addImage = boardWrap.querySelector('#addImageBlockBtn');
  if (addImage) addImage.onclick = () => addBlock('image');
  const addRule = boardWrap.querySelector('#addRuleBlockBtn');
  if (addRule) addRule.onclick = () => addBlock('rule');
  const addChart = boardWrap.querySelector('#addChartBlockBtn');
  if (addChart) addChart.onclick = () => document.getElementById('chartModal').hidden = false;
  const delBlock = boardWrap.querySelector('#delBlockBtn');
  if (delBlock) delBlock.onclick = () => deleteSelectedBlock();
}

/** 新增一个块（text / image / rule） */
function addBlock(kind) {
  const page = state.session.pages[state.active];
  if (!page) return;
  const spec =
    kind === 'text'
      ? { kind: 'text', role: 'custom', x: 1.2, y: 2.2, w: 6, h: 1.1, sizePt: 24, weight: 400, color: 'fg', align: 'left', lineHeight: 1.4, letterSpacing: 0, bullet: false, text: '双击输入文字' }
      : kind === 'image'
        ? { kind: 'image', x: 6.4, y: 1.8, w: 4.6, h: 3.4, caption: '点击换图' }
        : { kind: 'rule', x: 1.2, y: 3.8, w: 5, h: 0.06, color: 'accent' };
  try {
    const { diff } = applyOp(state.session, { type: 'add_block', pageIndex: state.active, block: spec }, { actor: 'user' });
    state.selectedBlock = diff.blockId;
    persist();
    render();
    chatNote(
      kind === 'text' ? '已加文本框：双击输入文字，拖动可移动。' : kind === 'image' ? '已加图片框：点它选图。' : '已加分隔线。',
      { persist: false }
    );
  } catch (e) {
    chatNote(`加块失败：${e.message}`, { persist: false });
  }
}

/** 删除选中的块（自动布局会先冻结） */
function deleteSelectedBlock() {
  if (state.selectedBlock) deleteBlockById(state.selectedBlock);
}

function deleteBlockById(blockIdToDelete) {
  const page = state.session.pages[state.active];
  if (!page || !blockIdToDelete) return;
  try {
    const blocks = page.blocks
      ? JSON.parse(JSON.stringify(page.blocks))
      : materialize(page, state.session.theme);
    const idx = page.blocks
      ? blocks.findIndex((b) => b.id === blockIdToDelete)
      : Number(String(blockIdToDelete).replace('auto_', ''));
    if (!(idx >= 0) || !blocks[idx]) throw new Error('选中的块已经不在了');
    blocks.splice(idx, 1);
    applyOp(state.session, { type: 'set_blocks', pageIndex: state.active, blocks }, { actor: 'user' });
    state.selectedBlock = null;
    persist();
    render();
    chatNote('已删除块（Ctrl+Z 可撤销）。', { persist: false });
  } catch (e) {
    chatNote(`删除失败：${e.message}`, { persist: false });
  }
}

function duplicateBlockById(id) {
  const page = state.session.pages[state.active];
  if (!page || !id) return;
  try {
    const blocks = page.blocks
      ? JSON.parse(JSON.stringify(page.blocks))
      : materialize(page, state.session.theme);
    const idx = page.blocks ? blocks.findIndex((b) => b.id === id) : Number(String(id).replace('auto_', ''));
    if (!(idx >= 0) || !blocks[idx]) throw new Error('块不存在');
    const copy = { ...JSON.parse(JSON.stringify(blocks[idx])), id: blockId() };
    copy.x += 0.3;
    copy.y += 0.3;
    blocks.splice(idx + 1, 0, copy);
    applyOp(state.session, { type: 'set_blocks', pageIndex: state.active, blocks }, { actor: 'user' });
    state.selectedBlock = copy.id;
    persist();
    render();
    chatNote('已复制块（Ctrl+Z 可撤销）。', { persist: false });
  } catch (e) {
    chatNote(`复制失败：${e.message}`, { persist: false });
  }
}

/** 右键菜单：插入块 / 复制 / 删除 */
function showCtxMenu(x, y, blockIdToEdit = null) {
  const menu = document.getElementById('ctxMenu');
  if (!menu) return;
  const items = [];
  if (blockIdToEdit) {
    items.push(['duplicate', '复制块']);
    items.push(['delete', '删除块']);
    items.push(['sep']);
  }
  items.push(['add-text', '＋ 文本块']);
  items.push(['add-image', '＋ 图片块']);
  items.push(['add-rule', '＋ 分隔线']);
  items.push(['add-chart', '＋ 图表']);
  items.push(['sep']);
  items.push(['new-page', '新建一页']);
  items.push(['dup-page', '复制本页']);
  items.push(['del-page', '删除本页']);

  menu.innerHTML = items
    .map((it) =>
      it[0] === 'sep' ? '<div class="ctx-sep"></div>' : `<button data-ctx="${it[0]}">${it[1]}</button>`
    )
    .join('');
  menu.style.left = `${Math.min(x, window.innerWidth - 190)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - 260)}px`;
  menu.hidden = false;

  menu.onclick = (e) => {
    const btn = e.target.closest('[data-ctx]');
    if (!btn) return;
    const act = btn.dataset.ctx;
    menu.hidden = true;
    if (act === 'duplicate' && blockIdToEdit) duplicateBlockById(blockIdToEdit);
    else if (act === 'delete' && blockIdToEdit) deleteBlockById(blockIdToEdit);
    else if (act === 'add-text') addBlock('text');
    else if (act === 'add-image') addBlock('image');
    else if (act === 'add-rule') addBlock('rule');
    else if (act === 'add-chart') document.getElementById('chartModal').hidden = false;
    else if (act === 'new-page') {
      const at = state.active + 1;
      applyOp(state.session, { type: 'insert_page', at, page: { title: '新的一页', layoutHint: 'text-only' } }, { actor: 'user' });
      state.active = at;
      persist();
      render();
    } else if (act === 'dup-page') actions.duplicate(state.active);
    else if (act === 'del-page') actions.remove(state.active);
  };
}

function closeCtxMenu() {
  const menu = document.getElementById('ctxMenu');
  if (menu) menu.hidden = true;
}

/** 视觉自检某一页（多模态模型看截图） */
async function reviewCurrentPage(index = state.active, { quiet = false } = {}) {
  const page = snapshot(state.session).pages[index];
  if (!page) return null;
  const note = chatNote('正在看这一页…', { persist: false });
  try {
    const r = await reviewPage({ client: state.client, page, theme: state.session.theme });
    note.remove();
    if (r.issues && r.issues.length) chatNote(`视觉检查（第 ${index + 1} 页）：${r.issues.join('；')}`);
    else if (!quiet) chatNote(`视觉检查（第 ${index + 1} 页）：没发现明显问题。`);
    return r;
  } catch (e) {
    note.remove();
    if (!quiet) chatNote(`视觉检查失败：${e.message}`, { persist: false });
    return null;
  }
}

/** 图片填充方式：裁切 / 拉伸 / 适应 */
function setImageFit(fit) {
  const page = state.session.pages[state.active];
  const m = page && page.media && page.media[0];
  if (!m || !m.src) return;
  try {
    applyOp(
      state.session,
      {
        type: 'update_block',
        pageIndex: state.active,
        block: 'media',
        value: [{ caption: m.caption, ratio: m.ratio, src: m.src, fit, ...(m.source ? { source: m.source } : {}) }],
      },
      { actor: 'user' }
    );
    persist();
    render();
  } catch (e) {
    chatNote(`切换填充方式失败：${e.message}`, { persist: false });
  }
}

/* ---------- 背景：文件导入 / 联网找图 / 清除 ---------- */
const bgInput = document.createElement('input');
bgInput.type = 'file';
bgInput.accept = 'image/*';
bgInput.style.display = 'none';
bgInput.id = 'bgInput';
document.body.append(bgInput);

function applyBackground(src, { source = '', applyAll = false } = {}) {
  const bg = { src, fit: 'cover', dim: 0.25, ...(source ? { source } : {}) };
  applyOp(state.session, { type: 'set_background', pageIndex: state.active, background: bg, applyAll }, { actor: 'user' });
  persist();
  render();
}

function clearBackground() {
  applyOp(state.session, { type: 'set_background', pageIndex: state.active, background: null }, { actor: 'user' });
  persist();
  render();
  chatNote('已清除本页背景（Ctrl+Z 可撤销）。', { persist: false });
}

bgInput.addEventListener('change', async () => {
  const f = bgInput.files && bgInput.files[0];
  if (!f) return;
  try {
    const src = await compressImage(f);
    applyBackground(src);
    chatNote('已把这张图设为本页背景（Ctrl+Z 可撤销）。');
  } catch (e) {
    chatNote(`背景设置失败：${e.message}`, { persist: false });
  }
});

function showBgMenu(anchor) {
  const menu = document.getElementById('bgMenu');
  if (!menu) return;
  const items = [
    ['import', '从文件导入…'],
    ['search', '联网找图…'],
    ['clear', '清除背景'],
    ['all', '应用到所有页'],
  ];
  menu.innerHTML = items.map(([k, label]) => `<button data-bg="${k}">${label}</button>`).join('');
  const r = anchor.getBoundingClientRect();
  menu.style.left = `${Math.min(r.left, window.innerWidth - 200)}px`;
  menu.style.top = `${r.bottom + 6}px`;
  menu.hidden = false;
  menu.onclick = (e) => {
    const b = e.target.closest('[data-bg]');
    if (!b) return;
    menu.hidden = true;
    const kind = b.dataset.bg;
    if (kind === 'import') {
      bgInput.value = '';
      bgInput.click();
    } else if (kind === 'search') openImageSearch('background');
    else if (kind === 'clear') clearBackground();
    else if (kind === 'all') {
      const bg = state.session.pages[state.active] && state.session.pages[state.active].background;
      if (!bg) return chatNote('这一页还没有背景。', { persist: false });
      applyBackground(bg.src, { source: bg.source, applyAll: true });
      chatNote('已把背景应用到所有页。');
    }
  };
}

/* ---------- 联网找图 ---------- */
function openImageSearch(mode = 'image') {
  if (platform.online === false || !platform.web || !platform.web.imageSearch) {
    chatNote('当前宿主不支持联网找图：可以上传本地图片，或让平台 agent 找图。', { persist: false });
    return;
  }
  const modal = document.getElementById('imgSearch');
  if (!modal) return;
  document.getElementById('imgSearchMode').value = mode;
  modal.hidden = false;
  document.getElementById('imgSearchInput').focus();
}

async function runImageSearch() {
  const q = document.getElementById('imgSearchInput').value.trim();
  const box = document.getElementById('imgSearchResults');
  if (!q) {
    box.innerHTML = '<p class="search-empty">先输入关键词。</p>';
    return;
  }
  box.innerHTML = '<p class="search-empty">搜索中…</p>';
  try {
    const j = await platform.web.imageSearch(q);
    const items = j.items || [];
    if (!items.length) {
      box.innerHTML = '<p class="search-empty">没搜到，换个词试试。</p>';
      return;
    }
    box.innerHTML = items
      .map(
        (it, i) => `<div class="res-card">
          <img src="${esc(it.thumb)}" alt="" loading="lazy" />
          <div class="res-meta">
            <span class="res-title">${esc(it.title || '图片')}</span>
            <span class="res-lic">${esc(it.license || '')}</span>
          </div>
          <button class="ghost" data-use="${i}">用这张</button>
        </div>`
      )
      .join('');
    box.querySelectorAll('[data-use]').forEach((btn) => {
      btn.onclick = () => useImageResult(items[Number(btn.dataset.use)]);
    });
  } catch (e) {
    box.innerHTML = `<p class="search-empty">${esc(e.message)}</p>`;
  }
}

async function useImageResult(item) {
  const mode = document.getElementById('imgSearchMode').value;
  try {
    const j = await platform.web.fetchImage(item.url);
    if (!j || !j.dataUrl) throw new Error('没有拿到图片数据');
    const src = await compressDataUrl(j.dataUrl).catch(() => j.dataUrl);
    const source = item.source || item.url;
    if (mode === 'background') {
      applyBackground(src, { source });
      chatNote('已设为背景（请确认版权）。');
    } else {
      applyOp(
        state.session,
        {
          type: 'update_block',
          pageIndex: state.active,
          block: 'media',
          value: [{ caption: String(item.title || '网络图片').slice(0, 40), ratio: '16:9', fit: 'cover', src, source }],
        },
        { actor: 'user' }
      );
      persist();
      render();
      chatNote('已插入本页（请确认版权）。');
    }
    document.getElementById('imgSearch').hidden = true;
  } catch (e) {
    chatNote(`使用图片失败：${e.message}`, { persist: false });
  }
}

/** 重置为自动版式（可撤销） */
function resetBlocks() {
  const page = state.session.pages[state.active];
  if (!page || !page.blocks) return;
  applyOp(state.session, { type: 'set_blocks', pageIndex: state.active, blocks: null }, { actor: 'user' });
  persist();
  render();
  chatNote('已恢复自动版式（Ctrl+Z 可撤销）。', { persist: false });
}

/** 悬停直接拖：拖动块移动，拖右下角缩放；首次拖动自动冻结布局（一次撤销） */
function wireBlockDrag(slideEl, pageIndex, k) {
  const page = state.session.pages[pageIndex];
  if (!slideEl || !page) return;
  const PX = 96;
  const els = [...slideEl.querySelectorAll('[data-block-id]')];

  els.forEach((el, index) => {
    el.classList.add('blk-draggable');
    if (state.selectedBlock === el.dataset.blockId) el.classList.add('is-selected');
    const handle = document.createElement('div');
    handle.className = 'block-handle';
    handle.title = '拖动缩放';
    handle.dataset.index = String(index);
    slideEl.append(handle);

    // 左上角握把：编辑文字时也能拖（不会抢走输入焦点）
    const grip = document.createElement('div');
    grip.className = 'block-grip';
    grip.title = '拖动移动（编辑时也可用）';
    grip.dataset.index = String(index);
    slideEl.append(grip);

    const placeHandle = () => {
      handle.style.left = `${el.offsetLeft + el.offsetWidth - 5}px`;
      handle.style.top = `${el.offsetTop + el.offsetHeight - 5}px`;
      grip.style.left = `${el.offsetLeft + 2}px`;
      grip.style.top = `${el.offsetTop + 2}px`;
    };
    placeHandle();

    let mode = null;
    let start = null;
    let rect0 = null;
    let moved = false;

    const readRect = () => ({
      x: el.offsetLeft / PX,
      y: el.offsetTop / PX,
      w: el.offsetWidth / PX,
      h: el.offsetHeight / PX,
    });

    const begin = (e, m) => {
      e.stopPropagation();
      mode = m;
      moved = m === 'resize';
      start = { x: e.clientX, y: e.clientY };
      rect0 = readRect();
      try {
        el.setPointerCapture?.(e.pointerId);
      } catch {
        /* 合成事件没有真实 pointerId，忽略 */
      }
      el.classList.add('is-dragging');
      document.body.classList.add('block-dragging');
    };

    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target.classList.contains('block-handle')) return;
      begin(e, 'move');
    });

    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      begin(e, 'resize');
    });

    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      begin(e, 'move');
    });

    const onMove = (e) => {
      if (!mode) return;
      if (mode === 'move' && !moved) {
        if (Math.abs(e.clientX - start.x) + Math.abs(e.clientY - start.y) < 4) return;
        moved = true;
        e.preventDefault();
      }
      const dx = (e.clientX - start.x) / (PX * k);
      const dy = (e.clientY - start.y) / (PX * k);
      let { x, y, w, h } = rect0;
      if (mode === 'move') {
        x = rect0.x + dx;
        y = rect0.y + dy;
      } else {
        w = Math.max(0.8, rect0.w + dx);
        h = Math.max(0.4, rect0.h + dy);
      }
      el.style.left = `${Math.round(x * PX)}px`;
      el.style.top = `${Math.round(y * PX)}px`;
      el.style.width = `${Math.round(w * PX)}px`;
      el.style.height = `${Math.round(h * PX)}px`;
      el.style.zIndex = '5';
      placeHandle();
    };

    const finish = () => {
      if (!mode) return;
      const wasMoved = moved;
      mode = null;
      el.classList.remove('is-dragging');
      document.body.classList.remove('block-dragging');
      if (!wasMoved) {
        // 单击选中（不重渲染，避免破坏双击编辑）
        state.selectedBlock = el.dataset.blockId;
        slideEl.querySelectorAll('.is-selected').forEach((x) => x.classList.remove('is-selected'));
        el.classList.add('is-selected');
        const del = document.getElementById('delBlockBtn');
        if (del) del.disabled = false;
        return;
      }
      const r = readRect();
      const base = page.blocks
        ? JSON.parse(JSON.stringify(page.blocks))
        : materialize(page, state.session.theme);
      if (!base[index]) return;
      base[index] = { ...base[index], x: r.x, y: r.y, w: r.w, h: r.h };
      // 编辑中的自定义文本：先把当前输入写回，再渲染，避免丢字
      const ae = document.activeElement;
      if (ae && ae.isContentEditable && ae.dataset && ae.dataset.blockId) {
        const j = base.findIndex((b) => b.id === ae.dataset.blockId);
        if (j >= 0) base[j] = { ...base[j], text: (ae.textContent || '').replace(/\s+/g, ' ').trim() };
      }
      try {
        applyOp(state.session, { type: 'set_blocks', pageIndex, blocks: base }, { actor: 'user' });
        persist();
        render();
        chatNote(`已调整第 ${pageIndex + 1} 页的块位置（Ctrl+Z 可撤销）。`, { persist: false });
      } catch (err) {
        chatNote(`调整失败：${err.message}`, { persist: false });
      }
    };

    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', finish);
    el.addEventListener('pointercancel', finish);
    el.addEventListener('lostpointercapture', finish);
  });

  slideEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const el = e.target.closest?.('[data-block-id]');
    showCtxMenu(e.clientX, e.clientY, el ? el.dataset.blockId : null);
  });
}

/** 幻灯片视图里的就地编辑 + 点图换图 */
function wireSlideEditing(holder, pageIndex) {
  if (!holder) return;
  holder.ondblclick = (e) => {
    const field = e.target.closest('[data-field]');
    if (!field || field.dataset.field === 'media') return;
    e.preventDefault();
    beginEdit(field, pageIndex, actions);
  };
  holder.onclick = (e) => {
    if (e.target.closest('[data-field="media"]')) actions.pickImage(pageIndex);
  };

  // 自定义文本框：失焦写回 blocks
  holder.addEventListener('focusout', (e) => {
    const el = e.target.closest?.('[data-custom]');
    if (!el) return;
    const page = state.session.pages[pageIndex];
    if (!page || !Array.isArray(page.blocks)) return;
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    const idx = page.blocks.findIndex((b) => b.id === el.dataset.blockId);
    if (idx < 0 || page.blocks[idx].text === text) return;
    const blocks = JSON.parse(JSON.stringify(page.blocks));
    blocks[idx] = { ...blocks[idx], text };
    applyOp(state.session, { type: 'set_blocks', pageIndex, blocks }, { actor: 'user' });
    persist();
    render();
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
document.getElementById('themeSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-theme]');
  if (!b) return;
  actions.setTheme(b.dataset.theme);
});
document.getElementById('modeSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.mode = b.dataset.mode;
  savePrefs();
  render();
});
document.getElementById('undoBtn').addEventListener('click', () => actions.doUndo());

/* ---------- 版本快照 ---------- */
function renderVersions() {
  const list = document.getElementById('versionList');
  if (!list) return;
  const vs = state.session.versions || [];
  list.innerHTML = vs.length
    ? vs
        .map(
          (v) => `<li>
        <span class="vp-time">${new Date(v.ts).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
        <span class="vp-meta">${v.pages.length} 页 · ${esc(v.label || '版本')}</span>
        <button class="ghost" data-restore="${v.id}">恢复</button>
      </li>`
        )
        .join('')
    : '<li class="vp-empty">还没有保存点。点「保存当前版本」存一份。</li>';
}

function toggleVersions(force) {
  const pop = document.getElementById('versionsPop');
  if (!pop) return;
  const show = force === undefined ? pop.hidden : force;
  pop.hidden = !show;
  if (show) renderVersions();
}

document.getElementById('versionsBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleVersions();
});

document.getElementById('saveVersionBtn').addEventListener('click', () => {
  const v = saveVersion(state.session, '手动保存');
  persist();
  render();
  renderVersions();
  chatNote(`已保存版本：${v.pages.length} 页（工程里生成 ${Object.keys(state.files).find((p) => p.startsWith('versions/')) || 'versions/…'}）。`);
});

document.getElementById('versionList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-restore]');
  if (!btn) return;
  try {
    restoreVersion(state.session, btn.dataset.restore);
    persist();
    render();
    toggleVersions(false);
    chatNote('已恢复到该版本（Ctrl+Z 可撤销）。');
  } catch (err) {
    chatNote(`恢复失败：${err.message}`, { persist: false });
  }
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('#ctxMenu')) closeCtxMenu();
  if (!e.target.closest('#bgMenu') && !e.target.closest('#bgBtn')) {
    const bgm = document.getElementById('bgMenu');
    if (bgm) bgm.hidden = true;
  }
  const pop = document.getElementById('versionsPop');
  if (!pop || pop.hidden) return;
  if (pop.contains(e.target) || e.target.closest('#versionsBtn')) return;
  pop.hidden = true;
});

/* 联网找图弹层 */
document.getElementById('imgSearchClose').addEventListener('click', () => {
  document.getElementById('imgSearch').hidden = true;
});
document.getElementById('imgSearchGo').addEventListener('click', () => runImageSearch());
document.getElementById('imgUrlUse').addEventListener('click', () => {
  const input = document.getElementById('imgUrlInput');
  const url = input.value.trim();
  if (!/^https?:\/\//.test(url)) {
    chatNote('请粘贴 http/https 图片直链。', { persist: false });
    return;
  }
  useImageResult({ url, title: '网络图片', source: url });
});
document.getElementById('imgSearchInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    runImageSearch();
  }
});
document.getElementById('imgSearch').addEventListener('click', (e) => {
  if (e.target.id === 'imgSearch') document.getElementById('imgSearch').hidden = true;
});

/* 图表弹层 */
document.getElementById('chartClose').addEventListener('click', () => {
  document.getElementById('chartModal').hidden = true;
});
document.getElementById('chartModal').addEventListener('click', (e) => {
  if (e.target.id === 'chartModal') document.getElementById('chartModal').hidden = true;
});
document.getElementById('chartAdd').addEventListener('click', () => {
  const split = (s) => String(s || '').split(/[,，]/).map((x) => x.trim()).filter(Boolean);
  const labels = split(document.getElementById('chartLabels').value);
  const values = split(document.getElementById('chartValues').value).map(Number);
  if (labels.length < 2 || labels.length !== values.length || values.some((v) => !Number.isFinite(v))) {
    chatNote('图表数据不合法：标签与数值要一一对应，至少 2 组。', { persist: false });
    return;
  }
  try {
    const blocks = withChartBottom(state.session.pages[state.active], state.session.theme, {
      chartType: document.getElementById('chartType').value,
      title: document.getElementById('chartTitle').value.trim(),
      labels,
      values,
    });
    applyOp(
      state.session,
      { type: 'set_blocks', pageIndex: state.active, blocks },
      { actor: 'user' }
    );
    state.selectedBlock = null;
    persist();
    render();
    document.getElementById('chartModal').hidden = true;
    chatNote('已插入图表：正文自动压到上方，图表占底部；可拖动、缩放，导出会带进 pptx。');
  } catch (e) {
    chatNote(`插入图表失败：${e.message}`, { persist: false });
  }
});
document.getElementById('railBtn').addEventListener('click', () => {
  state.railCollapsed = !state.railCollapsed;
  savePrefs();
  render();
});
document.getElementById('deckSel').addEventListener('change', async (e) => switchDeck(e.target.value));

async function switchDeck(id) {
  const loaded = await loadDeck(id);
  if (!loaded || !loaded.pages) return;
  if (state.token) {
    state.token.cancelled = true; // 切稿时中止还在跑的生成
    // 还没生成出任何页的新稿：一并清掉，别留下空项目
    if (state.session.id !== id && state.session.pages.length === 0) {
      await removeDeck(state.session.id);
      state.library = state.library.filter((d) => d.id !== state.session.id);
    }
  }
  state.token = null;
  state.session = loaded;
  state.active = 0;
  state.busy = false;
  state.messages = await loadChat(loaded.id);
  renderChat();
  render();
}

document.getElementById('wsList').addEventListener('click', async (e) => {
  const row = e.target.closest('.wsrow');
  if (!row) return;
  state.activeWs = row.dataset.id;
  savePrefs();
  render();
  const ws = state.workspaces.find((w) => w.id === state.activeWs);
  const first = (ws?.decks || []).map((id) => state.library.find((d) => d.id === id)).filter(Boolean)[0];
  if (first && first.id !== state.session.id) await switchDeck(first.id);
});

document.getElementById('projList').addEventListener('click', async (e) => {
  const act = e.target.closest('[data-proj-act]');
  const row = e.target.closest('.projrow');
  if (!row) return;
  const id = row.dataset.id;

  if (act) {
    e.stopPropagation();
    const kind = act.dataset.projAct;
    if (kind === 'delete') {
      twoStep(act, () => deleteProject(id));
      return;
    }
    if (kind === 'copy') {
      await copyProject(id);
      return;
    }
    if (kind === 'rename') {
      const nameEl = row.querySelector('.pname');
      const input = document.createElement('input');
      input.className = 'file-rename';
      input.value = row.querySelector('.pname').textContent;
      input.maxLength = 24;
      nameEl.replaceWith(input);
      input.focus();
      input.select();
      const commit = async () => {
        const v = input.value.trim();
        if (v) await setProjectTitle(id, v);
        else render();
      };
      input.onkeydown = (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          commit();
        }
        if (ev.key === 'Escape') {
          ev.preventDefault();
          render();
        }
      };
      input.onblur = commit;
      return;
    }
  }

  await switchDeck(id);
});

/** 改工程标题（当前工程走 ops，其它工程直接写存储） */
async function setProjectTitle(id, title) {
  if (id === state.session.id) {
    applyOp(state.session, { type: 'set_title', title }, { actor: 'user' });
    persist();
    render();
    return;
  }
  const s = await loadDeck(id);
  if (!s) return;
  s.title = title;
  await saveDeck(s);
  state.library = await loadLibrary();
  render();
}

/** 复制一份工程（页/图/主题都带走） */
async function copyProject(id) {
  const src = await loadDeck(id);
  if (!src) return;
  const s = createSession({ title: `${src.title} 副本`.slice(0, 24), brief: src.brief });
  applyOp(
    s,
    { type: 'set_outline', pages: src.pages.map((p) => ({ title: p.title, lead: p.lead, layoutHint: p.layoutHint })) },
    { actor: 'user' }
  );
  src.pages.forEach((p, i) => {
    applyOp(
      s,
      { type: 'fill_page', pageIndex: i, lead: p.lead, bullets: p.bullets, media: p.media, notes: p.notes },
      { actor: 'user' }
    );
  });
  applyOp(s, { type: 'set_theme', theme: src.theme }, { actor: 'user' });
  state.session = s;
  state.active = 0;
  state.messages = [];
  persist();
  renderChat();
  render();
  chatNote(`已复制为《${s.title}》。`, { persist: false });
}

/** 删除工程（两步确认后） */
async function deleteProject(id) {
  const remaining = state.library.filter((d) => d.id !== id);
  await removeDeck(id);
  state.workspaces.forEach((w) => {
    w.decks = (w.decks || []).filter((d) => d !== id);
  });
  await saveWorkspaces(state.workspaces);
  state.library = remaining;

  if (state.session.id === id) {
    if (remaining.length) {
      await switchDeck(remaining[0].id);
    } else {
      state.session = createSession({ title: '未命名工程' });
      state.active = 0;
      state.messages = [];
      persist();
      renderChat();
      render();
    }
  } else {
    render();
  }
  chatNote('工程已删除（库级操作，不可撤销）。', { persist: false });
}

document.getElementById('addPageBtn').addEventListener('click', () => {
  const at = state.active + 1;
  applyOp(state.session, { type: 'insert_page', at, page: { title: '新的一页', layoutHint: 'text-only' } }, { actor: 'user' });
  state.active = at;
  persist();
  render();
  chatNote(`已在第 ${at} 页后插入新页。`, { persist: false });
});

document.getElementById('fileList').addEventListener('click', (e) => {
  const act = e.target.closest('[data-file-act]');
  const row = e.target.closest('.filerow');
  if (!row) return;
  const path = row.dataset.path;
  const pid = state.files[path]?.content?.id;
  const idx = state.session.pages.findIndex((p) => p.id === pid);

  if (act) {
    e.stopPropagation();
    if (idx < 0) return;
    if (act.dataset.fileAct === 'delete') {
      twoStep(act, () => {
        actions.select(idx);
        actions.remove(idx);
      });
      return;
    }
    if (act.dataset.fileAct === 'rename') {
      const nameEl = row.querySelector('.pname');
      const input = document.createElement('input');
      input.className = 'file-rename';
      input.value = state.session.pages[idx].title;
      input.maxLength = 24;
      nameEl.replaceWith(input);
      input.focus();
      input.select();
      const commit = () => {
        const v = input.value.trim();
        if (v) actions.updateBlock(idx, 'title', v);
        else render();
      };
      input.onkeydown = (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          commit();
        }
        if (ev.key === 'Escape') {
          ev.preventDefault();
          render();
        }
      };
      input.onblur = commit;
      return;
    }
  }

  if (path.startsWith('pages/')) {
    if (idx >= 0) actions.select(idx);
    return;
  }
  if (path.startsWith('assets/')) {
    const f = state.files[path];
    if (f?.page) {
      const mIdx = state.session.pages.findIndex((p) => p.id === f.page);
      if (mIdx >= 0) {
        actions.select(mIdx);
        chatNote(`这张图挂在第 ${mIdx + 1} 页。`, { persist: false });
      }
      return;
    }
    if (f?.assetId) {
      const src = `data:${f.mime};base64,${f.data}`;
      try {
        applyOp(
          state.session,
          {
            type: 'update_block',
            pageIndex: state.active,
            block: 'media',
            value: [{ caption: f.caption || '图片', ratio: '16:9', src }],
          },
          { actor: 'user' }
        );
        state.session.assets = (state.session.assets || []).filter((a) => a.id !== f.assetId);
        persist();
        render();
        chatNote(`已把「${f.caption || '图片'}」放到第 ${state.active + 1} 页。`, { persist: false });
      } catch (e) {
        chatNote(`分配失败：${e.message}`, { persist: false });
      }
      return;
    }
  }
  if (path === 'outline.md') {
    chatNote('outline.md 是按页面自动生成的结构大纲（只读）。', { persist: false });
    return;
  }
  if (path === 'deck.json') {
    chatNote(`工程元信息：${state.session.title} · ${state.session.theme} · ${state.session.pages.length} 页。`, {
      persist: false,
    });
    return;
  }
  if (path.startsWith('exports/')) {
    chatNote(`导出产物：${path.replace('exports/', '')}`, { persist: false });
  }
});

document.getElementById('addWsBtn').addEventListener('click', () => {
  // 不用原生 prompt：在某些沙箱/无头环境里它会卡住页面
  const list = document.getElementById('wsList');
  if (list.querySelector('.ws-new')) {
    list.querySelector('.ws-new input').focus();
    return;
  }
  const row = document.createElement('li');
  row.className = 'wsrow ws-new';
  row.innerHTML = '<input class="ws-new-input" maxlength="20" placeholder="工作区名字，回车创建" />';
  list.prepend(row);
  const input = row.querySelector('input');
  input.focus();

  const close = () => row.remove();
  let done = false;
  const commit = async () => {
    if (done) return;
    done = true;
    const name = input.value.trim() || '新工作区';
    const ws = { id: `ws_${Date.now().toString(36)}`, name: name.slice(0, 20), decks: [] };
    state.workspaces.push(ws);
    state.activeWs = ws.id;
    await saveWorkspaces(state.workspaces);
    savePrefs();
    render();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  });
  input.addEventListener('blur', () => {
    // 失焦时若没输入内容就收起，有内容则创建
    if (!input.value.trim()) close();
    else commit();
  });
});

document.getElementById('addProjBtn').addEventListener('click', () => {
  const s = createSession({ title: '未命名项目' });
  state.session = s;
  state.active = 0;
  state.messages = [];
  persist();
  renderChat();
  render();
  document.getElementById('input').focus();
});

/* ---------- 导入 ---------- */
const fileInput = document.createElement('input');
fileInput.type = 'file';
fileInput.accept = '.pptx';
fileInput.style.display = 'none';
fileInput.id = 'fileInput';
document.body.append(fileInput);

document.getElementById('importBtn').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  const f = fileInput.files && fileInput.files[0];
  if (!f) return;
  const note = chatNote(`正在导入 ${f.name}…`, { persist: false });
  try {
    const buf = new Uint8Array(await f.arrayBuffer());
    const parsed = await readPptxBuffer(buf);
    if (!parsed.count) throw new Error('这份 pptx 里没有幻灯片');
    const { pages: allPages, truncated } = toPages(parsed);
    const pages = allPages.slice(0, LIMITS.pages);
    const dropped = allPages.length - pages.length;
    const session = createSession({ title: pages[0].title || f.name.replace(/\.pptx$/i, '') });
    applyOp(
      session,
      { type: 'set_outline', pages: pages.map((p) => ({ title: p.title, lead: p.lead, layoutHint: p.layoutHint })) },
      { actor: 'agent' }
    );
    pages.forEach((p, i) => {
      applyOp(session, { type: 'fill_page', pageIndex: i, bullets: p.bullets, notes: p.notes }, { actor: 'agent' });
    });
    state.session = session;
    state.active = 0;
    state.messages = [];
    renderChat();
    persist();
    render();
    chatNote(
      `导入完成：${pages.length} 页` +
        (dropped ? `（原文 ${allPages.length} 页，超出 ${LIMITS.pages} 页上限已截断）` : '') +
        (truncated ? `（${truncated} 页文字被截断）` : '') +
        '。只导入了文字，图片/动画不在。'
    );
  } catch (e) {
    note.textContent = `导入失败：${e.message}`;
  } finally {
    fileInput.value = '';
  }
});

/* ---------- 素材：多选导入到 assets/，点素材分配给当前页 ---------- */
const assetsInput = document.createElement('input');
assetsInput.type = 'file';
assetsInput.accept = 'image/*';
assetsInput.multiple = true;
assetsInput.style.display = 'none';
assetsInput.id = 'assetsInput';
document.body.append(assetsInput);

document.getElementById('assetsBtn').addEventListener('click', () => {
  assetsInput.value = '';
  assetsInput.click();
});

assetsInput.addEventListener('change', async () => {
  const files = [...(assetsInput.files || [])];
  if (!files.length) return;
  const note = chatNote(`正在处理 ${files.length} 张图片…`, { persist: false });
  let ok = 0;
  for (const f of files) {
    try {
      const src = await compressImage(f);
      const data = src.split(',')[1];
      state.session.assets = state.session.assets || [];
      state.session.assets.push({
        id: `as_${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`,
        mime: 'image/jpeg',
        data,
        caption: f.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 40),
      });
      ok += 1;
    } catch (e) {
      chatNote(`「${f.name}」失败：${e.message}`, { persist: false });
    }
  }
  persist();
  render();
  note.textContent = ok ? `已导入 ${ok} 张素材，点左栏 assets/ 里的文件可分配到当前页。请确认你拥有这些图片的使用权（版权）。` : '没有导入成功的图片。';
});

let imageTarget = -1;
const imageInput = document.createElement('input');
imageInput.type = 'file';
imageInput.accept = 'image/*';
imageInput.style.display = 'none';
imageInput.id = 'imageInput';
document.body.append(imageInput);

imageInput.addEventListener('change', async () => {
  const f = imageInput.files && imageInput.files[0];
  if (!f || imageTarget < 0) return;
  const idx = imageTarget;
  const note = chatNote(`正在处理图片 ${f.name}…`, { persist: false });
  try {
    const src = await compressImage(f);
    const page = state.session.pages[idx];
    const caption =
      (page.media && page.media[0] && page.media[0].caption) || f.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 40);
    applyOp(
      state.session,
      { type: 'update_block', pageIndex: idx, block: 'media', value: [{ caption, ratio: '16:9', src }] },
      { actor: 'user' }
    );
    persist();
    render();
    note.textContent = `已换图：第 ${idx + 1} 页（${Math.round(src.length / 1024)}KB）。`;
  } catch (e) {
    note.textContent = `图片处理失败：${e.message}`;
  } finally {
    imageInput.value = '';
  }
});

/* ---------- 导出 ---------- */
document.getElementById('exportBtn').addEventListener('click', async () => {
  if (state.busy) {
    chatNote('正在生成内容，写完再导出。');
    return;
  }
  if (!window.PptxGenJS) {
    chatNote('导出库没加载（vendor/pptxgen.bundle.js）。');
    return;
  }
  if (!state.session.pages.length) {
    chatNote('这份稿还没有页，先让 agent 生成或加一页再导出。');
    return;
  }
  const note = chatNote('正在打包 pptx…');
  try {
    const out = await downloadPresentation(snapshot(state.session), window.PptxGenJS, platform);
    note.textContent = `已导出：${out.filename}`;
    state.exports = await addExport(out.filename);
    persist();
    render();
  } catch (e) {
    note.textContent = `导出失败：${e.message}`;
  }
});

/* ---------- 键盘 ---------- */
window.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'j') {
    e.preventDefault();
    toggleChat();
    return;
  }
  if (e.key === 'Escape') {
    const menu = document.getElementById('ctxMenu');
    if (menu && !menu.hidden) {
      e.preventDefault();
      closeCtxMenu();
      return;
    }
    const pop = document.getElementById('versionsPop');
    if (pop && !pop.hidden) {
      e.preventDefault();
      pop.hidden = true;
      return;
    }
    if (state.chatOpen) {
      e.preventDefault();
      closeChat();
      return;
    }
    if (state.view === 'slides') {
      e.preventDefault();
      state.view = 'board';
      savePrefs();
      render();
      return;
    }
  }
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    e.shiftKey ? actions.doRedo() : actions.doUndo();
    return;
  }
  if (!mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    const t = e.target;
    if (t && (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'INPUT')) return;
    actions.select(state.active + (e.key === 'ArrowRight' ? 1 : -1));
  }
});

/* ---------- 生成 ---------- */
async function startGeneration(topic, pages = 8) {
  state.busy = true;
  state.token = createToken();
  const title = [...String(topic)].slice(0, 24).join('');
  if (state.session.pages.length === 0) {
    // 空项目：就地开工，不再新建一份（否则会留下一堆空项目）
    applyOp(state.session, { type: 'set_title', title }, { actor: 'user' });
    state.session.brief = { topic };
  } else {
    state.session = createSession({ title, brief: { topic } });
  }
  state.active = 0;
  state.messages = [];
  renderChat();
  persist();
  render();

  const note = chatNote('正在想结构…');
  try {
    await generateOutline({
      session: state.session,
      client: state.client,
      topic,
      pages,
      onEvent: (e) => {
        if (e.type === 'outline') note.textContent = `结构出来了：${e.pages} 页。`;
      },
    });
    persist();
    render();

    if (state.mode === 'step') {
      state.busy = false;
      const row = document.createElement('div');
      row.className = 'msg note';
      row.innerHTML = '<button class="ghost" id="confirmOutline">确认大纲，开始写内容</button>';
      chatLog().append(row);
      document.getElementById('confirmOutline').onclick = () => {
        row.remove();
        runFill(topic);
      };
      return;
    }

    await runFill(topic);
  } catch (e) {
    note.textContent = `生成失败：${e.message}`;
    state.busy = false;
  }
}

async function runFill(topic) {
  state.busy = true;
  if (!state.token) state.token = createToken();
  const note = chatNote('开始写内容…');

  const row = document.createElement('div');
  row.className = 'msg note';
  const stop = document.createElement('button');
  stop.className = 'ghost';
  stop.textContent = '停止';
  stop.onclick = () => {
    state.token.cancelled = true;
    stop.disabled = true;
  };
  row.append(stop);
  chatLog().append(row);

  try {
    const r = await fillPages({
      session: state.session,
      client: state.client,
      topic,
      token: state.token,
      onEvent: (e) => {
        if (e.type === 'page_done') note.textContent = `已写 ${e.written} / ${e.total} 页`;
        if (e.type === 'page_error') note.textContent = `第 ${e.index + 1} 页失败：${e.error}`;
      },
    });
    note.textContent = state.token.cancelled ? `已停止，完成 ${r.done} 页。` : `完成：${r.done} 页。`;
  } catch (e) {
    note.textContent = `写内容失败：${e.message}`;
  } finally {
    row.remove();
    state.busy = false;
    persist();
    render();
  }
}

/** 结束正在进行的就地编辑（不提交），避免撤销时卡片被"编辑中"逻辑跳过 */
function cancelActiveEdit() {
  const editing = document.querySelector('[contenteditable="plaintext-only"]');
  if (!editing) return;
  editing.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  editing.contentEditable = 'false';
  editing.classList.remove('editing');
}

/** 工作 agent：多步任务（整份 / 逐页 / 批量） */
async function runAgentGoal(goal) {
  const compact = (p) => JSON.stringify({ t: p.title, l: p.lead, b: p.bullets, n: p.notes, h: p.layoutHint, k: p.blocks || null });
  const before = state.session.pages.map(compact);
  pushMsg('assistant', `收到：「${goal}」。我一步一步做，每步都报给你。`);
  state.busy = true;
  state.agentRunning = true;
  state.steerQueue = [];
  beginTransaction(state.session, 'agent 多步任务');
  try {
    const result = await runAgentLoop({
      client: state.client,
      session: state.session,
      goal,
      maxSteps: Math.max(16, Math.min(32, state.session.pages.length * 3)),
      takeSteering: () => {
        const q = state.steerQueue.slice();
        state.steerQueue.length = 0;
        return q;
      },
      onEvent: (e) => {
        if (e.type === 'thought') {
          chatNote(`第 ${e.index + 1} 步：${e.tool}`, { persist: false });
        } else if (e.type === 'tool') {
          chatNote(`　→ ${e.tool}：${String(e.result).slice(0, 120)}`, { persist: false });
        } else if (e.type === 'error') {
          chatNote(`　× ${e.message}`, { persist: false });
        } else if (e.type === 'note') {
          chatNote(`　· ${e.message}`, { persist: false });
        }
      },
    });
    const usedTools = result.steps.filter((s) => s.tool).length;

    if (result.stopReason === 'needs_confirm' && result.pendingAction) {
      state.pendingAction = result.pendingAction;
      pushMsg('assistant', result.summary);
      commitTransaction(state.session);
      chatNote('回复「确认」我就执行，回复「取消」就放弃。');
      return;
    }

    // 模型一步没执行且调用失败：退回普通工具对话，不把原始错误丢给用户
    if (usedTools === 0 && result.stopReason === 'model_error') {
      const { reply } = await chatWithTools({
        client: state.client,
        session: state.session,
        activeIndex: state.active,
        history: state.messages.slice(0, -1),
        userText: goal,
        onEvent: (e) => {
          if (e.type === 'tool_done') chatNote(`　→ ${e.result}`, { persist: false });
          if (e.type === 'tool_error') chatNote(`　× ${e.message}`, { persist: false });
        },
      });
      pushMsg('assistant', reply);
      commitTransaction(state.session);
      return;
    }

    const genericSummary = /^[（(【\[]?(做完了|完成了|好了|done|完成|ok)[)）】\]]?[。.!！]?$/i.test(String(result.summary || '').trim());
    if (genericSummary) {
      const changedNow = state.session.pages.filter((p, i) => before[i] !== compact(p)).length;
      const errs = (result.issues || []).filter((x) => x.level === 'error').length;
      pushMsg(
        'assistant',
        `这一轮结束：${usedTools} 步，${changedNow} 页有改动${errs ? `，自检 ${errs} 个问题` : '，自检无 error'}。`
      );
    } else {
      pushMsg('assistant', result.summary);
    }
    const toolSteps = usedTools;
    if (Array.isArray(result.issues)) {
      const errors = result.issues.filter((x) => x.level === 'error');
      if (errors.length) chatNote(`自检发现 ${errors.length} 个问题：${errors.slice(0, 3).map((x) => x.message || x.type).join('；')}`);
    }
    const txn = commitTransaction(state.session);
    chatNote(
      txn.count > 1
        ? `共执行 ${toolSteps} 步（${txn.count} 处改动），Ctrl+Z 一次全部撤销。`
        : `共执行 ${toolSteps} 步；可 Ctrl+Z 撤销。`
    );

    // 视觉自检：看一眼改动过的第一页（只报问题，不打扰）
    const changed = state.session.pages
      .map((p, i) => (before[i] !== compact(p) ? i : -1))
      .filter((i) => i >= 0);
    if (changed.length) await reviewCurrentPage(changed[0], { quiet: true }).catch(() => null);
  } catch (e) {
    pushMsg('assistant', `执行失败：${e.message}`);
  } finally {
    state.agentRunning = false;
    state.steerQueue = [];
    state.busy = false;
    persist();
    render();
  }
}

/* ---------- 对话输入 ---------- */
function wireComposer() {
  const bind = (input, root) => {
    const send = async () => {
      const text = input.value.trim();
      if (!text) {
        if (input.id === 'input') openChat();
        return;
      }
      if (state.busy) {
        if (state.agentRunning && !state.pendingAction) {
          state.steerQueue.push(text);
          pushMsg('user', text);
          chatNote('收到，下一步执行（插话）。', { persist: false });
          input.value = '';
        } else {
          chatNote('还在处理上一条，稍等一下。', { persist: false });
        }
        return;
      }
      input.value = '';
      pushMsg('user', text);
      await handleUserText(text);
    };
    root.querySelector('.composer .primary').onclick = send;
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        send();
      }
      if (e.key === 'Escape' && state.chatOpen) {
        e.preventDefault();
        closeChat();
      }
    });
  };

  bind(document.getElementById('input'), document.querySelector('.composer-wrap'));
  bind(document.getElementById('inputOverlay'), document.querySelector('.chat-panel'));

  // 点底部输入框 = 打开对话（带历史），而不是在窄条里打字
  const baseInput = document.getElementById('input');
  baseInput.addEventListener('pointerdown', (e) => {
    if (state.chatOpen) return;
    e.preventDefault();
    openChat();
  });
  baseInput.addEventListener('focus', () => {
    if (!state.chatOpen) openChat();
  });

  document.getElementById('chatDock').onclick = openChat;
  document.getElementById('chatClose').onclick = closeChat;
  document.getElementById('chatOverlay').addEventListener('click', (e) => {
    if (e.target.id === 'chatOverlay') closeChat(); // 点面板外面收起
  });
}

/** 用户说一句话：空稿走生成；常见指令本地直出；其余走对话模型 */
async function handleUserText(text) {
  const deck = snapshot(state.session);

  // 有待确认的破坏性操作：先处理确认/取消
  if (state.pendingAction) {
    const act = state.pendingAction;
    state.pendingAction = null;
    if (/^(确认|确定|执行|删除|删吧|好)/.test(text.trim())) {
      const results = await runActions([act], { confirmed: true });
      pushMsg('assistant', '已执行。');
      results.forEach((r) => chatNote(r));
    } else {
      pushMsg('assistant', '已取消。');
    }
    return;
  }

  if (!deck.pages.length) {
    await startGeneration(text);
    return;
  }

  const local = localRoute(text, { pageCount: deck.pages.length, activeIndex: state.active });
  if (local) {
    state.busy = true;
    try {
      const results = await runActions(local.actions);
      pushMsg('assistant', local.reply);
      results.forEach((r) => chatNote(r));
    } finally {
      state.busy = false;
    }
    return;
  }

  // 多步任务交给工作 agent（整份/逐页/批量这类）；Anna 里模型不支持工具，走普通对话
  if (platform.tools !== false && /整份|全部|每页|逐页|整体|批量|从头/.test(text)) {
    await runAgentGoal(text);
    return;
  }

  state.busy = true;
  const sessionAtStart = state.session.id;
  const pending = chatNote('正在想…', { persist: false });
  pending.classList.add('pending');
  try {
    let createdTopic = null;
    let createdPages = 8;
    const before = state.session.pages.length;
    let reply = '';
    if (platform.tools === false) {
      // Anna 的 anna.llm 不支持工具调用：退回"文字 JSON"协议（本地路由仍然优先）
      const legacy = await chatOnce({
        client: state.client,
        deck,
        activeIndex: state.active,
        history: state.messages.slice(0, -1),
        userText: text,
      });
      reply = legacy.reply;
      if (legacy.actions && legacy.actions.length) {
        const results = await runActions(legacy.actions);
        results.forEach((r) => chatNote(r));
      }
    } else {
      const res = await chatWithTools({
        client: state.client,
        session: state.session,
        activeIndex: state.active,
        history: state.messages.slice(0, -1),
        userText: text,
        allowDelete: false,
        onCreateDeck: (topic, pages) => {
          createdTopic = topic;
          createdPages = Number(pages) || 8;
        },
        onEvent: (e) => {
          if (e.type === 'tool_done') chatNote(`　→ ${e.result}`, { persist: false });
          if (e.type === 'tool_error') chatNote(`　× ${e.message}`, { persist: false });
        },
      });
      reply = res.reply;
    }
    pending.remove();
    state.busy = false;
    if (state.session.id !== sessionAtStart) {
      pushMsg('assistant', '（你切换了项目，这条指令没有执行；需要的话在新项目里再说一次。）');
      return;
    }
    const genericReply = /^[（(【\[]?(做完了|完成了|好了|done|完成|ok)[)）】\]]?[。.!！]?$/i.test(String(reply || '').trim());
    pushMsg(
      'assistant',
      genericReply
        ? `这一轮结束：当前 ${state.session.pages.length} 页，改动已保存（可 Ctrl+Z 撤销）。`
        : reply || '（模型没有回话）'
    );
    if (createdTopic) {
      await startGeneration(createdTopic, createdPages);
      return;
    }
    if (state.session.pages.length !== before) {
      state.active = Math.min(state.active, Math.max(0, state.session.pages.length - 1));
    }
    // 对话工具只要动过稿就要落盘（不能只在页数变化时保存）
    persist();
    render();
  } catch (e) {
    pending.remove();
    state.busy = false;
    pushMsg('assistant', `出错了：${e.message}`);
  }
}

/** 执行对话层给出的动作（都作用在当前稿上，actor=agent，可撤销） */
async function runActions(actions, opts = {}) {
  const out = [];
  const target = state.session;
  // 多步动作合成一次撤销
  beginTransaction(target, '对话批量改动');
  for (const a of actions) {
    // 期间用户切了项目：停止执行，避免把动作落到别的稿上
    if (state.session !== target) {
      out.push('你切换了项目，剩余动作已取消');
      break;
    }
    try {
      if (a.type === 'create_deck') {
        await startGeneration(a.topic, Number(a.pages) || 8);
        out.push(`已按你的要求新建《${a.topic}》`);
        continue;
      }
      if (a.type === 'rewrite_page') {
        const idx = Math.min(Math.max(0, a.page - 1), state.session.pages.length - 1);
        await revisePage({
          session: state.session,
          client: state.client,
          pageIndex: idx,
          instruction: a.instruction,
          topic: state.session.title,
        });
        state.active = idx;
        out.push(`已重写第 ${a.page} 页`);
      } else if (a.type === 'update_field') {
        const idx = a.page - 1;
        applyOp(state.session, { type: 'update_block', pageIndex: idx, block: a.field, value: a.value }, { actor: 'agent' });
        state.active = Math.min(Math.max(0, idx), state.session.pages.length - 1);
        out.push(`已改第 ${a.page} 页的 ${a.field}`);
      } else if (a.type === 'add_page') {
        const at = Math.min(Math.max(0, a.after), state.session.pages.length);
        applyOp(
          state.session,
          { type: 'insert_page', at, page: { title: a.title, layoutHint: a.layoutHint } },
          { actor: 'agent' }
        );
        state.active = at;
        out.push(`已在第 ${at} 页后插入「${a.title}」`);
      } else if (a.type === 'delete_page') {
        if (!opts.confirmed) {
          state.pendingAction = a;
          out.push(`要删除第 ${a.page} 页吗？回复「确认」执行，「取消」放弃。`);
          continue;
        }
        applyOp(state.session, { type: 'delete_page', pageIndex: a.page - 1 }, { actor: 'agent' });
        out.push(`已删除第 ${a.page} 页`);
      } else if (a.type === 'pick_image') {
        document.getElementById('assetsBtn').click();
        out.push('已打开图片选择器（可多选）');
      } else if (a.type === 'fetch_image') {
        if (!platform.web || !platform.web.fetchImage) throw new Error('当前宿主不支持图片抓取');
        const j = await platform.web.fetchImage(a.url);
        if (!j || !j.dataUrl) throw new Error('没有拿到图片数据');
        const src = await compressDataUrl(j.dataUrl).catch(() => j.dataUrl);
        applyOp(
          state.session,
          {
            type: 'update_block',
            pageIndex: Math.min(Math.max(1, a.page), state.session.pages.length) - 1,
            block: 'media',
            value: [{ caption: a.caption || '网络图片', ratio: '16:9', src, source: a.url }],
          },
          { actor: 'agent' }
        );
        out.push(`已把网络图片放到第 ${a.page} 页（请确认版权）`);
      } else if (a.type === 'set_theme') {
        applyOp(state.session, { type: 'set_theme', theme: a.theme }, { actor: 'agent' });
        out.push(`主题已切到 ${a.theme}`);
      }
    } catch (e) {
      out.push(`「${a.type}」失败：${e.message}`);
    }
  }
  const txn = commitTransaction(target);
  if (txn.count > 1) out.push(`本次 ${txn.count} 处改动，Ctrl+Z 可一次撤销`);
  persist();
  render();
  return out;
}

/* ---------- 主 agent 的意图入口 ---------- */
async function handleIntent(payload) {
  const p = payload || {};
  if (p.action === 'create_deck' && p.topic) {
    await startGeneration(String(p.topic), Number(p.pages) || 8);
    return;
  }
  if (p.action === 'edit_page' && Number.isInteger(p.page)) {
    const idx = p.page - 1;
    const page = state.session.pages[idx];
    if (!page) {
      chatNote(`第 ${p.page} 页不存在（现在有 ${state.session.pages.length} 页）。`);
      return;
    }
    const note = chatNote(`收到：第 ${p.page} 页「${p.instruction || '改一改'}」…`);
    try {
      await revisePage({
        session: state.session,
        client: state.client,
        pageIndex: idx,
        instruction: p.instruction,
        topic: state.session.title,
      });
      state.active = idx;
      persist();
      render();
      note.textContent = `第 ${p.page} 页已按要求改好（可 Ctrl+Z 撤销）。`;
    } catch (e) {
      note.textContent = `第 ${p.page} 页改写失败：${e.message}`;
    }
    return;
  }
  if (p.action === 'restyle' && p.theme) {
    try {
      applyOp(state.session, { type: 'set_theme', theme: p.theme }, { actor: 'agent' });
      persist();
      render();
      chatNote(`主题已切换为 ${p.theme}。`);
    } catch (e) {
      chatNote(`换主题失败：${e.message}`);
    }
    return;
  }
  chatNote(`收到未识别的指令：${JSON.stringify(p).slice(0, 80)}`);
}

/* ---------- 启动 ---------- */
renderChat();

wireComposer();
platform.onIntent(handleIntent);
globalThis.__dsScreenshot = async (i = state.active) => {
  const page = snapshot(state.session).pages[i];
  return page ? pageToDataURL(page, state.session.theme) : null;
};
globalThis.__dsAgent = (goal, maxSteps = 16) => runAgentGoal(goal, maxSteps);
globalThis.__dsVision = (i = state.active) => reviewCurrentPage(i);
globalThis.__dsSetLayout = (i, hint) => {
  applyOp(state.session, { type: 'update_block', pageIndex: i, block: 'layoutHint', value: hint }, { actor: 'user' });
  persist();
  render();
};
render();

state.client.health().then((h) => {
  if (!h.llm) {
    chatNote('当前没配模型 key（/api/complete 返回 501），生成会失败；上面的演示数据可以直接编辑。', {
      persist: false,
    });
  }
});