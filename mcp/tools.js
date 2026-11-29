// 工具层：把本体的操作暴露成带 schema 的工具。
// 这里是 agent 唯一能写的入口——它拿不到 session 内部结构，只能调这些。
import { DeckError, LIMITS } from '../bundle/core/schema.js';
import { readPptxFile, readPptxBuffer, toPages } from '../bundle/core/pptx.js';
import { renderPageSVG } from '../bundle/core/render-svg.js';

// 工具调用一律标记为 agent 的改动，方便与用户手改区分
const applyAs = (session, op) => applyOp(session, op, { actor: 'agent' });
import {
  createSession,
  applyOp,
  undo,
  redo,
  diffSince,
  snapshot,
  inspect,
  derivePhase,
} from '../bundle/core/session.js';

const pageIndexSchema = { type: 'integer', minimum: 0, description: '页序号（从 0 开始）' };

/** 按"字"截断（不是字节），超长补省略号 */
function clip(s, n) {
  const chars = [...String(s || '').trim()];
  return chars.length <= n ? chars.join('') : chars.slice(0, n - 1).join('') + '…';
}

export const TOOLS = [
  {
    name: 'deck_create',
    description: '新建一份演示稿。返回 sessionId。之后所有操作都带这个 id。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '稿子标题，可省略' },
        brief: {
          type: 'object',
          description: '这次协作的约定：场景/听众/页数/语气',
          properties: {
            scene: { type: 'string', description: 'report | proposal | lecture | launch | review | defense' },
            audience: { type: 'string' },
            pages: { type: 'integer', minimum: 1, maximum: 60 },
            tone: { type: 'string' },
          },
        },
      },
    },
    handler(store, args) {
      const session = store.create({ title: args.title, brief: args.brief });
      return { ok: true, sessionId: session.id, phase: 'empty', next: '调用 deck_set_outline 给出结构' };
    },
  },

  {
    name: 'deck_list',
    description: '列出当前所有演示稿（id、标题、页数、阶段）。',
    inputSchema: { type: 'object', properties: {} },
    handler(store) {
      return {
        ok: true,
        sessions: store.list().map((s) => ({ sessionId: s.id, title: s.title, ...snapshot(s).stats, phase: derivePhase(s) })),
      };
    },
  },

  {
    name: 'deck_get',
    description: '读取一份演示稿的完整内容（页面、要点、图位、备注、阶段）。',
    inputSchema: { type: 'object', properties: { sessionId: { type: 'string' } }, required: ['sessionId'] },
    handler(store, args) {
      return { ok: true, deck: snapshot(store.get(args.sessionId)) };
    },
  },

  {
    name: 'deck_get_page',
    description: '只读一页（逐页读自己的产物，避免一次拉全文）。',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' }, pageIndex: pageIndexSchema },
      required: ['sessionId', 'pageIndex'],
    },
    handler(store, args) {
      const session = store.get(args.sessionId);
      const page = session.pages[args.pageIndex];
      if (!page) throw new DeckError('not_found', `页不存在: ${args.pageIndex}`);
      return { ok: true, pageIndex: args.pageIndex, page, total: session.pages.length };
    },
  },

  {
    name: 'deck_diff',
    description:
      '像 git diff：看自 sinceSeq 以来发生了什么——谁改的（user 手改 / agent 工具改）、改了哪页哪块、前后内容。动工前先调一次，就知道用户自己改过什么。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        sinceSeq: { type: 'integer', minimum: 0, description: '上次读到的 seq（deck_get 返回）' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
      required: ['sessionId'],
    },
    handler(store, args) {
      const session = store.get(args.sessionId);
      return { ok: true, ...diffSince(session, args.sinceSeq ?? 0, args.limit ?? 50) };
    },
  },

  {
    name: 'pptx_read',
    description:
      '读取磁盘上的真实 .pptx（成品或别人给的稿子），返回逐页文字：标题、段落、备注。用 from/to 分段读，避免一次灌满上下文。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '本机文件路径' },
        from: { type: 'integer', minimum: 0, description: '起始页（0 基）' },
        to: { type: 'integer', minimum: 0, description: '结束页（含）' },
      },
      required: ['path'],
    },
    async handler(store, args) {
      let parsed;
      try {
        parsed = await readPptxFile(args.path);
      } catch (e) {
        throw new DeckError('invalid_arg', `读不了这个文件：${e.message}`);
      }
      const from = args.from ?? 0;
      const to = Math.min(args.to ?? parsed.count - 1, parsed.count - 1);
      return {
        ok: true,
        total: parsed.count,
        from,
        to,
        slides: parsed.slides.filter((s) => s.index - 1 >= from && s.index - 1 <= to),
      };
    },
  },

  {
    name: 'deck_import_pptx',
    description:
      '把一份真实 .pptx 读进来，转成本体的页面（可继续用工具改）。文字超限会被截断，返回 truncated 数量。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '本机文件路径' },
        title: { type: 'string', description: '新稿标题，默认取第一页标题' },
      },
      required: ['path'],
    },
    async handler(store, args) {
      let parsed;
      try {
        parsed = await readPptxFile(args.path);
      } catch (e) {
        throw new DeckError('invalid_arg', `读不了这个文件：${e.message}`);
      }
      if (!parsed.count) throw new DeckError('invalid_arg', '这份 pptx 里没有幻灯片');

      const { pages: allPages, truncated } = toPages(parsed, LIMITS);
      const pages = allPages.slice(0, LIMITS.pages);
      const dropped = allPages.length - pages.length;

      const session = store.create({ title: clip(args.title || pages[0].title, LIMITS.title) });
      applyAs(session, {
        type: 'set_outline',
        pages: pages.map((p) => ({ title: p.title, lead: p.lead, layoutHint: p.layoutHint })),
      });
      pages.forEach((p, i) => {
        applyAs(session, { type: 'fill_page', pageIndex: i, bullets: p.bullets, notes: p.notes });
      });
      store.persist(session);

      return {
        ok: true,
        sessionId: session.id,
        pages: pages.length,
        truncated,
        dropped,
        phase: derivePhase(session),
        next: '可以用 deck_get / deck_get_page 复查，或用 deck_update_block 改',
      };
    },
  },

  {
    name: 'deck_set_outline',
    description: '一次性设定整份结构（会替换现有页面）。这是"大纲闸门"：先只给标题和一句话，不要写正文。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        pages: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: '页标题，≤24 字' },
              lead: { type: 'string', description: '这一页的一句话结论，≤40 字，可省略' },
              layoutHint: { type: 'string', enum: ['text-only', 'left-image', 'right-image', 'two-col', 'hero'] },
            },
            required: ['title'],
          },
        },
      },
      required: ['sessionId', 'pages'],
    },
    handler(store, args) {
      const session = store.get(args.sessionId);
      const { diff, seq } = applyAs(session, { type: 'set_outline', pages: args.pages });
      return { ok: true, seq, diff, phase: derivePhase(session), stats: snapshot(session).stats, next: '逐页调用 deck_fill_page 写内容' };
    },
  },

  {
    name: 'deck_fill_page',
    description: '给某一页写内容（结论、要点、图位、备注）。只传要改的字段。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        pageIndex: pageIndexSchema,
        lead: { type: 'string', description: '一句话结论，≤40 字' },
        bullets: { type: 'array', maxItems: 3, items: { type: 'string' }, description: '≤3 条，每条 ≤32 字' },
        media: {
          type: 'array',
          maxItems: 1,
          items: {
            type: 'object',
            properties: { caption: { type: 'string' }, ratio: { type: 'string', enum: ['16:9', '4:3', '1:1'] } },
            required: ['caption'],
          },
          description: '图位占位（不生成图），caption 写"放什么图"',
        },
        notes: { type: 'string', description: '演讲备注，≤200 字' },
      },
      required: ['sessionId', 'pageIndex'],
    },
    handler(store, args) {
      const session = store.get(args.sessionId);
      const { diff, seq } = applyAs(session, {
        type: 'fill_page',
        pageIndex: args.pageIndex,
        lead: args.lead,
        bullets: args.bullets,
        media: args.media,
        notes: args.notes,
      });
      return { ok: true, seq, diff, phase: derivePhase(session), stats: snapshot(session).stats };
    },
  },

  {
    name: 'deck_update_block',
    description: '精确改单个块（title/lead/bullets/media/notes/layoutHint）。改动会进撤销栈。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        pageIndex: pageIndexSchema,
        block: { type: 'string', enum: ['title', 'lead', 'bullets', 'media', 'notes', 'layoutHint'] },
        value: {},
      },
      required: ['sessionId', 'pageIndex', 'block', 'value'],
    },
    handler(store, args) {
      const session = store.get(args.sessionId);
      const { diff, seq } = applyAs(session, {
        type: 'update_block',
        pageIndex: args.pageIndex,
        block: args.block,
        value: args.value,
      });
      return { ok: true, seq, diff };
    },
  },

  {
    name: 'deck_insert_page',
    description: '在指定位置插入一页（默认追加到末尾）。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        at: { type: 'integer', minimum: 0 },
        title: { type: 'string' },
        layoutHint: { type: 'string', enum: ['text-only', 'left-image', 'right-image', 'two-col', 'hero'] },
      },
      required: ['sessionId'],
    },
    handler(store, args) {
      const session = store.get(args.sessionId);
      const { diff, seq } = applyAs(session, {
        type: 'insert_page',
        at: args.at,
        page: { title: args.title, layoutHint: args.layoutHint },
      });
      return { ok: true, seq, diff, stats: snapshot(session).stats };
    },
  },

  {
    name: 'deck_delete_page',
    description: '删除一页（可撤销）。',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' }, pageIndex: pageIndexSchema },
      required: ['sessionId', 'pageIndex'],
    },
    handler(store, args) {
      const session = store.get(args.sessionId);
      const { diff, seq } = applyAs(session, { type: 'delete_page', pageIndex: args.pageIndex });
      return { ok: true, seq, diff, stats: snapshot(session).stats };
    },
  },

  {
    name: 'deck_reorder',
    description: '把一页移到另一个位置（可撤销）。',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' }, from: pageIndexSchema, to: pageIndexSchema },
      required: ['sessionId', 'from', 'to'],
    },
    handler(store, args) {
      const session = store.get(args.sessionId);
      const { diff, seq } = applyAs(session, { type: 'reorder', from: args.from, to: args.to });
      return { ok: true, seq, diff };
    },
  },

  {
    name: 'deck_set_theme',
    description: '切换母版主题（biz 商务 / minimal 极简 / warm 暖色）。只影响排版，不动内容。',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' }, theme: { type: 'string', enum: ['biz', 'minimal', 'warm'] } },
      required: ['sessionId', 'theme'],
    },
    handler(store, args) {
      const session = store.get(args.sessionId);
      const { diff, seq } = applyAs(session, { type: 'set_theme', theme: args.theme });
      return { ok: true, seq, diff };
    },
  },

  {
    name: 'deck_screenshot',
    description:
      '把某一页渲染成 SVG（矢量，含文字与坐标），用来核对版式是否溢出错位。需要位图时由窗口用 Canvas 导出 PNG。',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' }, pageIndex: pageIndexSchema },
      required: ['sessionId', 'pageIndex'],
    },
    handler(store, args) {
      const session = store.get(args.sessionId);
      const deck = snapshot(session);
      const page = deck.pages[args.pageIndex];
      if (!page) throw new DeckError('not_found', `页不存在: ${args.pageIndex}`);
      return {
        ok: true,
        pageIndex: args.pageIndex,
        width: 1280,
        height: 720,
        svg: renderPageSVG(page, deck.theme),
      };
    },
  },

  {
    name: 'deck_validate',
    description: '检查文档问题（缺标题、空页、缺备注），返回 issue 列表。用来在交付前自查。',
    inputSchema: { type: 'object', properties: { sessionId: { type: 'string' } }, required: ['sessionId'] },
    handler(store, args) {
      const session = store.get(args.sessionId);
      const issues = inspect(session);
      return { ok: true, issues, errors: issues.filter((i) => i.level === 'error').length };
    },
  },

  {
    name: 'deck_undo',
    description: '撤销上一步操作。',
    inputSchema: { type: 'object', properties: { sessionId: { type: 'string' } }, required: ['sessionId'] },
    handler(store, args) {
      const session = store.get(args.sessionId);
      const { diff } = undo(session, { actor: 'agent' });
      return { ok: true, diff: diff || null, stats: snapshot(session).stats };
    },
  },

  {
    name: 'deck_redo',
    description: '重做上一步被撤销的操作。',
    inputSchema: { type: 'object', properties: { sessionId: { type: 'string' } }, required: ['sessionId'] },
    handler(store, args) {
      const session = store.get(args.sessionId);
      const { diff } = redo(session, { actor: 'agent' });
      return { ok: true, diff: diff || null, stats: snapshot(session).stats };
    },
  },
];

export function toolManifest() {
  return TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));
}

export function callTool(store, name, args = {}) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new DeckError('unknown_tool', `没有这个工具: ${name}`, { tools: TOOLS.map((t) => t.name) });
  return tool.handler(store, args || {});
}
