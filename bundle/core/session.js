// 本体：文档状态 + 合法操作 + 撤销。纯函数，不依赖 DOM / 网络 / LLM。
import {
  LIMITS,
  DeckError,
  validateTitle,
  validateTheme,
  validateLead,
  validateBullets,
  validateMedia,
  validateBackground,
  validateNotes,
  validateLayoutHint,
  isFilled,
} from './schema.js';
import { deriveBlocks, estimateTextHeightIn, estimateBulletsHeightIn, roleText } from './layouts.js';
import { validateBlocks, materialize } from './blocks.js';

let seqCounter = 0;
export function newId(prefix = 'p') {
  seqCounter += 1;
  return `${prefix}${Date.now().toString(36)}${seqCounter.toString(36)}`;
}

export function createSession({ title = '未命名演示稿', brief = {} } = {}) {
  return {
    id: newId('s'),
    title,
    brief,
    theme: 'biz',
    pages: [],
    assets: [],
    seq: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    undoStack: [],
    redoStack: [],
    history: [],
    versions: [],
  };
}

export function newPage({
  title = '新的一页',
  lead = '',
  bullets = [],
  media = [],
  notes = '',
  layoutHint = 'text-only',
  written = false,
} = {}) {
  return {
    id: newId('pg'),
    title,
    lead,
    bullets,
    media,
    notes,
    layoutHint,
    written,
  };
}

export function derivePhase(session) {
  if (!session.pages.length) return 'empty';
  const filled = session.pages.filter(isFilled).length;
  if (filled === 0) return 'outline';
  if (filled === session.pages.length) return 'content';
  return 'filling';
}

function pageAt(session, index) {
  if (!Number.isInteger(index) || index < 0 || index >= session.pages.length) {
    throw new DeckError('not_found', `页不存在: ${index}`, { pages: session.pages.length });
  }
  const page = session.pages[index];
  if (!page) throw new DeckError('not_found', `页不存在: ${index}`);
  return page;
}

function clonePage(page) {
  return JSON.parse(JSON.stringify(page));
}

/** 两栏版式天然要 4–6 条要点，其余版式仍限 3 条 */
function maxBullets(page) {
  return page && page.layoutHint === 'two-col' ? LIMITS.bulletsTwoCol : LIMITS.bullets;
}

function clonePages(pages) {
  return JSON.parse(JSON.stringify(pages));
}

// 只改状态，不动撤销栈；返回 { inverse, diff }
function applyInternal(session, op) {
  switch (op.type) {
    case 'set_title': {
      const before = session.title;
      session.title = validateTitle(op.title);
      return { inverse: { type: 'set_title', title: before }, diff: { type: 'set_title', before, after: session.title } };
    }

    case 'set_title': {
      const before = session.title;
      session.title = validateTitle(op.title);
      return { inverse: { type: 'set_title', title: before }, diff: { type: 'set_title', before, after: session.title } };
    }

    case 'add_block': {
      const page = pageAt(session, op.pageIndex);
      const had = Array.isArray(page.blocks);
      const base = had ? JSON.parse(JSON.stringify(page.blocks)) : materialize(page, session.theme);
      const block = validateBlocks([op.block])[0];
      base.push(block);
      page.blocks = validateBlocks(base);
      return {
        inverse: had
          ? { type: 'delete_block', pageIndex: op.pageIndex, blockId: block.id }
          : { type: 'set_blocks', pageIndex: op.pageIndex, blocks: null },
        diff: { type: 'add_block', pageIndex: op.pageIndex, blockId: block.id, kind: block.kind },
      };
    }

    case 'insert_block': {
      const page = pageAt(session, op.pageIndex);
      if (!Array.isArray(page.blocks)) page.blocks = [];
      const block = validateBlocks([op.block])[0];
      page.blocks.splice(Math.min(Math.max(0, op.index || 0), page.blocks.length), 0, block);
      return {
        inverse: { type: 'delete_block', pageIndex: op.pageIndex, blockId: block.id },
        diff: { type: 'insert_block', pageIndex: op.pageIndex, blockId: block.id },
      };
    }

    case 'delete_block': {
      const page = pageAt(session, op.pageIndex);
      if (!Array.isArray(page.blocks)) throw new DeckError('invalid_arg', '这一页还没有自定义布局');
      const idx = page.blocks.findIndex((b) => b.id === op.blockId);
      if (idx < 0) throw new DeckError('not_found', '块不存在');
      const [removed] = page.blocks.splice(idx, 1);
      return {
        inverse: { type: 'insert_block', pageIndex: op.pageIndex, index: idx, block: removed },
        diff: { type: 'delete_block', pageIndex: op.pageIndex, blockId: op.blockId, kind: removed.kind },
      };
    }

    case 'set_background': {
      const pages = op.applyAll ? session.pages : [pageAt(session, op.pageIndex)];
      const before = pages.map((p) => (p.background ? JSON.parse(JSON.stringify(p.background)) : null));
      const bg = validateBackground(op.background);
      pages.forEach((p) => {
        if (bg) p.background = JSON.parse(JSON.stringify(bg));
        else delete p.background;
      });
      return {
        inverse: { type: '_restore_backgrounds', items: pages.map((p, i) => ({ id: p.id, background: before[i] })) },
        diff: { type: 'set_background', pageIndex: op.pageIndex, applyAll: Boolean(op.applyAll), hasBackground: Boolean(bg) },
      };
    }

    case '_restore_backgrounds': {
      const before = [];
      for (const it of op.items) {
        const p = session.pages.find((x) => x.id === it.id);
        if (!p) continue;
        before.push({ id: p.id, background: p.background ? JSON.parse(JSON.stringify(p.background)) : null });
        if (it.background) p.background = JSON.parse(JSON.stringify(it.background));
        else delete p.background;
      }
      return { inverse: { type: '_restore_backgrounds', items: before }, diff: { type: 'restore_backgrounds' } };
    }

    case 'restore_version': {
      const v = op.version;
      if (!v || !Array.isArray(v.pages)) throw new DeckError('invalid_arg', '版本数据不完整');
      const before = { title: session.title, theme: session.theme, pages: clonePagesData(session.pages) };
      applyVersion(session, v);
      return {
        inverse: { type: '_restore_state', ...before },
        diff: { type: 'restore_version', versionId: v.id, label: v.label },
      };
    }

    case '_restore_state': {
      const before = { title: session.title, theme: session.theme, pages: clonePagesData(session.pages) };
      session.title = op.title;
      session.theme = op.theme;
      session.pages = clonePagesData(op.pages);
      return { inverse: { type: '_restore_state', ...before }, diff: { type: 'restore_state' } };
    }

    case 'set_blocks': {
      const page = pageAt(session, op.pageIndex);
      const before = page.blocks ? JSON.parse(JSON.stringify(page.blocks)) : null;
      if (op.blocks == null) {
        delete page.blocks;
      } else {
        page.blocks = validateBlocks(op.blocks);
      }
      return {
        inverse: { type: 'set_blocks', pageIndex: op.pageIndex, blocks: before },
        diff: { type: 'set_blocks', pageIndex: op.pageIndex, count: page.blocks ? page.blocks.length : 0 },
      };
    }

    case 'set_theme': {
      const before = session.theme;
      session.theme = validateTheme(op.theme);
      return { inverse: { type: 'set_theme', theme: before }, diff: { type: 'set_theme', before, after: session.theme } };
    }

    case 'set_outline': {
      if (!Array.isArray(op.pages)) throw new DeckError('invalid_arg', 'pages 必须是数组');
      if (op.pages.length > LIMITS.pages) throw new DeckError('too_many', `最多 ${LIMITS.pages} 页`);
      const next = op.pages.map((raw, i) => {
        const page = newPage({
          title: validateTitle(raw.title ?? `第 ${i + 1} 页`),
          lead: raw.lead ? validateLead(raw.lead) : '',
          layoutHint: raw.layoutHint ? validateLayoutHint(raw.layoutHint) : 'text-only',
        });
        return page;
      });
      const before = clonePages(session.pages);
      session.pages = next;
      return {
        inverse: { type: '_restore_pages', pages: before },
        diff: {
          type: 'set_outline',
          before: before.length,
          after: next.length,
          titles: next.map((p) => p.title),
        },
      };
    }

    case 'fill_page': {
      const page = pageAt(session, op.pageIndex);
      const before = clonePage(page);
      if (op.lead !== undefined) page.lead = validateLead(op.lead);
      if (op.bullets !== undefined) page.bullets = validateBullets(op.bullets, maxBullets(page));
      if (op.media !== undefined) page.media = validateMedia(op.media);
      if (op.notes !== undefined) page.notes = validateNotes(op.notes);
      page.written = true;
      return {
        inverse: { type: '_restore_page', index: op.pageIndex, page: before },
        diff: {
          type: 'fill_page',
          pageIndex: op.pageIndex,
          pageTitle: page.title,
          before: { lead: before.lead, bullets: before.bullets },
          after: { lead: page.lead, bullets: page.bullets },
        },
      };
    }

    case 'update_block': {
      const page = pageAt(session, op.pageIndex);
      const before = clonePage(page);
      const block = op.block;
      if (block === 'title') page.title = validateTitle(op.value);
      else if (block === 'lead') page.lead = validateLead(op.value);
      else if (block === 'bullets') page.bullets = validateBullets(op.value, maxBullets(page));
      else if (block === 'media') page.media = validateMedia(op.value);
      else if (block === 'notes') page.notes = validateNotes(op.value);
      else if (block === 'layoutHint') page.layoutHint = validateLayoutHint(op.value);
      else throw new DeckError('invalid_arg', `未知 block: ${block}`);
      if (['bullets', 'media', 'notes'].includes(block)) {
        const v = page[block];
        if (Array.isArray(v) ? v.length > 0 : Boolean(String(v || '').trim())) page.written = true;
      }
      return {
        inverse: { type: '_restore_page', index: op.pageIndex, page: before },
        diff: { type: 'update_block', pageIndex: op.pageIndex, block, before: before[block], after: page[block] },
      };
    }

    case 'insert_page': {
      const at = Math.max(0, Math.min(op.at ?? session.pages.length, session.pages.length));
      const page = newPage(op.page || {});
      // 撤销删除时保留原 id（普通插入/复制仍然生成新 id）
      if (op.keepId && op.page && op.page.id) page.id = op.page.id;
      session.pages.splice(at, 0, page);
      return {
        inverse: { type: 'delete_page', pageIndex: at },
        diff: { type: 'insert_page', pageIndex: at, pageId: page.id, pageTitle: page.title },
      };
    }

    case 'delete_page': {
      const page = pageAt(session, op.pageIndex);
      const snapshot = clonePage(page);
      session.pages.splice(op.pageIndex, 1);
      return {
        // keepId：撤销删除要恢复同一个页 id，否则文件/图片引用会断
        inverse: { type: 'insert_page', at: op.pageIndex, page: snapshot, keepId: true },
        diff: { type: 'delete_page', pageIndex: op.pageIndex, pageId: page.id, pageTitle: page.title },
      };
    }

    case 'reorder': {
      const from = op.from;
      const to = op.to;
      pageAt(session, from);
      if (!Number.isInteger(to) || to < 0 || to >= session.pages.length) {
        throw new DeckError('invalid_arg', `目标位置越界: ${to}`);
      }
      const [page] = session.pages.splice(from, 1);
      session.pages.splice(to, 0, page);
      return {
        inverse: { type: 'reorder', from: to, to: from },
        diff: { type: 'reorder', from, to, pageTitle: page.title },
      };
    }

    case '_txn': {
      const forwards = [];
      for (const inv of [...op.inverses].reverse()) {
        const { inverse: fwd } = applyInternal(session, inv);
        forwards.push(fwd);
      }
      return {
        inverse: { type: '_txn', inverses: forwards.reverse(), label: op.label, count: op.count },
        diff: { type: 'txn', label: op.label, count: op.count },
      };
    }

    case '_restore_pages': {
      const before = clonePages(session.pages);
      session.pages = clonePages(op.pages);
      return { inverse: { type: '_restore_pages', pages: before }, diff: { type: 'restore_pages', count: op.pages.length } };
    }

    case '_restore_page': {
      const current = clonePage(pageAt(session, op.index));
      session.pages[op.index] = clonePage(op.page);
      return { inverse: { type: '_restore_page', index: op.index, page: current }, diff: { type: 'restore_page', pageIndex: op.index } };
    }

    default:
      throw new DeckError('invalid_arg', `未知操作: ${op.type}`);
  }
}

/** 作用一个操作；成功返回 diff，失败抛 DeckError 且状态不变。 */
/* ---------- 版本快照（手动保存点） ---------- */
const clonePagesData = (pages) => pages.map((p) => JSON.parse(JSON.stringify(p)));

export function saveVersion(session, label = '手动保存') {
  const v = {
    id: newId('v'),
    ts: Date.now(),
    label,
    title: session.title,
    theme: session.theme,
    pages: session.pages.map((p) => ({
      id: p.id,
      title: p.title,
      lead: p.lead,
      bullets: [...p.bullets],
      notes: p.notes,
      layoutHint: p.layoutHint,
      blocks: p.blocks ? JSON.parse(JSON.stringify(p.blocks)) : null,
    })),
  };
  session.versions = [v, ...(session.versions || [])].slice(0, 5);
  return v;
}

function applyVersion(session, v) {
  const byId = new Map(session.pages.map((p) => [p.id, p]));
  session.title = v.title;
  session.theme = v.theme;
  session.pages = v.pages.map((sp) => {
    const cur = byId.get(sp.id);
    if (cur) {
      return {
        ...cur,
        title: sp.title,
        lead: sp.lead,
        bullets: [...sp.bullets],
        notes: sp.notes,
        layoutHint: sp.layoutHint,
        ...(sp.blocks ? { blocks: JSON.parse(JSON.stringify(sp.blocks)) } : { blocks: null }),
      };
    }
    const p = newPage({
      title: sp.title,
      lead: sp.lead,
      bullets: sp.bullets,
      notes: sp.notes,
      layoutHint: sp.layoutHint,
    });
    p.id = sp.id;
    if (sp.blocks) p.blocks = JSON.parse(JSON.stringify(sp.blocks));
    return p;
  });
}

export function restoreVersion(session, versionId, meta = {}) {
  const v = (session.versions || []).find((x) => x.id === versionId);
  if (!v) throw new DeckError('not_found', '版本不存在');
  return applyOp(session, { type: 'restore_version', version: v }, meta);
}

/** 作用一个操作；成功返回 diff，失败抛 DeckError 且状态不变。
 *  meta.actor 记录"谁改的"（user / agent），用于像 git 一样追溯。
 *  在事务里（beginTransaction 之后）不直接进 undoStack，而是攒到事务里合并成一条。 */
export function applyOp(session, op, meta = {}) {
  const { inverse, diff } = applyInternal(session, op);
  if (session._txn) {
    session._txn.inverses.push(inverse);
    session._txn.diffs.push(diff);
  } else {
    session.undoStack.push(inverse);
    if (session.undoStack.length > 200) session.undoStack.shift();
  }
  session.redoStack = [];
  session.seq += 1;
  session.updatedAt = Date.now();
  session.history.push({
    seq: session.seq,
    actor: meta.actor || 'user',
    type: op.type,
    diff,
    ts: Date.now(),
  });
  if (session.history.length > 500) session.history.shift();
  return { diff, seq: session.seq };
}

/* ---------- 事务：多步操作合成一次撤销 ---------- */
export function beginTransaction(session, label = '批量操作') {
  if (session._txn) return session._txn; // 不支持嵌套，外层继续用
  session._txn = { label, inverses: [], diffs: [] };
  return session._txn;
}

export function commitTransaction(session) {
  const t = session._txn;
  session._txn = null;
  if (!t || !t.inverses.length) return { count: 0 };
  const entry =
    t.inverses.length === 1 ? t.inverses[0] : { type: '_txn', inverses: t.inverses, label: t.label, count: t.inverses.length };
  session.undoStack.push(entry);
  if (session.undoStack.length > 200) session.undoStack.shift();
  return { count: t.inverses.length, label: t.label };
}

/** 取消事务并回滚已经执行的操作（按相反顺序） */
export function rollbackTransaction(session, meta = {}) {
  const t = session._txn;
  session._txn = null;
  if (!t) return { count: 0 };
  for (const inverse of [...t.inverses].reverse()) applyInternal(session, inverse);
  session.seq += 1;
  session.updatedAt = Date.now();
  session.history.push({ seq: session.seq, actor: meta.actor || 'user', type: 'rollback', diff: { type: 'rollback', count: t.inverses.length }, ts: Date.now() });
  return { count: t.inverses.length };
}

export function undo(session, meta = {}) {
  const inverse = session.undoStack.pop();
  if (!inverse) return { diff: null, seq: session.seq };
  const { inverse: forward, diff } = applyInternal(session, inverse);
  session.redoStack.push(forward);
  session.seq += 1;
  session.updatedAt = Date.now();
  session.history.push({ seq: session.seq, actor: meta.actor || 'user', type: 'undo', diff, ts: Date.now() });
  return { diff, seq: session.seq };
}

export function redo(session, meta = {}) {
  const forward = session.redoStack.pop();
  if (!forward) return { diff: null, seq: session.seq };
  const { inverse, diff } = applyInternal(session, forward);
  session.undoStack.push(inverse);
  session.seq += 1;
  session.updatedAt = Date.now();
  session.history.push({ seq: session.seq, actor: meta.actor || 'user', type: 'redo', diff, ts: Date.now() });
  return { diff, seq: session.seq };
}

/** 自 sinceSeq 以来发生了什么（像 git diff）。 */
export function diffSince(session, sinceSeq = 0, limit = 50) {
  const entries = session.history.filter((h) => h.seq > sinceSeq);
  return {
    from: sinceSeq,
    to: session.seq,
    count: entries.length,
    entries: entries.slice(-limit),
  };
}

/** 给 agent / UI 读的快照：不含内部栈。 */
export function snapshot(session) {
  return {
    id: session.id,
    title: session.title,
    brief: session.brief,
    theme: session.theme,
    phase: derivePhase(session),
    seq: session.seq,
    assets: (session.assets || []).map((a) => ({ id: a.id, mime: a.mime, data: a.data, caption: a.caption })),
    pages: session.pages.map((p) => ({
      id: p.id,
      title: p.title,
      lead: p.lead,
      bullets: p.bullets,
      media: p.media,
      notes: p.notes,
      layoutHint: p.layoutHint,
      background: p.background ? JSON.parse(JSON.stringify(p.background)) : null,
      blocks: p.blocks ? JSON.parse(JSON.stringify(p.blocks)) : null,
      filled: isFilled(p),
      written: p.written === true,
    })),
    stats: { pages: session.pages.length, filled: session.pages.filter(isFilled).length },
  };
}

/** 校验整份文档，返回问题列表（不抛错）。包含版式溢出检测。 */
export function inspect(session) {
  const issues = [];
  session.pages.forEach((p, i) => {
    if (!p.title) issues.push({ pageIndex: i, level: 'error', code: 'missing_title', message: '缺少标题' });
    if (!isFilled(p)) issues.push({ pageIndex: i, level: 'warn', code: 'empty_page', message: '这一页还没有内容' });
    if (!p.notes) issues.push({ pageIndex: i, level: 'info', code: 'missing_notes', message: '没有演讲备注' });

    if (!isFilled(p)) return;
    const geo = deriveBlocks(p, session.theme);
    for (const b of geo.blocks) {
      if (b.kind !== 'text') continue;
      const items = b.items || (b.role === 'bullets' ? p.bullets || [] : []);
      const need =
        b.contentIn ??
        (items.length
          ? estimateBulletsHeightIn(items, b.w, b.sizePt, b.lineHeight)
          : estimateTextHeightIn(roleText(p, b.role), b.w, b.sizePt, b.lineHeight));
      if (need > b.h + 0.12) {
        issues.push({
          pageIndex: i,
          level: 'warn',
          code: 'overflow',
          block: b.role,
          message: `第 ${i + 1} 页的「${b.role}」放不下（需要 ${need.toFixed(1)} 英寸，框高 ${b.h.toFixed(1)}）`,
          needIn: Number(need.toFixed(2)),
          boxIn: Number(b.h.toFixed(2)),
        });
      }
    }
  });
  return issues;
}
