// 看板：每张卡片就是"这一页的真实样子"（16:9 幻灯片缩略图），而不是文字摘要。
// 双击卡片 → 进幻灯片视图就地编辑；图位点击 → 选图。
import { esc } from './util.js';
import { renderSlideHTML } from '../core/render-html.js';

const LAYOUT_LABEL = {
  'text-only': '要点',
  'left-image': '左图',
  'right-image': '右图',
  'two-col': '两栏',
  hero: '封面',
};

const cardHash = (page, index, theme) =>
  JSON.stringify([page.id, page.title, page.lead, page.bullets, page.notes, page.media, page.layoutHint, theme, index]);

export function cardHTML(page, index, active, theme = 'biz') {
  const notes = page.notes ? `<div class="card-notes" data-field="notes">${esc(page.notes)}</div>` : '';
  return `<article class="card${active ? ' is-active' : ''}" data-index="${index}" data-pid="${page.id}" data-hash="${encodeURIComponent(cardHash(page, index, theme))}">
    <header class="card-head" draggable="true" title="拖动排序">
      <span class="card-no">${String(index + 1).padStart(2, '0')}</span>
      <span class="card-layout">${LAYOUT_LABEL[page.layoutHint] || page.layoutHint}</span>
      <span class="card-acts">
        <button data-act="png" title="导出这一页 PNG">⇩</button>
        <button data-act="dup" title="复制这一页">⧉</button>
        <button data-act="del" title="删除这一页">✕</button>
      </span>
    </header>
    <div class="card-preview" data-preview>${renderSlideHTML(page, theme, { scale: 0.24 })}</div>
    ${notes}
  </article>`;
}

/** 按卡片实际宽度缩放缩略图（不改 DOM，只改 transform） */
export function fitPreviews(el) {
  el.querySelectorAll('[data-preview]').forEach((p) => {
    const w = p.clientWidth;
    if (!w) return;
    p.style.height = `${Math.round((w * 9) / 16)}px`;
    const slide = p.firstElementChild;
    if (slide) slide.style.transform = `scale(${w / 1280})`;
  });
}

/** 首次挂载：绑定委托事件（只绑一次） */
export function mountBoard(el, deck, active, actions) {
  el.innerHTML = '<div class="board"></div>';
  bindBoard(el, actions);
  paintBoard(el, deck, active, actions);
}

export function paintBoard(el, deck, active, actions) {
  const board = el.querySelector(':scope > .board');
  if (!board) return mountBoard(el, deck, active, actions);

  const cards = [...board.children];
  const sameShape =
    cards.length === deck.pages.length && cards.every((c, i) => c.dataset.pid === deck.pages[i].id);
  const theme = deck.theme;

  if (!sameShape) {
    board.innerHTML = deck.pages.map((p, i) => cardHTML(p, i, i === active, theme)).join('');
  } else {
    deck.pages.forEach((page, i) => {
      const card = cards[i];
      if (card.dataset.hash !== encodeURIComponent(cardHash(page, i, theme))) {
        card.outerHTML = cardHTML(page, i, i === active, theme);
        return;
      }
      card.classList.toggle('is-active', i === active);
    });
  }
  requestAnimationFrame(() => fitPreviews(el));
}

function bindBoard(el, actions) {
  let last = { key: '', t: 0 };

  // 删除要"再点一次确认"（3 秒内有效），避免误删
  const twoStep = (btn, fn) => {
    if (btn.dataset.confirm === '1') {
      delete btn.dataset.confirm;
      btn.textContent = '✕';
      fn();
      return;
    }
    btn.dataset.confirm = '1';
    btn.textContent = '确认?';
    setTimeout(() => {
      if (btn.isConnected && btn.dataset.confirm === '1') {
        delete btn.dataset.confirm;
        btn.textContent = '✕';
      }
    }, 3000);
  };

  el.onclick = (e) => {
    const act = e.target.closest('[data-act]');
    if (act) {
      e.stopPropagation();
      const idx = Number(act.closest('.card').dataset.index);
      if (act.dataset.act === 'dup') actions.duplicate(idx);
      else if (act.dataset.act === 'del') twoStep(act, () => actions.remove(idx));
      else if (act.dataset.act === 'png') actions.downloadPng(idx);
      return;
    }
    const card = e.target.closest('.card');
    if (!card) return;
    const idx = Number(card.dataset.index);

    // 点图位：选图
    if (e.target.closest('[data-field="media"]')) {
      actions.pickImage(idx);
      return;
    }

    // 双击判定（第一次点击会触发选中重渲染，浏览器不再补发 dblclick）
    const key = `${idx}:card`;
    const now = Date.now();
    if (now - last.t < 420 && last.key === key) {
      last = { key: '', t: 0 };
      actions.editPage(idx);
      return;
    }
    last = { key, t: now };
    actions.select(idx);
  };

  // 笔记仍可就地改（它不在缩略图里）
  el.ondblclick = (e) => {
    const notes = e.target.closest('[data-field="notes"]');
    if (!notes) return;
    e.preventDefault();
    e.stopPropagation();
    beginEdit(notes, Number(notes.closest('.card').dataset.index), actions);
  };

  // 拖拽委托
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

  window.addEventListener('resize', () => fitPreviews(el));
}

/** 就地编辑（笔记等小字字段；幻灯片视图里也用这个） */
export function beginEdit(field, pageIndex, actions) {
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
      const holder = field.closest('.blk-text') || field.closest('.card');
      const next = [...holder.querySelectorAll('[data-field="bullet"]')].map((n) =>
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
