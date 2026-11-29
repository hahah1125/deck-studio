// 左栏：大纲（置顶常驻）+ 页面缩略图（可滚动）
// 与看板一样做增量更新：只替换内容变化的行/缩略图，避免整栏重刷。
import { esc } from './util.js';
import { renderSlideHTML } from '../core/render-html.js';

const LAYOUT_LABEL = {
  'text-only': '要点',
  'left-image': '左图',
  'right-image': '右图',
  'two-col': '两栏',
  hero: '封面',
};

const rowHash = (p, i) => JSON.stringify([p.id, p.title, p.layoutHint, i]);
const thumbHash = (p, i, theme) => JSON.stringify([p.id, p.title, p.lead, p.bullets, p.media, p.layoutHint, theme, i]);

const rowHTML = (p, i, active) => `<li class="orow${i === active ? ' is-active' : ''}" data-index="${i}" data-pid="${p.id}" data-hash="${encodeURIComponent(rowHash(p, i))}">
  <span class="ono">${String(i + 1).padStart(2, '0')}</span>
  <span class="ott">${esc(p.title || '（无标题）')}</span>
  <span class="olay">${LAYOUT_LABEL[p.layoutHint] || ''}</span>
</li>`;

export function paintOutline(el, deck, active) {
  const rows = [...el.children];
  const sameShape = rows.length === deck.pages.length && rows.every((r, i) => r.dataset.pid === deck.pages[i].id);

  if (!sameShape) {
    el.innerHTML = deck.pages.map((p, i) => rowHTML(p, i, active)).join('');
    return;
  }

  deck.pages.forEach((p, i) => {
    const row = rows[i];
    if (row.dataset.hash !== encodeURIComponent(rowHash(p, i))) {
      row.outerHTML = rowHTML(p, i, active);
    } else {
      row.classList.toggle('is-active', i === active);
    }
  });
}

function thumbHTML(p, i, active, theme, scale) {
  return `<button class="thumb${i === active ? ' is-active' : ''}" data-index="${i}" data-pid="${p.id}"
    data-hash="${encodeURIComponent(thumbHash(p, i, theme))}" title="${esc(p.title)}">
    ${renderSlideHTML(p, theme, { scale })}
    <span class="thumb-no">${i + 1}</span>
  </button>`;
}

/** 缩略图按容器宽度自适应缩放，铺满格子 */
export function paintThumbs(el, deck, active, theme) {
  const width = (el.clientWidth || 200) - 2;
  const scale = width / 1280;
  const items = [...el.children];
  const sameShape = items.length === deck.pages.length && items.every((t, i) => t.dataset.pid === deck.pages[i].id);

  if (!sameShape) {
    el.innerHTML = deck.pages.map((p, i) => thumbHTML(p, i, i === active, theme, scale)).join('');
  } else {
    deck.pages.forEach((p, i) => {
      const t = items[i];
      if (t.dataset.hash !== encodeURIComponent(thumbHash(p, i, theme))) {
        t.outerHTML = thumbHTML(p, i, i === active, theme, scale);
      } else {
        t.classList.toggle('is-active', i === active);
      }
    });
  }
  requestAnimationFrame(() => fitThumbs(el));
}

/** 布局变化后按每个缩略图的实际宽度重设缩放 */
export function fitThumbs(el) {
  el.querySelectorAll('.thumb').forEach((t) => {
    const w = t.clientWidth;
    if (!w) return;
    const slide = t.querySelector('.slide');
    if (slide) slide.style.transform = `scale(${w / 1280})`;
  });
}

// 兼容旧调用
export const renderOutline = paintOutline;
export const renderThumbs = paintThumbs;

/* ---------- 工作区 / 项目 ---------- */
export function paintWorkspaces(el, list, activeId) {
  el.innerHTML = list
    .map(
      (w) => `<li class="wsrow${w.id === activeId ? ' is-active' : ''}" data-id="${w.id}" title="${esc(w.name)}">
        <span class="wsname">${esc(w.name)}</span>
        <span class="wscount">${(w.decks || []).length}</span>
      </li>`
    )
    .join('');
}

export function paintProjects(el, decks, activeId) {
  if (!decks.length) {
    el.innerHTML = '<li class="proj-empty">还没有文件</li>';
    return;
  }
  el.innerHTML = decks
    .map(
      (d) => `<li class="projrow${d.id === activeId ? ' is-active' : ''}" data-id="${d.id}" title="${esc(d.title)}">
        <span class="picon">▤</span>
        <span class="pname">${esc(d.title)}</span>
        <span class="pcount">${d.pages ?? 0}</span>
        <span class="frow-acts proj-acts">
          <button data-proj-act="rename" title="重命名工程">✎</button>
          <button data-proj-act="copy" title="复制一份">⧉</button>
          <button data-proj-act="delete" title="删除工程">✕</button>
        </span>
      </li>`
    )
    .join('');
}

/** 工程文件树：deck.json / outline.md / pages/ / assets/ / exports/ */
export function paintFiles(el, tree, activePid) {
  const row = (n) => {
    const isPage = n.path.startsWith('pages/');
    const active = isPage && n.file?.content?.id === activePid;
    const icon = n.kind === 'binary' ? '🖼' : n.kind === 'export' ? '⇩' : '▤';
    const label = n.label || n.path.split('/').pop();
    const count = isPage ? (n.file?.content?.bullets || []).length : '';
    const acts = isPage
      ? `<span class="frow-acts"><button data-file-act="rename" title="重命名">✎</button><button data-file-act="delete" title="删除这一页">✕</button></span>`
      : '';
    return `<li class="filerow${active ? ' is-active' : ''}" data-path="${esc(n.path)}" title="${esc(n.path)}">
      <span class="picon">${icon}</span>
      <span class="pname">${esc(label)}</span>
      ${count !== '' ? `<span class="pcount">${count}</span>` : ''}
      ${acts}
    </li>`;
  };

  el.innerHTML = tree
    .map((node) => {
      if (!node.folder) return row(node);
      return `<li class="tree-folder"><span class="ticon">▾</span>${esc(node.path)}/</li>` + node.children.map(row).join('');
    })
    .join('');
}
