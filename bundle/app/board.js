// 看板：所有页平铺成卡片，一屏看全。卡片是"文字卡"，不是缩略图——保证可读。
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
  const bullets = (page.bullets || []).map((b) => `<li>${esc(b)}</li>`).join('');
  const media = (page.media || [])
    .map((m) => `<div class="card-media">🖼 ${esc(m.caption)}</div>`)
    .join('');
  const notes = page.notes ? `<div class="card-notes">${esc(page.notes)}</div>` : '';

  const body = isHero
    ? ''
    : bullets
      ? `<ul class="card-bullets">${bullets}</ul>`
      : '<div class="card-empty">还没有内容</div>';

  return `<article class="card${active ? ' is-active' : ''}${isHero ? ' is-hero' : ''}" data-index="${index}">
    <header class="card-head">
      <span class="card-no">${String(index + 1).padStart(2, '0')}</span>
      <span class="card-layout">${LAYOUT_LABEL[page.layoutHint] || page.layoutHint}</span>
    </header>
    <h3 class="card-title">${esc(page.title || '（无标题）')}</h3>
    ${page.lead ? `<p class="card-lead">${esc(page.lead)}</p>` : ''}
    ${body}
    ${media}
    ${notes}
  </article>`;
}

export function renderBoard(el, deck, activeIndex) {
  el.innerHTML = deck.pages.map((p, i) => cardHTML(p, i, i === activeIndex)).join('');
}
