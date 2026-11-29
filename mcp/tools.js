// 工具层：把本体的操作暴露成带 schema 的工具。
// 这里是 agent 唯一能写的入口——它拿不到 session 内部结构，只能调这些。
import { DeckError, LIMITS, LAYOUTS } from '../bundle/core/schema.js';
import { readPptxFile, readPptxBuffer, toPages } from '../bundle/core/pptx.js';
import { renderPageSVG } from '../bundle/core/render-svg.js';
import { filesFromSession, fileTree } from '../bundle/core/project.js';
import { buildPresentation } from '../bundle/app/export.js';
import PptxGenJS from 'pptxgenjs';
import fs from 'node:fs';
import path from 'node:path';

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

/** 只允许公网 http/https：挡内网/回环地址（SSRF） */
function assertSafeUrl(raw) {
  let u;
  try {
    u = new URL(String(raw));
  } catch {
    throw new DeckError('invalid_arg', 'URL 不合法');
  }
  if (!['http:', 'https:'].includes(u.protocol)) throw new DeckError('invalid_arg', '只支持 http/https');
  const host = u.hostname.toLowerCase();
  const blocked =
    /^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) ||
    host.endsWith('.local') ||
    host === '[::1]' ||
    host === '::1';
  if (blocked && process.env.DECK_ALLOW_PRIVATE !== '1') throw new DeckError('invalid_arg', '不允许访问内网地址');
  return u;
}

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

  {
    name: 'deck_set_title',
    description: '改演示稿标题。',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' }, title: { type: 'string' } },
      required: ['sessionId', 'title'],
    },
    handler(store, args) {
      const s = store.get(args.sessionId);
      applyAs(s, { type: 'set_title', title: args.title });
      store.persist(s);
      return { ok: true, title: snapshot(s).title };
    },
  },

  {
    name: 'deck_duplicate_page',
    description: '复制某一页，插到它后面。',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' }, pageIndex: pageIndexSchema },
      required: ['sessionId', 'pageIndex'],
    },
    handler(store, args) {
      const s = store.get(args.sessionId);
      const deck = snapshot(s);
      const page = deck.pages[args.pageIndex];
      if (!page) throw new DeckError('not_found', `页不存在: ${args.pageIndex}`);
      applyAs(s, { type: 'insert_page', at: args.pageIndex + 1, page: JSON.parse(JSON.stringify(page)) });
      store.persist(s);
      return { ok: true, pages: snapshot(s).pages.length, insertedAt: args.pageIndex + 2 };
    },
  },

  {
    name: 'deck_set_layout',
    description: '改某一页的版式：text-only / left-image / right-image / two-col / hero。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        pageIndex: pageIndexSchema,
        layoutHint: { type: 'string', enum: LAYOUTS },
      },
      required: ['sessionId', 'pageIndex', 'layoutHint'],
    },
    handler(store, args) {
      const s = store.get(args.sessionId);
      applyAs(s, { type: 'update_block', pageIndex: args.pageIndex, block: 'layoutHint', value: args.layoutHint });
      store.persist(s);
      return { ok: true, layout: args.layoutHint };
    },
  },

  {
    name: 'deck_set_image',
    description:
      '给某页设置图片。src 传 data:image/… 的 base64；或用 path 指定本机图片文件（服务端读取并转 base64，≤90KB）。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        pageIndex: pageIndexSchema,
        src: { type: 'string', description: 'data:image/...;base64,...' },
        path: { type: 'string', description: '本机图片路径（与 src 二选一）' },
        caption: { type: 'string' },
        ratio: { type: 'string', enum: ['16:9', '4:3', '1:1'] },
      },
      required: ['sessionId', 'pageIndex'],
    },
    handler(store, args) {
      const s = store.get(args.sessionId);
      const page = snapshot(s).pages[args.pageIndex];
      if (!page) throw new DeckError('not_found', `页不存在: ${args.pageIndex}`);

      let src = args.src || '';
      if (!src && args.path) {
        try {
          const buf = fs.readFileSync(args.path);
          const ext = path.extname(args.path).toLowerCase();
          const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
          src = `data:${mime};base64,${buf.toString('base64')}`;
        } catch (e) {
          throw new DeckError('invalid_arg', `读不了这个图片：${e.message}`);
        }
      }
      if (!src) throw new DeckError('invalid_arg', '需要 src（data URI）或 path');
      if (src.length > LIMITS.mediaSrc) {
        throw new DeckError('too_long', `图片太大（约 ${Math.round(src.length / 1024)}KB），请压到 90KB 以内`);
      }
      applyAs(s, {
        type: 'update_block',
        pageIndex: args.pageIndex,
        block: 'media',
        value: [{ caption: args.caption || '图片', ratio: args.ratio || '16:9', src }],
      });
      store.persist(s);
      return { ok: true, pageIndex: args.pageIndex, bytes: src.length };
    },
  },

  {
    name: 'deck_fetch_image',
    description:
      '从 URL 下载图片放到某页（服务端抓取；只允许公网 http/https，禁止内网；超过 90KB 会拒绝，需先压缩）。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        pageIndex: pageIndexSchema,
        url: { type: 'string' },
        caption: { type: 'string' },
      },
      required: ['sessionId', 'pageIndex', 'url'],
    },
    async handler(store, args) {
      const s = store.get(args.sessionId);
      const page = snapshot(s).pages[args.pageIndex];
      if (!page) throw new DeckError('not_found', `页不存在: ${args.pageIndex}`);
      const u = assertSafeUrl(args.url);

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      let res;
      try {
        res = await fetch(u, { signal: ctrl.signal, redirect: 'follow' });
      } catch (e) {
        throw new DeckError('invalid_arg', `下载失败：${e.message}`);
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) throw new DeckError('invalid_arg', `下载失败：HTTP ${res.status}`);

      const type = (res.headers.get('content-type') || '').split(';')[0].trim();
      if (!/^image\//.test(type)) throw new DeckError('invalid_arg', `不是图片（content-type: ${type || 'unknown'}）`);

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 5 * 1024 * 1024) throw new DeckError('too_long', '图片超过 5MB，拒绝');
      const src = `data:${type};base64,${buf.toString('base64')}`;
      if (src.length > LIMITS.mediaSrc) {
        throw new DeckError('too_long', `图片 ${Math.round(buf.length / 1024)}KB，超过 90KB 上限；请先压缩`);
      }

      applyAs(s, {
        type: 'update_block',
        pageIndex: args.pageIndex,
        block: 'media',
        value: [{ caption: args.caption || '网络图片', ratio: '16:9', src, source: u.href }],
      });
      store.persist(s);
      return {
        ok: true,
        pageIndex: args.pageIndex,
        bytes: buf.length,
        type,
        source: u.href,
        notice: '图片来自网络：请确认你有权使用（版权/授权），并保留来源。',
      };
    },
  },

  {
    name: 'deck_attach_image',
    description: '把一张已经拿到的图片（base64）放到某页；适合 agent 自己下载/生成图片后写入。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        pageIndex: pageIndexSchema,
        dataBase64: { type: 'string' },
        mime: { type: 'string' },
        caption: { type: 'string' },
      },
      required: ['sessionId', 'pageIndex', 'dataBase64'],
    },
    handler(store, args) {
      const s = store.get(args.sessionId);
      const page = snapshot(s).pages[args.pageIndex];
      if (!page) throw new DeckError('not_found', `页不存在: ${args.pageIndex}`);
      const mime = args.mime || 'image/jpeg';
      if (!/^image\//.test(mime)) throw new DeckError('invalid_arg', 'mime 必须是 image/…');
      const src = `data:${mime};base64,${String(args.dataBase64).replace(/^data:[^,]+,/, '')}`;
      if (src.length > LIMITS.mediaSrc) {
        throw new DeckError('too_long', `图片过大（${Math.round(src.length / 1024)}KB），上限 90KB`);
      }
      applyAs(s, {
        type: 'update_block',
        pageIndex: args.pageIndex,
        block: 'media',
        value: [{ caption: args.caption || '图片', ratio: '16:9', src }],
      });
      store.persist(s);
      return { ok: true, pageIndex: args.pageIndex, bytes: src.length };
    },
  },

  {
    name: 'deck_add_chart',
    description: '给某页加数据图表（柱状 bar / 折线 line，2~12 组数据）；只给数据，渲染由应用完成。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        pageIndex: pageIndexSchema,
        chartType: { type: 'string', enum: ['bar', 'line'] },
        title: { type: 'string' },
        labels: { type: 'array', items: { type: 'string' } },
        values: { type: 'array', items: { type: 'number' } },
      },
      required: ['sessionId', 'pageIndex', 'labels', 'values'],
    },
    handler(store, args) {
      const s = store.get(args.sessionId);
      const page = snapshot(s).pages[args.pageIndex];
      if (!page) throw new DeckError('not_found', `页不存在: ${args.pageIndex}`);
      const labels = Array.isArray(args.labels) ? args.labels : [];
      const values = Array.isArray(args.values) ? args.values : [];
      applyAs(s, {
        type: 'add_block',
        pageIndex: args.pageIndex,
        block: {
          kind: 'chart',
          chartType: args.chartType === 'line' ? 'line' : 'bar',
          title: args.title || '',
          labels,
          values,
          color: 'accent',
          x: 2,
          y: 2,
          w: 7.2,
          h: 4,
        },
      });
      store.persist(s);
      return { ok: true, pageIndex: args.pageIndex, points: labels.length };
    },
  },

  {
    name: 'deck_export_pptx',
    description: '把当前内容导出成 .pptx 写到磁盘（默认 ./exports/<标题>.pptx）。',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' }, path: { type: 'string' } },
      required: ['sessionId'],
    },
    async handler(store, args) {
      const s = store.get(args.sessionId);
      const deck = snapshot(s);
      if (!deck.pages.length) throw new DeckError('invalid_arg', '这份稿还没有页');
      const { pptx, filename } = await buildPresentation(deck, PptxGenJS);
      const buf = await pptx.write({ outputType: 'nodebuffer' });
      const out = args.path ? path.resolve(args.path) : path.resolve('exports', filename);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, buf);
      store.persist(s);
      return { ok: true, path: out, bytes: buf.length, pages: deck.pages.length };
    },
  },

  {
    name: 'deck_files',
    description: '列出工程文件（deck.json / outline.md / pages/ / assets/ / exports/）。',
    inputSchema: { type: 'object', properties: { sessionId: { type: 'string' } }, required: ['sessionId'] },
    handler(store, args) {
      const s = store.get(args.sessionId);
      const flat = [];
      for (const n of fileTree(filesFromSession(snapshot(s)))) {
        if (n.folder) n.children.forEach((c) => flat.push({ path: c.path, kind: c.kind }));
        else flat.push({ path: n.path, kind: n.kind });
      }
      return { ok: true, files: flat };
    },
  },

  {
    name: 'deck_read_file',
    description: '读一个工程文件（pages/*.page.json、deck.json、outline.md；图片只返回大小）。',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' }, path: { type: 'string' } },
      required: ['sessionId', 'path'],
    },
    handler(store, args) {
      const s = store.get(args.sessionId);
      const files = filesFromSession(snapshot(s));
      const f = files[args.path];
      if (!f) throw new DeckError('not_found', `文件不存在: ${args.path}`);
      if (f.kind === 'binary') return { ok: true, path: args.path, kind: 'binary', bytes: f.data.length };
      return { ok: true, path: args.path, kind: f.kind, content: f.content };
    },
  },

  {
    name: 'deck_write_file',
    description: '按文件写内容：pages/*.page.json 写 title/lead/bullets/notes；deck.json 写 title/theme。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        path: { type: 'string' },
        content: { type: 'object' },
      },
      required: ['sessionId', 'path', 'content'],
    },
    handler(store, args) {
      const s = store.get(args.sessionId);
      if (args.path !== 'deck.json' && !args.path.startsWith('pages/')) {
        throw new DeckError('invalid_arg', '只能写 pages/*.page.json 或 deck.json');
      }
      const files = filesFromSession(snapshot(s));
      const f = files[args.path];
      if (!f) throw new DeckError('not_found', `文件不存在: ${args.path}`);
      const c = args.content || {};

      if (args.path === 'deck.json') {
        if (c.title) applyAs(s, { type: 'set_title', title: c.title });
        if (c.theme) applyAs(s, { type: 'set_theme', theme: c.theme });
        store.persist(s);
        return { ok: true, path: args.path, updated: true };
      }

      const pageIndex = snapshot(s).pages.findIndex((p) => p.id === f.content.id);
      if (pageIndex < 0) throw new DeckError('not_found', '这页已经不存在了');
      applyAs(s, {
        type: 'fill_page',
        pageIndex,
        lead: c.lead,
        bullets: c.bullets || [],
        notes: c.notes || '',
      });
      if (c.title) applyAs(s, { type: 'update_block', pageIndex, block: 'title', value: c.title });
      store.persist(s);
      return { ok: true, path: args.path, pageIndex, updated: true };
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
