// 左栏：大纲（置顶常驻）+ 页面缩略图（可滚动）
import { esc } from './util.js';
import { renderSlideHTML } from '../core/render-html.js';

const LAYOUT_LABEL = {
  'text-only': '要点',
  'left-image': '左图',
  'right-image': '右图',
  'two-col': '两栏',
  hero: '封面',
};

export function renderOutline(el, deck, activeIndex) {
  el.innerHTML = deck.pages
    .map(
      (p, i) => `<li class="orow${i === activeIndex ? ' is-active' : ''}" data-index="${i}">
        <span class="ono">${String(i + 1).padStart(2, '0')}</span>
        <span class="ott">${esc(p.title || '（无标题）')}</span>
        <span class="olay">${LAYOUT_LABEL[p.layoutHint] || ''}</span>
      </li>`
    )
    .join('');
}

/** 缩略图按容器宽度自适应缩放，铺满格子 */
export function renderThumbs(el, deck, activeIndex, theme) {
  const width = (el.clientWidth || 200) - 2;
  const scale = width / 1280;
  el.innerHTML = deck.pages
    .map(
      (p, i) => `<button class="thumb${i === activeIndex ? ' is-active' : ''}" data-index="${i}" title="${esc(p.title)}">
        ${renderSlideHTML(p, theme, { scale })}
        <span class="thumb-no">${i + 1}</span>
      </button>`
    )
    .join('');
}
