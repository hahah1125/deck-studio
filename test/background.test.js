// 页面背景：校验、设置/撤销、应用到所有页、工程往返、渲染。
import assert from 'node:assert/strict';
import { createSession, applyOp, undo, snapshot } from '../bundle/core/session.js';
import { validateBackground } from '../bundle/core/schema.js';
import { renderSlideHTML } from '../bundle/core/render-html.js';
import { renderPageSVG } from '../bundle/core/render-svg.js';
import { filesFromSession, sessionFromFiles } from '../bundle/core/project.js';

const SRC = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';

let pass = 0;
let fail = 0;
const check = (name, fn) => {
  try {
    fn();
    pass += 1;
    console.log(`✓ ${name}`);
  } catch (e) {
    fail += 1;
    console.log(`✗ ${name}\n   ${e.message}`);
  }
};

const deck = (n = 2) => {
  const s = createSession({ title: '背景测试' });
  applyOp(s, { type: 'set_outline', pages: Array.from({ length: n }, (_, i) => ({ title: `第${i + 1}页`, layoutHint: 'text-only' })) });
  return s;
};

check('validateBackground：拒绝非图片/超大，默认值正确', () => {
  assert.throws(() => validateBackground({ src: 'http://x/a.png' }), /data:image/);
  assert.throws(() => validateBackground({ src: 'data:image/png;base64,' + 'A'.repeat(91000) }), /太大/);
  const b = validateBackground({ src: SRC });
  assert.equal(b.fit, 'cover');
  assert.equal(b.dim, 0);
  assert.equal(validateBackground({ src: SRC, fit: 'fill', dim: 2 }).dim, 0.8);
});

check('set_background 可撤销', () => {
  const s = deck(2);
  applyOp(s, { type: 'set_background', pageIndex: 0, background: { src: SRC, dim: 0.3 } });
  assert.ok(snapshot(s).pages[0].background.src.startsWith('data:image/'));
  undo(s);
  assert.equal(snapshot(s).pages[0].background, null);
});

check('set_background applyAll 影响所有页', () => {
  const s = deck(3);
  applyOp(s, { type: 'set_background', pageIndex: 0, applyAll: true, background: { src: SRC } });
  assert.ok(snapshot(s).pages.every((p) => p.background && p.background.src === SRC));
});

check('工程往返保留背景', () => {
  const s = deck(2);
  applyOp(s, { type: 'set_background', pageIndex: 1, background: { src: SRC, dim: 0.5 } });
  const back = sessionFromFiles(filesFromSession(s));
  assert.equal(back.pages[1].background.dim, 0.5);
});

check('渲染：HTML 有背景层，SVG 有背景图', () => {
  const s = deck(1);
  applyOp(s, { type: 'set_background', pageIndex: 0, background: { src: SRC, dim: 0.2 } });
  const page = snapshot(s).pages[0];
  const html = renderSlideHTML(page, s.theme);
  assert.match(html, /class="slide-bg"/);
  assert.match(html, /class="slide-dim"/);
  const svg = renderPageSVG(page, s.theme);
  assert.match(svg, /<image href="data:image\/png/);
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
