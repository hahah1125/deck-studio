// 工程文件模型：会话 ⇄ 文件（deck.json / pages/*.json / assets/* / outline.md / exports/*）
import assert from 'node:assert/strict';
import { createSession, applyOp, snapshot } from '../bundle/core/session.js';
import { filesFromSession, sessionFromFiles, fileTree, projectSize, validatePageFile } from '../bundle/core/project.js';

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

const SRC = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';

function demo() {
  const s = createSession({ title: '珠海航展 2026' });
  applyOp(s, {
    type: 'set_outline',
    pages: [
      { title: '封面', lead: '从看飞机到看体系', layoutHint: 'hero' },
      { title: '一页看懂', lead: '规模创纪录', layoutHint: 'text-only' },
      { title: '亮点装备', lead: '有人/无人协同', layoutHint: 'left-image' },
    ],
  });
  applyOp(s, { type: 'fill_page', pageIndex: 1, bullets: ['参展 1200 家', '静态 12 万㎡'], notes: '数字只讲三个' });
  applyOp(s, { type: 'fill_page', pageIndex: 2, bullets: ['歼-35A'], media: [{ caption: '歼-35A', ratio: '16:9', src: SRC }] });
  return s;
}

check('会话 → 文件：deck.json / pages / assets / outline.md', () => {
  const files = filesFromSession(demo());
  assert.ok(files['deck.json']);
  assert.ok(files['outline.md']);
  const pageFiles = Object.keys(files).filter((k) => k.startsWith('pages/'));
  assert.equal(pageFiles.length, 3);
  const assetFiles = Object.keys(files).filter((k) => k.startsWith('assets/'));
  assert.equal(assetFiles.length, 1);
  assert.equal(files['deck.json'].content.pageOrder.length, 3);
  assert.match(files['outline.md'].content, /# 珠海航展 2026/);
  assert.match(files['outline.md'].content, /亮点装备/);
});

check('文件 → 会话：标题/主题/页序/内容/图片都能还原', () => {
  const s = demo();
  const files = filesFromSession(s);
  const back = sessionFromFiles(files, { id: s.id });
  assert.equal(back.title, '珠海航展 2026');
  assert.equal(back.theme, s.theme);
  assert.equal(back.pages.length, 3);
  assert.equal(back.pages[1].title, '一页看懂');
  assert.deepEqual(back.pages[1].bullets, ['参展 1200 家', '静态 12 万㎡']);
  assert.equal(back.pages[1].notes, '数字只讲三个');
  assert.equal(back.pages[2].media[0].caption, '歼-35A');
  assert.equal(back.pages[2].media[0].src, SRC);
});

check('页序以 deck.json 为准', () => {
  const s = demo();
  applyOp(s, { type: 'reorder', from: 2, to: 0 });
  const back = sessionFromFiles(filesFromSession(snapshot(s)));
  assert.equal(back.pages[0].title, '亮点装备');
});

check('文件树：deck.json、outline.md、pages/、assets/ 分组', () => {
  const tree = fileTree(filesFromSession(demo(), { exports: [{ name: 'deck.pptx', at: 1 }] }));
  const names = tree.map((n) => n.path);
  assert.deepEqual(names.slice(0, 2), ['deck.json', 'outline.md']);
  assert.ok(names.includes('pages'));
  assert.ok(names.includes('assets'));
  assert.ok(names.includes('exports'));
  const pages = tree.find((n) => n.path === 'pages');
  assert.equal(pages.children.length, 3);
  assert.match(pages.children[0].label, /封面/);
});

check('工程体积可估算', () => {
  const size = projectSize(filesFromSession(demo()));
  assert.ok(size > 100 && size < 100000, String(size));
});

check('页文件校验', () => {
  assert.equal(validatePageFile({ title: 'A', bullets: [] }), true);
  assert.throws(() => validatePageFile({ title: 'x'.repeat(50), bullets: [] }), /标题/);
  assert.throws(() => validatePageFile({ title: 'A', bullets: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }), /要点/);
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
