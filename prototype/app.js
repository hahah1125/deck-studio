/* Deck Studio — 交互原型
 * 三段式：页面轨道 / 画布 / 对话。三者共享一个"焦点"（当前页 + 当前字段）。
 * 没有配置模型 key 时走演示模式（本地模板），配置后 /api/complete 走真模型。
 */

const $ = (s) => document.querySelector(s);

const state = {
  deck: { title: '', theme: 'biz', slides: [] },
  active: 0,
  focus: null, // { slide: index, field: 'title' | 'bullets' | 'column', index?: number }
  busy: false,
  llm: false,
  undo: [],
};

const THEMES = [
  { id: 'biz', label: '商务', swatch: '#0f1b33' },
  { id: 'minimal', label: '极简', swatch: '#ffffff' },
  { id: 'warm', label: '暖色', swatch: '#fff7ee' },
];

// 起始示例：点一下直接生成，是"入口在交互里"的最短路径
const EXAMPLES = [
  { label: '工作汇报', sub: 'Q4 增长策略复盘', topic: '给管理层汇报 Q4 增长策略复盘' },
  { label: '课程讲解', sub: '用生活例子讲复利', topic: '给高中生讲复利，用生活里的例子' },
  { label: '产品发布', sub: '面向创作者的笔记工具', topic: '发布一款面向创作者的桌面笔记工具' },
  { label: '年终总结', sub: '团队这一年', topic: '团队年终总结：一年做了什么、明年怎么走' },
];

// 输入框里的句式模板：点了只填入、不直接生成，留给用户补主题
const STARTERS = [
  '帮我做一份工作汇报，主题是',
  '帮我做一份课程讲解，主题是',
  '帮我做一份产品发布，主题是',
  '帮我做一份年终总结，主题是',
];

const CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

/* ---------------- 基础工具 ---------------- */

function h(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function snapshot() {
  state.undo.push(JSON.stringify(state.deck));
  if (state.undo.length > 30) state.undo.shift();
}

function toast(text, undoable = false) {
  const t = $('#toast');
  t.innerHTML = '';
  t.append(h('span', null, text));
  if (undoable && state.undo.length) {
    const b = h('button', 'ghost', '撤销');
    b.onclick = () => {
      const prev = state.undo.pop();
      if (prev) {
        state.deck = JSON.parse(prev);
        renderAll();
      }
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

/* ---------------- 渲染：幻灯片 ---------------- */

function slideChrome(slide) {
  const s = h('div', `slide layout-${slide.layout}`);
  s.dataset.theme = state.deck.theme;
  return s;
}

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
  const slide = state.deck.slides[slideIdx];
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
  renderRail();
}

function renderSlideNode(slide, idx) {
  const s = slideChrome(slide);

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
      const span = h('span', null, b);
      editField(span, idx, 'bullets', i);
      li.append(span);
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
      const hd = h('h3', null, col.heading);
      editField(hd, idx, 'column-heading', c);
      box.append(hd);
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

function renderEmptyState() {
  const slide = h('div', 'slide layout-empty');
  slide.dataset.theme = 'minimal';

  const card = h('div', 'start-card');
  card.append(h('div', 'start-kicker', '从这里开始'));
  card.append(h('h1', 'start-title', '想讲一个什么故事？'));

  const grid = h('div', 'start-examples');
  EXAMPLES.forEach((ex) => {
    const b = h('button', 'example');
    b.append(h('span', 'ex-label', ex.label), h('span', 'ex-sub', ex.sub));
    b.onclick = () => generate(ex.topic);
    grid.append(b);
  });
  card.append(grid);
  card.append(h('div', 'start-hint', '也可以直接在右侧告诉我，比如「给投资人讲我们的增长模型」'));

  slide.append(card);
  return slide;
}

function renderStage() {
  const stage = $('#stage');
  stage.innerHTML = '';
  const slide = state.deck.slides[state.active];
  if (!slide) {
    stage.append(renderEmptyState());
  } else {
    stage.append(renderSlideNode(slide, state.active));
  }
  $('#pageLabel').textContent = state.deck.slides.length
    ? `第 ${state.active + 1} / ${state.deck.slides.length} 页`
    : '第 0 / 0 页';
  scaleStage();
}

function renderRail() {
  const rail = $('#rail');
  rail.innerHTML = '';
  state.deck.slides.forEach((slide, i) => {
    const t = h('div', 'thumb');
    t.dataset.active = String(i === state.active);
    const inner = h('div', 'thumb-inner');
    inner.append(renderSlideNode(slide, i));
    const badge = h('span', 'idx', String(i + 1));
    t.append(inner, badge);
    t.onclick = () => {
      state.active = i;
      state.focus = null;
      renderAll();
    };
    rail.append(t);
  });
}

function scaleStage() {
  const outer = document.querySelector('.stage-outer');
  const stage = $('#stage');
  if (!outer || !stage) return;
  const w = outer.clientWidth - 48;
  const hgt = outer.clientHeight - 32;
  const k = Math.min(w / 1280, hgt / 720, 1);
  stage.style.transform = `scale(${k})`;
  stage.style.margin = `${Math.max(0, (hgt - 720 * k) / 2)}px 0`;
}

/* ---------------- 焦点 ---------------- */

function setFocus(slideIdx, field, extra) {
  state.focus = { slide: slideIdx, field, extra };
  document.querySelectorAll('.sel').forEach((n) => n.classList.remove('sel'));
  const node = document.querySelector(`#stage [data-field="${field}"]${extra != null ? `[data-extra="${extra}"]` : ''}`);
  if (node) node.classList.add('sel');

  const slide = state.deck.slides[slideIdx];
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
    input.placeholder = '说说你想讲什么，比如：给管理层汇报 Q4 增长策略';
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

function pushBot(text) {
  return pushMsg('bot', text);
}

function pushNote(text) {
  return pushMsg('note', text);
}

// 欢迎语 + 句式模板：入口在对话里，点一下只是把句式填进输入框，主题仍由用户补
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

function renderAll() {
  renderRail();
  renderStage();
}

/* ---------------- 内容生成 ---------------- */

function makeDeck(topic) {
  const t = topic.trim() || '未命名主题';
  return {
    title: t,
    theme: state.deck.theme,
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
  const cleaned = text.replace(/^```(?:json)?/i, '').replace(/```$/,'').trim();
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
    ' {"layout":"bullets","title":string,"bullets":[string,string,string]},',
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
  return { title: data.title || topic, theme: state.deck.theme, slides: data.slides };
}

async function generate(topic) {
  if (state.busy) return;
  const t = topic.trim();
  if (!t) {
    toast('先写一个主题');
    return;
  }
  state.busy = true;
  snapshot();

  pushMsg('user', `帮我做一份 PPT：${t}`);
  const progress = pushNote('正在想结构…');

  let deck;
  try {
    deck = state.llm ? await generateFromLLM(t) : makeDeck(t);
  } catch (e) {
    progress.textContent = `模型调用失败：${e.message}，已退回演示模板`;
    deck = makeDeck(t);
  }

  state.deck = { title: deck.title, theme: state.deck.theme, slides: [] };
  state.active = 0;
  renderAll();

  const total = deck.slides.length;
  for (let i = 0; i < deck.slides.length; i++) {
    await new Promise((r) => setTimeout(r, 90));
    state.deck.slides.push(deck.slides[i]);
    if (i === 0) {
      state.active = 0;
    }
    renderAll();
    progress.textContent = `已生成 ${i + 1} / ${total} 页`;
  }

  progress.textContent = `完成，共 ${total} 页。`;
  pushBot('大纲和文案已经出来了。你可以：\n· 直接双击画布上的文字改\n· 或者告诉我"第 3 页改成对比表"');
  state.busy = false;
}

/* ---------------- 指令解析 ---------------- */

function parsePageIndex(text) {
  const m = text.match(/第\s*([0-9]+|[一二三四五六七八九十]+)\s*页/);
  if (!m) return null;
  const raw = m[1];
  const n = /^[0-9]+$/.test(raw) ? Number(raw) : CN_NUM[raw];
  if (!n) return null;
  return n - 1;
}

function targetSlide(text) {
  const idx = parsePageIndex(text);
  if (idx != null && state.deck.slides[idx]) return idx;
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
  const t = text.trim();
  if (!t) return;

  pushMsg('user', t);

  // 空状态下，第一句话就是主题——入口在这条对话里，不在表单里
  if (!state.deck.slides.length) {
    const topic = t
      .replace(/^(帮我|请|麻烦)?\s*(做|来|生成|整)?\s*(一份|一个|个)?\s*(关于)?/, '')
      .replace(/(的)?\s*(ppt|PPT|幻灯片|演示文稿)$/, '')
      .trim();
    if (topic.length < 2) {
      pushBot('再说具体一点？比如「给管理层汇报 Q4 增长策略」，或者点画布上的示例。');
      return;
    }
    await generate(topic);
    return;
  }

  if (/^(生成|做一份|帮我做|来一份|重新做)/.test(t)) {
    const topic = t.replace(/^(生成|做一份|帮我做|来一份|重新做)(一份)?(关于)?/, '').replace(/(的)?(ppt|PPT)$/, '').trim();
    if (topic.length >= 2) {
      await generate(topic);
      return;
    }
  }

  const idx = targetSlide(t);
  const slide = state.deck.slides[idx];
  const pageNo = idx + 1;

  // 焦点优先：选中某个字段时，"短一点 / 换个说法"只作用于它
  const wantsRewrite = /(短一点|再短|精简|简洁|换个说法|改写|重写|更专业|更口语)/.test(t);
  if (wantsRewrite && state.focus && state.focus.slide === idx) {
    const f = state.focus;
    snapshot();

    if (state.llm) {
      try {
        pushNote('正在改写选中的这一段…');
        const fieldName = { title: '标题', subtitle: '副标题', bullets: '要点', 'column-heading': '栏标题', 'column-bullets': '栏内容' }[f.field];
        const current = readFocusValue(slide, f);
        const out = await llmJSON([
          { role: 'system', content: '你在改写 PPT 里的一小段文字。只输出改写后的纯文本，不要引号、不要解释。' },
          { role: 'user', content: `这是第 ${pageNo} 页的${fieldName}：${current}\n要求：${t}。保持原意，长度不超过 24 字。` },
        ], 200);
        writeFocusValue(slide, f, out.text.trim().replace(/^["「]|["」]$/g, ''));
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
    renderAll();
    pushBot(`已把选中的那段缩短。只动了这一处，其余不变。`);
    toast('已改写选中段', true);
    return;
  }

  if (/(删|删除|去掉)/.test(t) && /页/.test(t)) {
    snapshot();
    state.deck.slides.splice(idx, 1);
    state.active = Math.max(0, Math.min(state.active, state.deck.slides.length - 1));
    renderAll();
    pushBot(`已删除第 ${pageNo} 页。`);
    toast(`已删除第 ${pageNo} 页`, true);
    return;
  }

  if (/(对比|两栏|左右)/.test(t)) {
    snapshot();
    state.deck.slides[idx] = toCompare(slide);
    state.active = idx;
    renderAll();
    pushBot(`第 ${pageNo} 页已换成对比版式（左：现状 / 右：下一步）。要改小标题直接双击。`);
    pushNote('变更：版式 要点 → 对比');
    toast('已换成对比版式', true);
    return;
  }

  if (/(精简|短一点|简洁|太啰嗦)/.test(t)) {
    snapshot();
    state.deck.slides[idx] = shortenBullets(slide);
    state.active = idx;
    renderAll();
    pushBot(`第 ${pageNo} 页已压缩到更短的表述。`);
    toast('已精简', true);
    return;
  }

  if (/(加|新增|插入)(一)?页/.test(t)) {
    snapshot();
    const newSlide = { layout: 'bullets', title: '新的一页', bullets: ['要点一', '要点二', '要点三'] };
    state.deck.slides.splice(idx + 1, 0, newSlide);
    state.active = idx + 1;
    renderAll();
    pushBot(`已在第 ${pageNo} 页后插入一页，标题和要点可以直接改。`);
    toast('已插入一页', true);
    return;
  }

  if (/(换个|换一个|改成).*(标题)/.test(t) || /标题.*(改|换)/.test(t)) {
    const m = t.match(/[「"“](.+?)[」"”]/);
    if (m) {
      snapshot();
      state.deck.slides[idx].title = m[1];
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
        {
          role: 'system',
          content: '你在改写 PPT 单页。只输出 JSON，字段与原页面一致（layout/title/subtitle/bullets/columns 中的相关项），不要解释。',
        },
        { role: 'user', content: `当前页 JSON：${JSON.stringify(slide)}\n修改要求：${t}` },
      ], 900);
      const patch = parseJSON(out.text);
      snapshot();
      state.deck.slides[idx] = { ...slide, ...patch };
      state.active = idx;
      renderAll();
      pushBot(`第 ${pageNo} 页已按你的要求改好。`);
      toast('已更新这一页', true);
    } catch (e) {
      pushBot(`改写失败：${e.message}`);
    }
    return;
  }

  pushBot('我还没接上模型，只能做这几件事：\n· 第 N 页改成对比表\n· 第 N 页精简一点\n· 第 N 页后加一页\n· 第 N 页删掉\n· 第 N 页标题改成「…」');
}

/* ---------------- 事件绑定 ---------------- */

function init() {
  // 主题按钮
  const themes = $('#themes');
  THEMES.forEach((th) => {
    const b = h('button');
    b.style.background = th.swatch;
    b.title = th.label;
    b.setAttribute('aria-pressed', String(state.deck.theme === th.id));
    b.onclick = () => {
      state.deck.theme = th.id;
      [...themes.children].forEach((c) => c.setAttribute('aria-pressed', 'false'));
      b.setAttribute('aria-pressed', 'true');
      renderAll();
    };
    themes.append(b);
  });

  $('#newBtn').onclick = () => {
    if (!state.deck.slides.length) return;
    snapshot();
    state.deck.slides = [];
    state.active = 0;
    state.focus = null;
    $('#focusChip').classList.add('hidden');
    document.querySelectorAll('.sel').forEach((n) => n.classList.remove('sel'));
    renderAll();
    pushNote('已清空，重新开始。');
    $('#input').focus();
  };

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

  $('#exportBtn').onclick = () => toast('导出在 M1 接 pptxgenjs 后启用');

  // 初始状态
  renderAll();
  scaleStage();
  new ResizeObserver(scaleStage).observe(document.querySelector('.stage-outer'));
  window.addEventListener('resize', scaleStage);

  pushWelcome();

  // 探测模型是否可用
  fetch('/api/health')
    .then((r) => r.json())
    .then((j) => {
      state.llm = Boolean(j.llm);
      const chip = $('#modeChip');
      chip.textContent = j.llm ? `真模型 · ${j.model}` : '演示模式 · 未配置 key';
      chip.classList.toggle('live', Boolean(j.llm));
    })
    .catch(() => {});
}

document.addEventListener('DOMContentLoaded', init);
