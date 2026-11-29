// 工程 = 一个工作目录。目录里是文件，不是"一个 JSON 里装着整个 deck"。
//   deck.json            元信息：标题、主题、页序
//   outline.md           结构大纲（派生，只读）
//   pages/<id>.page.json 每页内容（标题/结论/要点/图/备注/版式）
//   assets/<id>.<ext>    图片（二进制拆出来单独存）
//   exports/<name>.pptx  导出产物（只记元信息，文件在用户机器上）
import { LIMITS } from './schema.js';

export const PROJECT_VERSION = 1;

const slug = (s) =>
  String(s || 'page')
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 40)
    .replace(/^-|-$/g, '') || 'page';

export function outlineText(session) {
  const lines = [`# ${session.title}`, ''];
  session.pages.forEach((p, i) => {
    lines.push(`${i + 1}. ${p.title || '（无标题）'}  ·  ${p.layoutHint}`);
    if (p.lead) lines.push(`   > ${p.lead}`);
  });
  return lines.join('\n');
}

/** 会话 → 工程文件（纯函数，便于测试与导出） */
export function filesFromSession(session, { exports = [] } = {}) {
  const files = {};
  const pageOrder = [];
  // 版本快照：versions/<序号>-<id>.json（可读、可回滚）
  (session.versions || []).forEach((v, i) => {
    files[`versions/${String(i + 1).padStart(2, '0')}-${v.id}.json`] = {
      kind: 'json',
      versionId: v.id,
      label: v.label,
      ts: v.ts,
      content: v,
    };
  });


  // 未分配的素材（素材库）：assets/<id>.<ext>，不带 page
  for (const a of session.assets || []) {
    const ext = String(a.mime || 'image/jpeg').split('/')[1].replace('jpeg', 'jpg');
    files[`assets/${a.id}.${ext}`] = {
      kind: 'binary',
      mime: a.mime || 'image/jpeg',
      data: a.data,
      assetId: a.id,
      caption: a.caption || '',
      ...(a.source ? { source: a.source } : {}),
    };
  }

  session.pages.forEach((p, i) => {
    const media = (p.media || []).map((m) => {
      if (m.src && /^data:image\//.test(m.src)) {
        const mime = /^data:(image\/[a-z+]+);base64,/.exec(m.src)?.[1] || 'image/jpeg';
        const ext = mime.split('/')[1].replace('jpeg', 'jpg');
        const path = `assets/${p.id}.${ext}`;
        files[path] = { kind: 'binary', mime, data: m.src.split(',')[1], page: p.id };
        return { caption: m.caption, ratio: m.ratio, fit: m.fit || 'cover', asset: path, ...(m.source ? { source: m.source } : {}) };
      }
      return { caption: m.caption, ratio: m.ratio };
    });

    const path = `pages/${String(i + 1).padStart(2, '0')}-${slug(p.title)}.${p.id}.page.json`;
    files[path] = {
      kind: 'json',
      content: {
        id: p.id,
        title: p.title,
        lead: p.lead,
        bullets: p.bullets || [],
        media,
        notes: p.notes || '',
        layout: p.layoutHint,
        ...(p.blocks ? { blocks: p.blocks } : {}),
        ...(p.background ? { background: p.background } : {}),
      },
    };
    pageOrder.push(p.id);
  });

  files['deck.json'] = {
    kind: 'json',
    content: {
      version: PROJECT_VERSION,
      title: session.title,
      theme: session.theme,
      pageOrder,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    },
  };
  files['outline.md'] = { kind: 'text', content: outlineText(session) };

  for (const e of exports) {
    files[`exports/${e.name}`] = { kind: 'export', at: e.at, size: e.size || 0 };
  }

  return files;
}

/** 工程文件 → 会话（装载） */
export function sessionFromFiles(files, { id, title } = {}) {
  const deck = files['deck.json']?.content;
  if (!deck) throw new Error('工程缺少 deck.json');
  const order = Array.isArray(deck.pageOrder) ? deck.pageOrder : [];

  const byId = new Map();
  for (const [path, f] of Object.entries(files)) {
    if (f.kind !== 'json' || !path.startsWith('pages/')) continue;
    byId.set(f.content.id, f.content);
  }

  const pages = [];
  const assets = [];
  const versions = [];
  for (const [path, f] of Object.entries(files)) {
    if (f.kind === 'binary' && !f.page && f.assetId) {
      assets.push({ id: f.assetId, mime: f.mime, data: f.data, caption: f.caption || '', ...(f.source ? { source: f.source } : {}) });
    } else if (f.kind === 'json' && path.startsWith('versions/')) {
      const v = f.content;
      if (v && Array.isArray(v.pages)) versions.push({ ...v, id: v.id || f.versionId || path });
    }
  }
  for (const pid of order) {
    const c = byId.get(pid);
    if (!c) continue;
    const media = (c.media || []).map((m) => {
      if (m.asset && files[m.asset]) {
        const a = files[m.asset];
        return {
          caption: m.caption,
          ratio: m.ratio || '16:9',
          fit: m.fit || 'cover',
          src: `data:${a.mime};base64,${a.data}`,
          ...(m.source ? { source: m.source } : {}),
        };
      }
      return { caption: m.caption, ratio: m.ratio || '16:9' };
    });
    pages.push({
      id: c.id,
      title: c.title,
      lead: c.lead || '',
      bullets: c.bullets || [],
      media,
      notes: c.notes || '',
      layoutHint: c.layout || 'text-only',
      blocks: Array.isArray(c.blocks) ? c.blocks : null,
      background: c.background || null,
      written: Boolean((c.bullets || []).length || c.lead || c.notes),
    });
  }

  return {
    id,
    title: deck.title || title || '未命名工程',
    theme: deck.theme || 'biz',
    pages,
    assets,
    versions: versions.sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 5),
    brief: {},
    seq: 0,
    createdAt: deck.createdAt || Date.now(),
    updatedAt: deck.updatedAt || Date.now(),
    undoStack: [],
    redoStack: [],
    history: [],
  };
}

/** 工程体积（字节近似），用来提示 Anna 256KB 存储上限 */
export function projectSize(files) {
  let n = 0;
  for (const f of Object.values(files)) {
    if (f.kind === 'binary') n += f.data.length;
    else if (f.kind === 'json') n += JSON.stringify(f.content).length;
    else if (f.kind === 'text') n += String(f.content).length;
  }
  return n;
}

/** 文件树（按目录分组，供左栏渲染） */
export function fileTree(files) {
  const roots = [];
  const folders = new Map();
  const sorted = Object.keys(files).sort((a, b) => {
    const rank = (p) => (p === 'deck.json' ? 0 : p === 'outline.md' ? 1 : p.startsWith('pages/') ? 2 : p.startsWith('assets/') ? 3 : p.startsWith('versions/') ? 5 : 4);
    return rank(a) - rank(b) || a.localeCompare(b);
  });

  for (const path of sorted) {
    const f = files[path];
    const [head, ...rest] = path.split('/');
    const node = { path, kind: f.kind, file: f };
    if (!rest.length) {
      roots.push(node);
      continue;
    }
    if (!folders.has(head)) {
      const folder = { path: head, folder: true, children: [] };
      folders.set(head, folder);
      roots.push(folder);
    }
    if (head === 'pages') {
      const c = f.content || {};
      node.label = `${String(c.title || '未命名').slice(0, 18)}  ·  ${String(c.layout || '')}`;
    } else if (head === 'assets') {
      const net = f.source ? ' · 网络图' : '';
      node.label = `${f.caption || rest.join('/')}  ·  ${Math.round((f.data || '').length / 1024)}KB${net}`;
    } else if (head === 'versions') {
      const when = f.ts ? new Date(f.ts).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
      node.label = `${f.label || '版本'} · ${when}`;
    } else if (head === 'exports') {
      node.label = `${rest.join('/')}`;
    }
    folders.get(head).children.push(node);
  }
  return roots;
}

/** 单页文件的内容是否合法（给"文件级"编辑用） */
export function validatePageFile(content) {
  if (!content || typeof content !== 'object') throw new Error('页文件必须是对象');
  if (typeof content.title !== 'string' || [...content.title].length > LIMITS.title) throw new Error('标题不合法');
  if (!Array.isArray(content.bullets) || content.bullets.length > LIMITS.bulletsTwoCol) throw new Error('要点不合法');
  return true;
}
