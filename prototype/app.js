/* Deck Studio — 交互原型
 * 层级参考 PowerPoint：演示稿库 → 演示稿 → 母版(主题) → 版式(layout) → 页面 → 备注
 * 三段式视图：页面轨道 / 画布 / 对话。三者共享"焦点"（当前页 + 当前字段）。
 * 没有配置模型 key 时走演示模式（本地模板），配置后 /api/complete 走真模型。
 */

const $ = (s) => document.querySelector(s);

const THEMES = [
  { id: 'biz', label: '商务', swatch: '#0f1b33' },
  { id: 'minimal', label: '极简', swatch: '#ffffff' },
  { id: 'warm', label: '暖色', swatch: '#fff7ee' },
];

const EXAMPLES = [
  { label: '工作汇报', sub: 'Q4 增长策略复盘', topic: '给管理层汇报 Q4 增长策略复盘' },
  { label: '课程讲解', sub: '用生活例子讲复利', topic: '给高中生讲复利，用生活里的例子' },
  { label: '产品发布', sub: '面向创作者的笔记工具', topic: '发布一款面向创作者的桌面笔记工具' },
  { label: '年终总结', sub: '团队这一年', topic: '团队年终总结：一年做了什么、明年怎么走' },
];

const STARTERS = [
  '帮我做一份工作汇报，主题是',
  '帮我做一份课程讲解，主题是',
  '帮我做一份产品发布，主题是',
  '帮我做一份年终总结，主题是',
];

const LAYOUT_LABEL = { cover: '封面', section: '章节', bullets: '要点', compare: '对比', closing: '结尾' };
const STORAGE_KEY = 'deckstudio.library.v1';

const state = {
  library: [],
  currentId: null,
  active: 0,
  focus: null,
  busy: false,
  llm: false,
  undo: [],
  view: 'thumbs', // thumbs | outline
};

/* ---------------- 工具 ---------------- */

function h(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function uid() {
  return 'd' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
}

function currentDeck() {
  return state.library.find((d) => d.id === state.currentId) || null;
}

function loadLibrary() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) state.library = parsed;
    }
  } catch {
    /* file:// 或隐私模式下不可用，退回内存态 */
  }
}

function saveLibrary() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.library));
  } catch {
    /* 忽略：内存态仍可用 */
  }
}

function touch(deck) {
  if (deck) deck.updatedAt = Date.now();
}

function snapshot() {
  const d = currentDeck();
  if (!d) return;
  state.undo.push(JSON.stringify(d));
  if (state.undo.length > 30) state.undo.shift();
}

function undo() {
  const prev = state.undo.pop();
  if (!prev) return;
  const d = currentDeck();
  if (!d) return;
  Object.assign(d, JSON.parse(prev));
  saveLibrary();
  renderAll();
}

function toast(text, undoable = false) {
  const t = $('#toast');
  t.innerHTML = '';
  t.append(h('span', null, text));
  if (undoable) {
    const b = h('button', 'ghost', '撤销');
    b.onclick = () => {
      undo();
      hideToast();
    };
    t.append(b);
  }
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(hideToast, undoable ? 6000 : 2600);
}

function hideToast() {
  $('#toast').classList.add('hidden');
}

function fmtTime(ts) {
  const d = new Date(ts || Date.now());
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* ---------------- 演示稿库 ---------------- */

function newDeck(topic) {
  const deck = {
    id: uid(),
    title: topic || '未命名演示稿',
    theme: (currentDeck() && currentDeck().theme) || 'biz',
    updatedAt: Date.now(),
    slides: [],
  };
  state.library.unshift(deck);
  state.currentId = deck.id;
  state.active = 0;
  state.focus = null;
  saveLibrary();
  return deck;
}

function openDeck(id) {
  state.currentId = id;
  state.active = 0;
  state.focus = null;
  state.undo = [];
  renderAll();
}

function closeDeck() {
  state.currentId = null;
  state.active = 0;
  state.focus = null;
  state.undo = [];
  renderAll();
}

function deleteDeck(id) {
  const idx = state.library.findIndex((d) => d.id === id);
  if (idx < 0) return;
  const [removed] = state.library.splice(idx, 1);
  if (state.currentId === id) closeDeck();
  saveLibrary();
  renderAll();
  toast(`已删除「${removed.title}」`, false);
}

/* ---------------- 幻灯片渲染 ---------------- */

function editField(node, slideIdx, field, extra) {
  node.contentEditable = 'plaintext-only';
  node.spellcheck = false;
  node.dataset.field = field;
  if (extra != null) node.dataset.extra = String(extra);
  node.addEventListener('focus', () => setFocus(slideIdx, field, extra));
  node.addEventListener('blur', () => commitField(node, slideIdx, field, extra));
  node.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      node.blur();
    }
  });
  return node;
}

function commitField(node, slideIdx, field, extra) {
  const deck = currentDeck();
  const slide = deck && deck.slides[slideIdx];
  if (!slide) return;
  const text = (node.textContent || '').trim();
  if (field === 'title') slide.title = text;
  if (field === 'subtitle') slide.subtitle = text;
  if (field === 'bullets' && extra != null) slide.bullets[extra] = text;
  if (field === 'column-heading' && extra != null) slide.columns[extra].heading = text;
  if (field === 'column-bullets' && extra != null) {
    const [c, i] = String(extra).split(':').map(Number);
    slide.columns[c].bullets[i] = text;
  }
  if (field === 'notes') slide.notes = text;
  touch(deck);
  saveLibrary();
  if (state.view === 'thumbs') renderRail();
}

function renderSlideNode(slide, idx, theme) {
  const s = h('div', `slide layout-${slide.layout}`);
  s.dataset.theme = theme;

  if (slide.layout === 'cover') {
    s.append(h('div', 'rule'));
    if (slide.kicker) s.append(h('div', 'kicker', slide.kicker));
    const title = h('h1', null, slide.title);
    editField(title, idx, 'title');
    s.append(title);
    if (slide.subtitle) {
      const sub = h('div', 'sub', slide.subtitle);
      editField(sub, idx, 'subtitle');
      s.append(sub);
    }
    if (slide.meta) s.append(h('div', 'meta', slide.meta));
  }

  if (slide.layout === 'section') {
    s.append(h('div', 'num', slide.num || '01'));
    const title = h('h1', null, slide.title);
    editField(title, idx, 'title');
    s.append(title);
  }

  if (slide.layout === 'bullets') {
    const title = h('h2', null, slide.title);
    editField(title, idx, 'title');
    s.append(title);
    const ul = h('ul');
    (slide.bullets || []).forEach((b, i) => {
      const li = h('li');
      li.append(editField(h('span', null, b), idx, 'bullets', i));
      ul.append(li);
    });
    s.append(ul);
  }

  if (slide.layout === 'compare') {
    const title = h('h2', null, slide.title);
    editField(title, idx, 'title');
    s.append(title);
    const cols = h('div', 'cols');
    (slide.columns || []).forEach((col, c) => {
      const box = h('div', 'col');
      box.append(editField(h('h3', null, col.heading), idx, 'column-heading', c));
      const ul = h('ul');
      (col.bullets || []).forEach((b, i) => {
        const li = h('li');
        li.append(editField(h('span', null, b), idx, 'column-bullets', `${c}:${i}`));
        ul.append(li);
      });
      box.append(ul);
      cols.append(box);
    });
    s.append(cols);
  }

  if (slide.layout === 'closing') {
    const title = h('h1', null, slide.title);
    editField(title, idx, 'title');
    s.append(title);
    if (slide.subtitle) {
      const sub = h('div', 'sub', slide.subtitle);
      editField(sub, idx, 'subtitle');
      s.append(sub);
    }
  }

  return s;
}

/* ---------------- 列表页 ---------------- */

function renderHome() {
  const slide = h('div', 'slide layout-home');
  slide.dataset.theme = 'minimal';

  const home = h('div', 'home');
  const head = h('div', 'home-head');
  head.append(h('h1', 'home-title', '我的演示稿'));
  head.append(h('div', 'home-sub', '说一句话就开始，或者打开之前的稿子继续改。'));
  home.append(head);

  const starters = h('div', 'starter-row');
  EXAMPLES.forEach((ex) => {
    const b = h('button', 'example');
    b.append(h('span', 'ex-label', ex.label), h('span', 'ex-sub', ex.sub));
    b.onclick = () => generate(ex.topic);
    starters.append(b);
  });
  home.append(starters);

  if (state.library.length) {
    home.append(h('div', 'home-kicker', `最近编辑 · ${state.library.length}`));
    const grid = h('div', 'deck-grid');
    state.library
      .slice()
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .forEach((deck) => {
        const card = h('button', 'deck-card');
        const mini = h('div', 'deck-mini');
        mini.dataset.theme = deck.theme;
        mini.append(h('span', 'mini-title', deck.title));
        const meta = h('div', 'deck-meta');
        meta.append(h('span', null, `${deck.slides.length} 页 · ${fmtTime(deck.updatedAt)}`));
        const del = h('span', 'deck-del', '删除');
        del.onclick = (e) => {
          e.stopPropagation();
          deleteDeck(deck.id);
        };
        meta.append(del);
        card.append(mini, meta);
        card.onclick = () => openDeck(deck.id);
        grid.append(card);
      });
    home.append(grid);
  } else {
    home.append(h('div', 'home-empty', '还没有演示稿。点上面的示例，或者直接在右侧告诉我主题。'));
  }

  slide.append(home);
  return slide;
}

/* ---------------- 视图 ---------------- */

function renderStage() {
  const stage = $('#stage');
  stage.innerHTML = '';

  if (!state.currentId) {
    stage.append(renderHome());
  } else {
    const deck = currentDeck();
    const slide = deck && deck.slides[state.active];
    if (!slide) {
      const empty = h('div', 'slide layout-empty');
      empty.dataset.theme = 'minimal';
      empty.append(h('div', 'sub', '这份演示稿还没有页面，跟我说说主题，我来加。'));
      stage.append(empty);
    } else {
      stage.append(renderSlideNode(slide, state.active, deck.theme));
    }
  }

  updateChrome();
  scaleStage();
}

function renderRail() {
  const rail = $('#rail');
  rail.innerHTML = '';
  const deck = currentDeck();
  if (!deck) return;

  if (state.view === 'outline') {
    deck.slides.forEach((slide, i) => {
      const row = h('div', 'orow');
      row.dataset.active = String(i === state.active);
      row.append(h('span', 'ono', String(i + 1).padStart(2, '0')));
      row.append(h('span', 'olay', LAYOUT_LABEL[slide.layout] || slide.layout));
      row.append(h('span', 'ott', slide.title || '（无标题）'));
      row.onclick = () => {
        state.active = i;
        renderAll();
      };
      rail.append(row);
    });
    const add = h('button', 'oadd', '＋ 新页');
    add.onclick = () => addSlide(deck.slides.length - 1);
    rail.append(add);
    return;
  }

  deck.slides.forEach((slide, i) => {
    const t = h('div', 'thumb');
    t.dataset.active = String(i === state.active);
    const inner = h('div', 'thumb-inner');
    inner.append(renderSlideNode(slide, i, deck.theme));
    t.append(inner, h('span', 'idx', String(i + 1)));
    t.onclick = () => {
      state.active = i;
      state.focus = null;
      renderAll();
    };
    rail.append(t);
  });
}

function renderNotes() {
  const wrap = $('#notesWrap');
  const deck = currentDeck();
  const slide = deck && deck.slides[state.active];
  if (!slide) {
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  const box = $('#notes');
  if (box.dataset.for !== `${state.currentId}:${state.active}`) {
    box.dataset.for = `${state.currentId}:${state.active}`;
    box.textContent = slide.notes || '';
  }
}

function updateChrome() {
  const inDeck = Boolean(state.currentId);
  $('#main').classList.toggle('is-home', !inDeck);
  $('#backBtn').classList.toggle('hidden', !inDeck);
  $('#viewToggle').classList.toggle('hidden', !inDeck);
  const title = $('#deckTitle');
  title.classList.toggle('hidden', !inDeck);

  const deck = currentDeck();
  if (deck) {
    if (document.activeElement !== title) title.value = deck.title;
    $('#pageLabel').textContent = deck.slides.length
      ? `第 ${state.active + 1} / ${deck.slides.length} 页`
      : '空演示稿';
  } else {
    $('#pageLabel').textContent = `演示稿列表 · ${state.library.length} 份`;
  }
}

function renderAll() {
  updateChrome();
  renderRail();
  renderStage();
  renderNotes();
  syncThemeButtons();
}

function syncThemeButtons() {
  const deck = currentDeck();
  const active = deck ? deck.theme : 'biz';
  document.querySelectorAll('#themes button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.theme === active));
  });
}


/* ---------------- 缩放 ---------------- */

function scaleStage() {
  const outer = document.querySelector('.stage-outer');
  const stage = $('#stage');
  if (!outer || !stage) return;
  const w = outer.clientWidth - 48;
  const hgt = outer.clientHeight - 24;
  const k = Math.min(w / 1280, hgt / 720, 1);
  stage.style.transform = `scale(${k})`;
  stage.style.margin = `${Math.max(0, (hgt - 720 * k) / 2)}px 0`;
}

/* ---------------- 焦点 ---------------- */

function setFocus(slideIdx, field, extra) {
  state.focus = { slide: slideIdx, field, extra };
  document.querySelectorAll('.sel').forEach((n) => n.classList.remove('sel'));
  const sel = `#stage [data-field="${field}"]${extra != null ? `[data-extra="${extra}"]` : ''}`;
  const node = document.querySelector(sel);
  if (node && field !== 'notes') node.classList.add('sel');

  const label = {
    title: '标题',
    subtitle: '副标题',
    bullets: '要点',
    'column-heading': '栏标题',
    'column-bullets': '栏内容',
  }[field] || field;

  const chip = $('#focusChip');
  chip.classList.remove('hidden');
  chip.textContent = `第 ${slideIdx + 1} 页 · ${label} ✕`;
  chip.onclick = () => {
    state.focus = null;
    chip.classList.add('hidden');
    document.querySelectorAll('.sel').forEach((n) => n.classList.remove('sel'));
    updatePlaceholder();
  };
  updatePlaceholder();
}

function updatePlaceholder() {
  const input = $('#input');
  if (!state.focus) {
    input.placeholder = state.currentId
      ? '说说你想怎么改，比如：把第 3 页改成对比表'
      : '说说你想讲什么，比如：给管理层汇报 Q4 增长策略';
    return;
  }
  const label = { title: '标题', subtitle: '副标题', bullets: '要点', 'column-heading': '栏标题', 'column-bullets': '栏内容' }[state.focus.field];
  input.placeholder = `针对「第 ${state.focus.slide + 1} 页 · ${label}」继续修改…`;
}

/* ---------------- 对话 ---------------- */

function pushMsg(role, text) {
  const log = $('#chatLog');
  const m = h('div', `msg ${role}`, text);
  log.append(m);
  log.scrollTop = log.scrollHeight;
  return m;
}

const pushBot = (text) => pushMsg('bot', text);
const pushNote = (text) => pushMsg('note', text);

function pushWelcome() {
  pushBot('你好，我是 Deck Studio。\n先说说你想讲什么，我给你出结构，再逐页填内容。');
  const log = $('#chatLog');
  const chips = h('div', 'chips');
  STARTERS.forEach((s) => {
    const b = h('button', 'chip-btn', s.replace('，主题是', ''));
    b.onclick = () => {
      const input = $('#input');
      input.value = s;
      input.focus();
      input.dispatchEvent(new Event('input'));
    };
    chips.append(b);
  });
  log.append(chips);
  log.scrollTop = log.scrollHeight;
}

/* ---------------- 生成 ---------------- */

function makeDeckContent(topic) {
  const t = topic.trim() || '未命名主题';
  return {
    title: t,
    slides: [
      {
        layout: 'cover',
        kicker: 'DECK STUDIO',
        title: t,
        subtitle: '由 AI 生成的大纲与文案 · 可在对话里逐页修改',
        meta: '2026 · 内部评审',
      },
      { layout: 'section', num: '01', title: '为什么是现在' },
      {
        layout: 'bullets',
        title: '三个关键判断',
        bullets: [
          '需求已经存在，但被"做一版 PPT 要一天"的成本压住',
          '真正卡住的不是排版，而是"先想清楚讲什么"',
          '谁能把"想清楚"这件事变成对话，谁就拿到入口',
        ],
        notes: '这一页是全场的地基：先把"贵"和"想不清"这两个痛点钉死。',
      },
      {
        layout: 'bullets',
        title: '我们怎么做',
        bullets: [
          '一句话进，结构化大纲出，先对齐结构再谈视觉',
          '逐页生成，单页可重算，改一页不动全文',
          '对话里直接改：说"第 3 页换成对比"，当场生效',
        ],
      },
      {
        layout: 'compare',
        title: '两种做法',
        columns: [
          { heading: '一次生成到底', bullets: ['上手快', '风格会漂', '改一页要重来'] },
          { heading: '结构 + 逐页', bullets: ['先对齐再细化', '风格锁定在版式里', '局部可重算'] },
        ],
      },
      { layout: 'closing', title: '谢谢', subtitle: '问题与讨论' },
    ],
  };
}

async function llmJSON(messages, maxTokens = 1600) {
  const r = await fetch('/api/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, maxTokens }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.message || j.error || 'llm error');
  return j;
}

function parseJSON(text) {
  const cleaned = text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  return JSON.parse(cleaned.slice(start, end + 1));
}

async function generateFromLLM(topic) {
  const sys = [
    '你是资深演示结构顾问。请为给定主题设计一份 6-8 页的中文 PPT 大纲与文案。',
    '只输出 JSON，不要解释。结构：',
    '{"title":string,"slides":[',
    ' {"layout":"cover","kicker":string,"title":string,"subtitle":string,"meta":string},',
    ' {"layout":"section","num":"01","title":string},',
    ' {"layout":"bullets","title":string,"bullets":[string,string,string],"notes":string},',
    ' {"layout":"compare","title":string,"columns":[{"heading":string,"bullets":[string,string]},{"heading":string,"bullets":[string,string]}]},',
    ' {"layout":"closing","title":string,"subtitle":string}]}',
    '约束：每页标题 ≤ 18 字；要点 ≤ 3 条且每条 ≤ 28 字；必须包含 1 个 cover、1 个 closing、至少 1 个 compare。',
  ].join('\n');

  const out = await llmJSON([
    { role: 'system', content: sys },
    { role: 'user', content: `主题：${topic}。受众：通用职场。语气：克制、具体、不说空话。` },
  ], 1800);
  const data = parseJSON(out.text);
  if (!data.slides || !data.slides.length) throw new Error('模型没有返回 slides');
  return { title: data.title || topic, slides: data.slides };
}

async function generate(topic, silent = false) {
  if (state.busy) return;
  const t = (topic || '').trim();
  if (t.length < 2) {
    toast('再说具体一点，比如：给管理层汇报 Q4 增长策略');
    return;
  }

  if (!silent) pushMsg('user', `帮我做一份 PPT：${t}`);

  const deck = newDeck(t);
  state.busy = true;
  pushNote('正在想结构…');
  renderAll();

  let content;
  try {
    content = state.llm ? await generateFromLLM(t) : makeDeckContent(t);
  } catch (e) {
    pushNote(`模型调用失败：${e.message}，已退回本地模板`);
    content = makeDeckContent(t);
  }

  deck.title = content.title || t;
  deck.slides = [];
  const progress = pushNote('开始逐页生成…');
  const total = content.slides.length;

  for (let i = 0; i < content.slides.length; i++) {
    await new Promise((r) => setTimeout(r, 80));
    deck.slides.push(content.slides[i]);
    state.active = Math.min(state.active, i);
    renderAll();
    progress.textContent = `已生成 ${i + 1} / ${total} 页`;
  }

  touch(deck);
  saveLibrary();
  renderAll();
  progress.textContent = `完成，共 ${total} 页。`;
  pushBot('大纲和文案已经出来了。你可以：\n· 直接双击画布上的文字改\n· 或者告诉我"第 3 页改成对比表"');
  state.busy = false;
}

/* ---------------- 指令 ---------------- */

const CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

function parsePageIndex(text) {
  const m = text.match(/第\s*([0-9]+|[一二三四五六七八九十]+)\s*页/);
  if (!m) return null;
  const raw = m[1];
  const n = /^[0-9]+$/.test(raw) ? Number(raw) : CN_NUM[raw];
  return n ? n - 1 : null;
}

function targetSlide(text, deck) {
  const idx = parsePageIndex(text);
  if (idx != null && deck.slides[idx]) return idx;
  if (state.focus != null) return state.focus.slide;
  return state.active;
}

function readFocusValue(slide, f) {
  if (!slide) return '';
  if (f.field === 'title') return slide.title || '';
  if (f.field === 'subtitle') return slide.subtitle || '';
  if (f.field === 'bullets') return (slide.bullets || [])[f.extra] ?? '';
  if (f.field === 'column-heading') return (slide.columns || [])[f.extra]?.heading ?? '';
  if (f.field === 'column-bullets') {
    const [c, i] = String(f.extra).split(':').map(Number);
    return (slide.columns || [])[c]?.bullets?.[i] ?? '';
  }
  return '';
}

function writeFocusValue(slide, f, value) {
  if (!slide) return;
  if (f.field === 'title') slide.title = value;
  else if (f.field === 'subtitle') slide.subtitle = value;
  else if (f.field === 'bullets') slide.bullets[f.extra] = value;
  else if (f.field === 'column-heading') slide.columns[f.extra].heading = value;
  else if (f.field === 'column-bullets') {
    const [c, i] = String(f.extra).split(':').map(Number);
    slide.columns[c].bullets[i] = value;
  }
}

function addSlide(afterIdx) {
  const deck = currentDeck();
  if (!deck) return;
  snapshot();
  const at = Math.max(0, Math.min(afterIdx + 1, deck.slides.length));
  deck.slides.splice(at, 0, { layout: 'bullets', title: '新的一页', bullets: ['要点一', '要点二'], notes: '' });
  state.active = at;
  touch(deck);
  saveLibrary();
  renderAll();
  toast('已插入一页', true);
}

function shortenBullets(slide) {
  const short = (s) => (s.length > 16 ? s.slice(0, 15) + '…' : s);
  if (slide.layout === 'bullets') slide.bullets = slide.bullets.map(short).slice(0, 3);
  if (slide.layout === 'compare') {
    slide.columns = slide.columns.map((c) => ({ heading: short(c.heading), bullets: c.bullets.map(short).slice(0, 3) }));
  }
  return slide;
}

function toCompare(slide) {
  if (slide.layout === 'compare') return slide;
  const bullets = slide.bullets || [slide.title];
  const mid = Math.ceil(bullets.length / 2) || 1;
  return {
    layout: 'compare',
    title: slide.title,
    columns: [
      { heading: '现状', bullets: bullets.slice(0, mid) },
      { heading: '下一步', bullets: bullets.slice(mid).length ? bullets.slice(mid) : ['待补充'] },
    ],
  };
}

async function handleCommand(text) {
  const t = (text || '').trim();
  if (!t) return;
  pushMsg('user', t);

  // 列表页：第一句话就是主题
  if (!state.currentId) {
    const topic = t
      .replace(/^(帮我|请|麻烦)?\s*(做|来|生成|整)?\s*(一份|一个|个)?\s*(关于)?/, '')
      .replace(/(的)?\s*(ppt|PPT|幻灯片|演示文稿)$/, '')
      .trim();
    if (topic.length < 2) {
      pushBot('再说具体一点？比如「给管理层汇报 Q4 增长策略」，或者点画布上的示例。');
      return;
    }
    await generate(topic, true);
    return;
  }

  const deck = currentDeck();
  if (!deck) return;

  if (/^(生成|做一份|帮我做|来一份|重新做)/.test(t)) {
    const topic = t.replace(/^(生成|做一份|帮我做|来一份|重新做)(一份)?(关于)?/, '').replace(/(的)?(ppt|PPT)$/, '').trim();
    if (topic.length >= 2) {
      closeDeck();
      await generate(topic, true);
      return;
    }
  }

  if (!deck.slides.length) {
    await generate(t.replace(/^(帮我|请)?\s*(做|来|生成)?\s*(一份)?/, '').trim() || t, true);
    return;
  }

  const idx = targetSlide(t, deck);
  const slide = deck.slides[idx];
  const pageNo = idx + 1;

  const wantsRewrite = /(短一点|再短|精简|简洁|换个说法|改写|重写|更专业|更口语)/.test(t);
  if (wantsRewrite && state.focus && state.focus.slide === idx) {
    const f = state.focus;
    snapshot();
    const fieldName = { title: '标题', subtitle: '副标题', bullets: '要点', 'column-heading': '栏标题', 'column-bullets': '栏内容' }[f.field];

    if (state.llm) {
      try {
        pushNote('正在改写选中的这一段…');
        const current = readFocusValue(slide, f);
        const out = await llmJSON([
          { role: 'system', content: '你在改写 PPT 里的一小段文字。只输出改写后的纯文本，不要引号、不要解释。' },
          { role: 'user', content: `这是第 ${pageNo} 页的${fieldName}：${current}\n要求：${t}。保持原意，长度不超过 24 字。` },
        ], 200);
        writeFocusValue(slide, f, out.text.trim().replace(/^["「]|["」]$/g, ''));
        touch(deck);
        saveLibrary();
        renderAll();
        pushBot(`第 ${pageNo} 页的${fieldName}已改：${readFocusValue(slide, f)}`);
        toast('已改写选中段', true);
      } catch (e) {
        pushBot(`改写失败：${e.message}`);
      }
      return;
    }

    const short = (s) => (s.length > 14 ? s.slice(0, 13) + '…' : s);
    writeFocusValue(slide, f, short(readFocusValue(slide, f)));
    touch(deck);
    saveLibrary();
    renderAll();
    pushBot('已把选中的那段缩短。只动了这一处，其余不变。');
    toast('已改写选中段', true);
    return;
  }

  if (/(删|删除|去掉)/.test(t) && /页/.test(t)) {
    if (deck.slides.length <= 1) {
      pushBot('只剩一页了，再删就空了。要重做的话说「重新做一份…」。');
      return;
    }
    snapshot();
    deck.slides.splice(idx, 1);
    state.active = Math.max(0, Math.min(state.active, deck.slides.length - 1));
    touch(deck);
    saveLibrary();
    renderAll();
    pushBot(`已删除第 ${pageNo} 页。`);
    toast(`已删除第 ${pageNo} 页`, true);
    return;
  }

  if (/(对比|两栏|左右)/.test(t)) {
    snapshot();
    deck.slides[idx] = toCompare(slide);
    state.active = idx;
    touch(deck);
    saveLibrary();
    renderAll();
    pushBot(`第 ${pageNo} 页已换成对比版式（左：现状 / 右：下一步）。要改小标题直接双击。`);
    pushNote('变更：版式 要点 → 对比');
    toast('已换成对比版式', true);
    return;
  }

  if (/(精简|短一点|简洁|太啰嗦)/.test(t)) {
    snapshot();
    deck.slides[idx] = shortenBullets(slide);
    state.active = idx;
    touch(deck);
    saveLibrary();
    renderAll();
    pushBot(`第 ${pageNo} 页已压缩到更短的表述。`);
    toast('已精简', true);
    return;
  }

  if (/(加|新增|插入)(一)?页/.test(t)) {
    addSlide(idx);
    pushBot(`已在第 ${pageNo} 页后插入一页，标题和要点可以直接改。`);
    return;
  }

  if (/(换个|换一个|改成).*(标题)/.test(t) || /标题.*(改|换)/.test(t)) {
    const m = t.match(/[「"“](.+?)[」"”]/);
    if (m) {
      snapshot();
      deck.slides[idx].title = m[1];
      touch(deck);
      saveLibrary();
      renderAll();
      pushBot(`第 ${pageNo} 页标题改为「${m[1]}」。`);
      toast('已更新标题', true);
      return;
    }
    pushBot('把新标题写在引号里，例如：第 2 页标题改成「三条主线」');
    return;
  }

  if (state.llm) {
    try {
      pushNote('正在让模型改写这一页…');
      const out = await llmJSON([
        { role: 'system', content: '你在改写 PPT 单页。只输出 JSON，字段与原页面一致（layout/title/subtitle/bullets/columns 中的相关项），不要解释。' },
        { role: 'user', content: `当前页 JSON：${JSON.stringify(slide)}\n修改要求：${t}` },
      ], 900);
      const patch = parseJSON(out.text);
      snapshot();
      deck.slides[idx] = { ...slide, ...patch };
      state.active = idx;
      touch(deck);
      saveLibrary();
      renderAll();
      pushBot(`第 ${pageNo} 页已按你的要求改好。`);
      toast('已更新这一页', true);
    } catch (e) {
      pushBot(`改写失败：${e.message}`);
    }
    return;
  }

  pushBot('我还没接上模型，只能做这几件事：\n· 第 N 页改成对比表\n· 第 N 页精简一点\n· 第 N 页后加一页\n· 第 N 页删掉\n· 第 N 页标题改成「…」\n· 选中某块文字后说"再短一点"');
}

/* ---------------- 初始化 ---------------- */

function init() {
  const themes = $('#themes');
  THEMES.forEach((th) => {
    const b = h('button');
    b.style.background = th.swatch;
    b.title = th.label;
    b.dataset.theme = th.id;
    b.onclick = () => {
      const deck = currentDeck();
      if (!deck) {
        toast('先打开一份演示稿再换主题');
        return;
      }
      deck.theme = th.id;
      touch(deck);
      saveLibrary();
      renderAll();
    };
    themes.append(b);
  });

  $('#backBtn').onclick = () => closeDeck();
  $('#newBtn').onclick = () => {
    closeDeck();
    $('#input').focus();
  };

  const title = $('#deckTitle');
  title.addEventListener('input', () => {
    const deck = currentDeck();
    if (!deck) return;
    deck.title = title.value;
    touch(deck);
    saveLibrary();
  });

  document.querySelectorAll('#viewToggle button').forEach((b) => {
    b.onclick = () => {
      state.view = b.dataset.view;
      document.querySelectorAll('#viewToggle button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      renderRail();
    };
  });

  const input = $('#input');
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = Math.min(120, input.scrollHeight) + 'px';
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      const v = input.value;
      input.value = '';
      input.style.height = 'auto';
      handleCommand(v);
    }
  });
  $('#sendBtn').onclick = () => {
    const v = input.value;
    input.value = '';
    input.style.height = 'auto';
    handleCommand(v);
  };

  $('#notes').addEventListener('blur', () => {
    const deck = currentDeck();
    const slide = deck && deck.slides[state.active];
    if (!slide) return;
    slide.notes = $('#notes').textContent.trim();
    touch(deck);
    saveLibrary();
  });

  $('#exportBtn').onclick = () => toast('导出在 M1 接 pptxgenjs 后启用');

  loadLibrary();
  renderAll();
  scaleStage();
  new ResizeObserver(scaleStage).observe(document.querySelector('.stage-outer'));
  window.addEventListener('resize', scaleStage);

  pushWelcome();

  fetch('/api/health')
    .then((r) => r.json())
    .then((j) => {
      state.llm = Boolean(j.llm);
      const chip = $('#modeChip');
      chip.textContent = j.llm ? `真模型 · ${j.model}` : '演示模式 · 未配置 key';
      chip.classList.toggle('live', Boolean(j.llm));
    })
    .catch(() => {
      const chip = $('#modeChip');
      chip.textContent = '演示模式 · 离线';
    });
}

document.addEventListener('DOMContentLoaded', init);
