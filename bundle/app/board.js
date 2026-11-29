// 看板：卡片渲染 + 就地编辑 + 拖拽排序 + 选中
// 渲染是增量的：只替换内容变化的那张卡片，不重刷整个看板（避免闪烁与滚动位置丢失）。
import { esc } from './util.js';

const LAYOUT_LABEL = {
  'text-only': '要点',
  'left-image': '左图',
  'right-image': '右图',
  'two-col': '两栏',
  hero: '封面',
};

const cardHash = (page, index) =>
  JSON.stringify([page.id, page.title, page.lead, page.bullets, page.notes, page.media, page.layoutHint, index]);

export function cardHTML(page, index, active) {
  const isHero = page.layoutHint === 'hero';
  const bullets = (page.bullets || [])
    .map((b, i) => `<li data-field="bullet" data-bi="${i}">${esc(b)}</li>`)
    .join('');
  const media = (page.media || [])
    .map((m) => `<div class="card-media">🖼 ${esc(m.caption)}</div>`)
    .join('');
  const notes = page.notes ? `<div class="card-notes" data-field="notes">${esc(page.notes)}</div>` : '';

  const body = isHero
    ? ''
    : bullets
      ? `<ul class="card-bullets">${bullets}</ul>`
      : '<div class="card-empty">还没有内容</div>';

  return `<article class="card${active ? ' is-active' : ''}${isHero ? ' is-hero' : ''}" data-index="${index}" data-pid="${page.id}" data-hash="${encodeURIComponent(cardHash(page, index))}">
    <header class="card-head" draggable="true" title="拖动排序">
      <span class="card-no">${String(index + 1).padStart(2, '0')}</span>
      <span class="card-layout">${LAYOUT_LABEL[page.layoutHint] || page.layoutHint}</span>
      <span class="card-acts">
        <button data-act="png" title="导出这一页 PNG">⇩</button>
        <button data-act="dup" title="复制这一页">⧉</button>
        <button data-act="del" title="删除这一页">✕</button>
      </span>
    </header>
    <h3 class="card-title" data-field="title">${esc(page.title || '（无标题）')}</h3>
    ${page.lead ? `<p class="card-lead" data-field="lead">${esc(page.lead)}</p>` : ''}
    ${body}
    ${media}
    ${notes}
  </article>`;
}

/** 首次挂载：绑定委托事件（只绑一次） */
export function mountBoard(el, deck, active, actions) {
  el.innerHTML = `<div class="board"></div>`;
  bindBoard(el, actions);
  paintBoard(el, deck, active, actions);
}

export function paintBoard(el, deck, active, actions) {
  const board = el.querySelector(':scope > .board');
  if (!board) return mountBoard(el, deck, active, actions);

  const cards = [...board.children];
  const sameShape =
    cards.length === deck.pages.length && cards.every((c, i) => c.dataset.pid === deck.pages[i].id);

  if (!sameShape) {
    board.innerHTML = deck.pages.map((p, i) => cardHTML(p, i, i === active)).join('');
    return;
  }

  const editingCard = el.querySelector('[contenteditable="plaintext-only"]')?.closest('.card');
  deck.pages.forEach((page, i) => {
    const card = cards[i];
    if (card === editingCard) return; // 正在编辑的卡片不要动它
    if (card.dataset.hash !== encodeURIComponent(cardHash(page, i))) {
      card.outerHTML = cardHTML(page, i, i === active);
      return;
    }
    card.classList.toggle('is-active', i === active);
  });
}

function bindBoard(el, actions) {
  // 双击判定放在 click 里：第一次点击会触发选中重渲染，浏览器不会再补发 dblclick
  let last = { key: '', t: 0 };

  el.onclick = (e) => {
    const act = e.target.closest('[data-act]');
    if (act) {
      e.stopPropagation();
      const idx = Number(act.closest('.card').dataset.index);
      if (act.dataset.act === 'dup') actions.duplicate(idx);
      else if (act.dataset.act === 'del') actions.remove(idx);
      else if (act.dataset.act === 'png') actions.downloadPng(idx);
      return;
    }

    if (el.querySelector('[contenteditable="true"], [contenteditable="plaintext-only"]')) return;

    const card = e.target.closest('.card');
    if (!card) return;
    const idx = Number(card.dataset.index);

    const field = e.target.closest('[data-field]');
    if (field) {
      const key = `${idx}:${field.dataset.field}:${field.dataset.bi ?? ''}`;
      const now = Date.now();
      if (now - last.t < 420 && last.key === key) {
        last = { key: '', t: 0 };
        const selector =
          `[data-field="${field.dataset.field}"]` + (field.dataset.bi !== undefined ? `[data-bi="${field.dataset.bi}"]` : '');
        const fresh = el.querySelector(`.card[data-index="${idx}"] ${selector}`);
        if (fresh) {
          beginEdit(fresh, idx, actions);
          return;
        }
      }
      last = { key, t: now };
    }
    actions.select(idx);
  };

  el.ondblclick = (e) => {
    const field = e.target.closest('[data-field]');
    if (!field) return;
    e.preventDefault();
    e.stopPropagation();
    beginEdit(field, Number(field.closest('.card').dataset.index), actions);
  };

  // 拖拽用委托：卡片节点会被增量替换，不能逐卡绑定
  let from = null;
  el.addEventListener('dragstart', (e) => {
    const head = e.target.closest('.card-head');
    if (!head) return;
    const card = head.closest('.card');
    from = Number(card.dataset.index);
    card.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(from));
  });
  el.addEventListener('dragend', () => {
    from = null;
    el.querySelectorAll('.dragging').forEach((c) => c.classList.remove('dragging'));
    el.querySelectorAll('.drop-target').forEach((c) => c.classList.remove('drop-target'));
  });
  el.addEventListener('dragover', (e) => {
    const card = e.target.closest('.card');
    if (from === null || !card) return;
    e.preventDefault();
    card.classList.add('drop-target');
  });
  el.addEventListener('dragleave', (e) => {
    const card = e.target.closest('.card');
    if (card) card.classList.remove('drop-target');
  });
  el.addEventListener('drop', (e) => {
    const card = e.target.closest('.card');
    if (!card || from === null) return;
    e.preventDefault();
    card.classList.remove('drop-target');
    const to = Number(card.dataset.index);
    if (to !== from) actions.reorder(from, to);
    from = null;
  });
}

function beginEdit(field, pageIndex, actions) {
  // 双击会同时触发 click 判定与原生 dblclick，避免重复进入编辑（否则会挂两个 blur 提交器）
  if (field.getAttribute('contenteditable') === 'plaintext-only') return;
  const kind = field.dataset.field;
  const original = field.textContent;
  field.contentEditable = 'plaintext-only';
  field.classList.add('editing');
  field.focus();

  const sel = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(field);
  sel.removeAllRanges();
  sel.addRange(range);

  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    field.contentEditable = 'false';
    field.classList.remove('editing');
    const value = field.textContent.trim();
    if (!commit || value === original.trim()) return;
    if (kind === 'title') actions.updateBlock(pageIndex, 'title', value);
    else if (kind === 'lead') actions.updateBlock(pageIndex, 'lead', value);
    else if (kind === 'notes') actions.updateBlock(pageIndex, 'notes', value);
    else if (kind === 'bullet') {
      const bi = Number(field.dataset.bi);
      const next = [...(field.closest('.card').querySelectorAll('[data-field="bullet"]') || [])].map((n) =>
        n === field ? value : n.textContent.trim()
      );
      actions.updateBlock(pageIndex, 'bullets', next);
    }
  };

  field.addEventListener('blur', () => finish(true), { once: true });
  field.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      field.blur();
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      field.textContent = original;
      finish(false);
    }
  });
}
