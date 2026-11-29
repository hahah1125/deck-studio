// 看板：卡片渲染 + 就地编辑 + 拖拽排序 + 选中
import { esc } from './util.js';

const LAYOUT_LABEL = {
  'text-only': '要点',
  'left-image': '左图',
  'right-image': '右图',
  'two-col': '两栏',
  hero: '封面',
};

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

  return `<article class="card${active ? ' is-active' : ''}${isHero ? ' is-hero' : ''}" data-index="${index}">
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

/** 把卡片墙挂上去：选中、双击编辑、拖拽排序 */
export function mountBoard(el, deck, active, actions) {
  el.innerHTML = `<div class="board">${deck.pages.map((p, i) => cardHTML(p, i, i === active)).join('')}</div>`;

  // 自己在 click 里做双击判定：第一次点击会触发选中重渲染，
  // 元素被替换后浏览器不再补发 dblclick，靠原生事件会永远进不了编辑态。
  let last = { key: '', t: 0 };

  el.onclick = (e) => {
    const act = e.target.closest('[data-act]');
    if (act) {
      e.stopPropagation();
      const card = act.closest('.card');
      const idx = Number(card.dataset.index);
      if (act.dataset.act === 'dup') actions.duplicate(idx);
      else if (act.dataset.act === 'del') actions.remove(idx);
      else if (act.dataset.act === 'png') actions.downloadPng(idx);
      return;
    }

    // 正在编辑时，点击交给 contenteditable 自己处理（光标定位/选择）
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

  enableDrag(el, actions);
}

function beginEdit(field, pageIndex, actions) {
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

function enableDrag(el, actions) {
  let from = null;

  el.querySelectorAll('.card').forEach((card) => {
    const head = card.querySelector('.card-head');
    head.addEventListener('dragstart', (e) => {
      from = Number(card.dataset.index);
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(from));
    });
    head.addEventListener('dragend', () => {
      from = null;
      card.classList.remove('dragging');
      el.querySelectorAll('.card').forEach((c) => c.classList.remove('drop-target'));
    });

    card.addEventListener('dragover', (e) => {
      if (from === null) return;
      e.preventDefault();
      card.classList.add('drop-target');
    });
    card.addEventListener('dragleave', () => card.classList.remove('drop-target'));
    card.addEventListener('drop', (e) => {
      e.preventDefault();
      card.classList.remove('drop-target');
      const to = Number(card.dataset.index);
      if (from !== null && to !== from) actions.reorder(from, to);
    });
  });
}
