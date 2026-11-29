// 共享工具层：一份工具定义 + 一个执行器，对话 / 工作 agent 共用。
// 模型用原生 function calling 调它们；执行器只通过 session ops 改稿，actor=agent。
import { applyOp, snapshot } from '../core/session.js';
import { revisePage } from './pipeline.js';
import { blockText, getBlocks, materialize, withChartBottom, withTableBottom } from '../core/blocks.js';
import { compressDataUrl } from './canvas-render.js';

const clampPage = (n, total) => Math.min(Math.max(1, Number(n) || 1), Math.max(1, total));

export const TOOL_DEFS = [
  {
    type: 'function',
    function: {
      name: 'get_state',
      description: '看当前稿：标题、主题、每页标题/版式/是否已写',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_page',
      description: '读某一页的完整内容（结论/要点/备注/块）',
      parameters: { type: 'object', properties: { page: { type: 'integer' } }, required: ['page'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_outline',
      description: '设置整份大纲（会替换所有页，破坏性）',
      parameters: {
        type: 'object',
        properties: {
          pages: {
            type: 'array',
            items: {
              type: 'object',
              properties: { title: { type: 'string' }, lead: { type: 'string' }, layout: { type: 'string' } },
              required: ['title'],
            },
          },
        },
        required: ['pages'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_page',
      description: '写一页的结论/要点/备注（不烧写作模型，最快）',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'integer' },
          title: { type: 'string' },
          lead: { type: 'string' },
          bullets: { type: 'array', items: { type: 'string' } },
          notes: { type: 'string' },
        },
        required: ['page'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'rewrite_page',
      description: '按指令重写一页正文（会调用写作模型，较慢）',
      parameters: {
        type: 'object',
        properties: { page: { type: 'integer' }, instruction: { type: 'string' } },
        required: ['page', 'instruction'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_field',
      description: '只改一个字段：title / lead / notes',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'integer' },
          field: { type: 'string', enum: ['title', 'lead', 'notes'] },
          value: { type: 'string' },
        },
        required: ['page', 'field', 'value'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_page',
      description: '在第 N 页后插入一页（after=0 表示最前）',
      parameters: {
        type: 'object',
        properties: {
          after: { type: 'integer' },
          title: { type: 'string' },
          layout: { type: 'string', enum: ['text-only', 'left-image', 'right-image', 'two-col', 'hero'] },
        },
        required: ['after', 'title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'duplicate_page',
      description: '复制某一页到它后面',
      parameters: { type: 'object', properties: { page: { type: 'integer' } }, required: ['page'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_layout',
      description: '改版式',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'integer' },
          layout: { type: 'string', enum: ['text-only', 'left-image', 'right-image', 'two-col', 'hero'] },
        },
        required: ['page', 'layout'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_image',
      description: '给某页设图（src 必须是 data:image base64）',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'integer' },
          src: { type: 'string' },
          caption: { type: 'string' },
        },
        required: ['page', 'src'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_theme',
      description: '换主题',
      parameters: { type: 'object', properties: { theme: { type: 'string', enum: ['biz', 'minimal', 'warm'] } }, required: ['theme'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_page',
      description: '删除一页（需要用户确认）',
      parameters: { type: 'object', properties: { page: { type: 'integer' } }, required: ['page'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'validate',
      description: '自检：空页/溢出/缺备注等问题',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: '列工程文件',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: '读工程文件（pages/*.json、deck.json、outline.md）',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_image',
      description: '从图片链接下载并放到某页（只能不本地抓取时用）',
      parameters: {
        type: 'object',
        properties: { page: { type: 'integer' }, url: { type: 'string' }, caption: { type: 'string' } },
        required: ['page', 'url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_deck',
      description: '按新主题新建一份演示稿（用户明确要新做时）',
      parameters: { type: 'object', properties: { topic: { type: 'string' }, pages: { type: 'integer' } }, required: ['topic'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'review_page',
      description: '视觉自检：把某页渲染成截图交给多模态模型，检查溢出/重叠/空白',
      parameters: { type: 'object', properties: { page: { type: 'integer' } }, required: ['page'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_images',
      description: '联网搜索图片（Bing → Openverse → Wikimedia），返回标题、URL、授权信息；拿到 url 后用 fetch_image 下载',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_background',
      description: '把一张图设为某页背景（本地 src 或网络 url），可指定变暗程度',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'integer' },
          src: { type: 'string' },
          url: { type: 'string' },
          dim: { type: 'number' },
          applyAll: { type: 'boolean' },
        },
        required: ['page'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'move_block',
      description: '移动/缩放某页的某个块（块 id 或 role；自动布局会先冻结成 blocks）',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'integer' },
          block: { type: 'string', description: '块 id（如 auto_1）或 role（title/lead/bullets/media）' },
          x: { type: 'number' },
          y: { type: 'number' },
          w: { type: 'number' },
          h: { type: 'number' },
        },
        required: ['page', 'block'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_table',
      description: '给某页加一个对比表格（表头 + 行），用于多方案对比；不要用要点列表代替表格',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'integer' },
          title: { type: 'string' },
          headers: { type: 'array', items: { type: 'string' } },
          rows: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
        },
        required: ['page', 'headers', 'rows'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_chart',
      description: '给某页加一个数据图表（柱状/折线）；只给数据，渲染由应用完成',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'integer' },
          chartType: { type: 'string', enum: ['bar', 'line'] },
          title: { type: 'string' },
          labels: { type: 'array', items: { type: 'string' } },
          values: { type: 'array', items: { type: 'number' } },
        },
        required: ['page', 'labels', 'values'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: '联网搜索网页，返回标题/链接/摘要（用于查资料、找数据）',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'done',
      description: '任务完成，给出总结：写清改了哪几页、还剩什么，不要只写「做完了」',
      parameters: { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'] },
    },
  },
];

export class NeedsConfirm extends Error {
  constructor(action) {
    super('需要用户确认');
    this.action = action;
  }
}

/** 执行一个工具；返回给模型看的字符串 */
export async function executeTool({ name, args = {}, session, client, allowDelete = false, userEditedPages = new Set(), onCreateDeck }) {
  const deck = snapshot(session);
  const total = deck.pages.length;
  if (name !== 'add_page' && args.page != null) {
    const n = Number(args.page);
    if (!Number.isFinite(n) || n < 1 || n > total) throw new Error(`第 ${args.page} 页不存在（共 ${total} 页）`);
  }
  const page = clampPage(args.page ?? args.after, total);

  if (name === 'get_state') {
    return JSON.stringify({
      title: deck.title,
      theme: deck.theme,
      pages: deck.pages.map((p, i) => ({ page: i + 1, title: p.title, layout: p.layoutHint, written: p.written })),
    });
  }

  if (name === 'get_page') {
    const p = deck.pages[page - 1];
    if (!p) throw new Error(`第 ${page} 页不存在（共 ${total} 页）`);
    return JSON.stringify({
      page,
      title: p.title,
      lead: p.lead,
      bullets: p.bullets,
      notes: p.notes,
      layout: p.layoutHint,
      blocks: getBlocks(p, deck.theme).map((b) => ({
        id: b.id,
        kind: b.kind,
        role: b.role,
        x: b.x,
        y: b.y,
        w: b.w,
        h: b.h,
        text: blockText(p, b),
      })),
    });
  }

  if (userEditedPages.has(page) && ['write_page', 'rewrite_page', 'update_field'].includes(name)) {
    return `跳过：第 ${page} 页你刚手动改过，我不覆盖它。需要改的话请再明确说一次。`;
  }

  if (name === 'set_outline') {
    if (!Array.isArray(args.pages) || !args.pages.length) throw new Error('pages 不能为空');
    applyOp(session, { type: 'set_outline', pages: args.pages.map((p) => ({ title: p.title, lead: p.lead || '', layoutHint: p.layout || 'text-only' })) }, { actor: 'agent' });
    return `已设置大纲，共 ${args.pages.length} 页`;
  }

  if (name === 'write_page') {
    const before = JSON.stringify(session.pages[page - 1]);
    applyOp(session, {
      type: 'fill_page',
      pageIndex: page - 1,
      lead: args.lead,
      bullets: Array.isArray(args.bullets) ? args.bullets : [],
      notes: args.notes,
    }, { actor: 'agent' });
    if (args.title) applyOp(session, { type: 'update_block', pageIndex: page - 1, block: 'title', value: args.title }, { actor: 'agent' });
    if (JSON.stringify(session.pages[page - 1]) === before) return `第 ${page} 页内容与原来完全相同，没有产生改动`;
    return `已写第 ${page} 页`;
  }

  if (name === 'rewrite_page') {
    const before = JSON.stringify(session.pages[page - 1]);
    await revisePage({ session, client, pageIndex: page - 1, instruction: args.instruction || '重写这一页', topic: session.title });
    if (JSON.stringify(session.pages[page - 1]) === before) {
      return `第 ${page} 页重写后没有变化（模型返回与原内容相同），换一种指令或直接改字段`;
    }
    return `已重写第 ${page} 页`;
  }

  if (name === 'update_field') {
    if (!['title', 'lead', 'notes'].includes(args.field)) throw new Error(`不支持字段 ${args.field}`);
    applyOp(session, { type: 'update_block', pageIndex: page - 1, block: args.field, value: String(args.value ?? '') }, { actor: 'agent' });
    return `已改第 ${page} 页的 ${args.field}`;
  }

  if (name === 'add_page') {
    const at = Math.min(Math.max(0, Number(args.after) || 0), total);
    applyOp(session, { type: 'insert_page', at, page: { title: args.title || '新的一页', layoutHint: args.layout || 'text-only' } }, { actor: 'agent' });
    return `已在第 ${at} 页后插入「${args.title || '新的一页'}」`;
  }

  if (name === 'duplicate_page') {
    const src = deck.pages[page - 1];
    if (!src) throw new Error(`第 ${page} 页不存在`);
    applyOp(session, { type: 'insert_page', at: page, page: JSON.parse(JSON.stringify(src)) }, { actor: 'agent' });
    return `已复制第 ${page} 页`;
  }

  if (name === 'move_block') {
    const p = session.pages[page - 1];
    if (!p) throw new Error(`第 ${page} 页不存在（共 ${total} 页）`);
    const blocks = p.blocks ? JSON.parse(JSON.stringify(p.blocks)) : materialize(p, session.theme);
    const target =
      blocks.find((b) => b.id === args.block) ||
      blocks.find((b) => b.role === args.block) ||
      blocks.find((b) => String(b.id) === String(args.block));
    if (!target) throw new Error(`第 ${page} 页没有块「${args.block}」；先 get_page 看块列表`);
    const clamp = (v, lo, hi) => Math.min(Math.max(Number(v) || 0, lo), hi);
    const W = 13.333;
    const H = 7.5;
    if (args.w != null) target.w = clamp(args.w, 0.5, W - (Number(target.x) || 0));
    if (args.h != null) target.h = clamp(args.h, 0.3, H - (Number(target.y) || 0));
    if (args.x != null) target.x = clamp(args.x, 0, W - (Number(target.w) || 0.5));
    if (args.y != null) target.y = clamp(args.y, 0, H - (Number(target.h) || 0.3));
    // 非文本块不许盖住文字
    if (target.kind !== 'text') {
      const hit = blocks.find(
        (b) =>
          b !== target &&
          b.kind === 'text' &&
          target.x < b.x + b.w - 0.02 &&
          b.x < target.x + target.w - 0.02 &&
          target.y < b.y + b.h - 0.02 &&
          b.y < target.y + target.h - 0.02
      );
      if (hit) throw new Error(`这个位置会盖住「${hit.role || hit.kind}」文字，请换位置或先压缩正文`);
    }
    applyOp(session, { type: 'set_blocks', pageIndex: page - 1, blocks }, { actor: 'agent' });
    return `已调整第 ${page} 页「${target.role || target.kind}」到 x=${target.x.toFixed(2)}, y=${target.y.toFixed(2)}, w=${target.w.toFixed(2)}, h=${target.h.toFixed(2)}`;
  }

  if (name === 'set_layout') {
    if (session.pages[page - 1].layoutHint === args.layout) return `第 ${page} 页版式已经是 ${args.layout}`;
    applyOp(session, { type: 'update_block', pageIndex: page - 1, block: 'layoutHint', value: args.layout }, { actor: 'agent' });
    return `第 ${page} 页版式改为 ${args.layout}`;
  }

  if (name === 'set_image') {
    if (!/^data:image\//.test(args.src || '')) throw new Error('src 必须是 data:image/…');
    applyOp(session, { type: 'update_block', pageIndex: page - 1, block: 'media', value: [{ caption: args.caption || '图片', ratio: '16:9', src: args.src }] }, { actor: 'agent' });
    return `已给第 ${page} 页设图`;
  }

  if (name === 'set_theme') {
    if (session.theme === args.theme) return `主题已经是 ${args.theme}`;
    applyOp(session, { type: 'set_theme', theme: args.theme }, { actor: 'agent' });
    return `主题已切到 ${args.theme}`;
  }

  if (name === 'delete_page') {
    if (!allowDelete) throw new NeedsConfirm({ type: 'delete_page', page });
    if (total <= 1) throw new Error('只剩一页，不能删');
    applyOp(session, { type: 'delete_page', pageIndex: page - 1 }, { actor: 'agent' });
    return `已删除第 ${page} 页`;
  }

  if (name === 'validate') {
    const res = await import('../core/session.js').then((m) => m.inspect(session));
    return JSON.stringify({ issues: res });
  }

  if (name === 'list_files') {
    const { filesFromSession, fileTree } = await import('../core/project.js');
    const files = filesFromSession(session);
    const paths = [];
    for (const n of fileTree(files)) {
      if (n.folder) n.children.forEach((c) => paths.push(c.path));
      else paths.push(n.path);
    }
    return JSON.stringify({ files: paths });
  }

  if (name === 'read_file') {
    const { filesFromSession } = await import('../core/project.js');
    const files = filesFromSession(session);
    const f = files[args.path];
    if (!f) throw new Error(`文件不存在：${args.path}`);
    if (f.kind === 'binary') return JSON.stringify({ path: args.path, bytes: (f.data || '').length });
    return typeof f.content === 'string' ? f.content : JSON.stringify(f.content);
  }

  if (name === 'fetch_image') {
    const url = String(args.url || '');
    if (!/^https?:\/\//.test(url)) throw new Error('只支持 http/https 图片链接');
    const res = await fetch('/api/fetch-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.message || `下载失败（HTTP ${res.status}）`);
    const src = await compressDataUrl(j.dataUrl).catch(() => j.dataUrl);
    applyOp(session, { type: 'update_block', pageIndex: page - 1, block: 'media', value: [{ caption: args.caption || '网络图片', ratio: '16:9', src, source: url }] }, { actor: 'agent' });
    return `已把网络图片放到第 ${page} 页（请确认版权）`;
  }

  if (name === 'create_deck') {
    if (!args.topic) throw new Error('缺少 topic');
    onCreateDeck?.(String(args.topic), Number(args.pages) || 8);
    return `已开始新建《${args.topic}》`;
  }

  if (name === 'review_page') {
    const p = deck.pages[page - 1];
    if (!p) throw new Error(`第 ${page} 页不存在（共 ${total} 页）`);
    const { reviewPage } = await import('./vision.js');
    const r = await reviewPage({ client, page: p, theme: session.theme });
    return JSON.stringify({ page, ok: r.ok, issues: r.issues });
  }

  if (name === 'search_images') {
    const q = String(args.query || '').trim();
    if (!q) throw new Error('缺少 query');
    const r = await fetch(`/api/image-search?q=${encodeURIComponent(q)}`);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.message || `搜索失败（${r.status}）`);
    return JSON.stringify((j.items || []).slice(0, 6).map((x) => ({ title: x.title, url: x.url, license: x.license, source: x.source })));
  }

  if (name === 'set_background') {
    let src = args.src;
    let source = '';
    if (!src && args.url) {
      const r = await fetch('/api/fetch-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: String(args.url) }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.message || `下载失败（${r.status}）`);
      src = await compressDataUrl(j.dataUrl).catch(() => j.dataUrl);
      source = String(args.url);
    }
    if (!src) throw new Error('需要 src 或 url');
    applyOp(session, {
      type: 'set_background',
      pageIndex: page - 1,
      background: { src, fit: 'cover', dim: Math.min(0.8, Math.max(0, Number(args.dim) || 0.25)), ...(source ? { source } : {}) },
      applyAll: Boolean(args.applyAll),
    }, { actor: 'agent' });
    return `已设置第 ${page} 页背景`;
  }

  if (name === 'add_table') {
    const p = session.pages[page - 1];
    const headers = Array.isArray(args.headers) ? args.headers : [];
    const rows = Array.isArray(args.rows) ? args.rows : [];
    const blocks = withTableBottom(p, session.theme, { headers, rows, title: args.title });
    applyOp(session, { type: 'set_blocks', pageIndex: page - 1, blocks }, { actor: 'agent' });
    const cols = Math.max(headers.length, ...rows.map((r) => (Array.isArray(r) ? r.length : 0)), 0);
    return `已给第 ${page} 页加表格（${rows.length} 行 × ${cols} 列）；正文已压到上方`;
  }

  if (name === 'add_chart') {
    const labels = Array.isArray(args.labels) ? args.labels : [];
    const values = Array.isArray(args.values) ? args.values.map(Number) : [];
    const p = session.pages[page - 1];
    const blocks = withChartBottom(p, session.theme, {
      chartType: args.chartType,
      title: args.title,
      labels,
      values,
    });
    applyOp(session, { type: 'set_blocks', pageIndex: page - 1, blocks }, { actor: 'agent' });
    return `已给第 ${page} 页加${args.chartType === 'line' ? '折线图' : '柱状图'}（${labels.length} 组）；正文已压到上方，图表占底部`;
  }

  if (name === 'web_search') {
    const q = String(args.query || '').trim();
    if (!q) throw new Error('缺少 query');
    const { getPlatform } = await import('./platform.js');
    const web = getPlatform().web;
    if (!web || !web.search) throw new Error('当前宿主不支持联网搜索');
    const j = await web.search(q);
    return JSON.stringify((j.items || []).slice(0, 6));
  }

  if (name === 'done') {
    return String(args.summary || '完成');
  }

  throw new Error(`未知工具 ${name}`);
}
