// 版本快照：保存点、工程 versions/ 文件、恢复、撤销、刷新后仍在。
import assert from 'node:assert/strict';
import { createSession, applyOp, undo, snapshot, saveVersion, restoreVersion } from '../bundle/core/session.js';
import { filesFromSession, sessionFromFiles, fileTree } from '../bundle/core/project.js';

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

const deck = () => {
  const s = createSession({ title: '版本测试' });
  applyOp(s, { type: 'set_outline', pages: [{ title: '第一页', layoutHint: 'text-only' }, { title: '第二页', layoutHint: 'text-only' }] });
  return s;
};

check('保存版本：生成快照且最多 5 个', () => {
  const s = deck();
  for (let i = 0; i < 7; i++) saveVersion(s, `v${i}`);
  assert.equal(s.versions.length, 5);
  assert.equal(s.versions[0].label, 'v6');
});

check('恢复版本：改回内容且可撤销', () => {
  const s = deck();
  const v = saveVersion(s, '原始');
  applyOp(s, { type: 'update_block', pageIndex: 0, block: 'title', value: '改坏了' });
  assert.equal(snapshot(s).pages[0].title, '改坏了');

  restoreVersion(s, v.id);
  assert.equal(snapshot(s).pages[0].title, '第一页');

  undo(s);
  assert.equal(snapshot(s).pages[0].title, '改坏了');
});

check('恢复版本：删掉的页会回来', () => {
  const s = deck();
  const v = saveVersion(s, '两页');
  applyOp(s, { type: 'delete_page', pageIndex: 1 });
  assert.equal(snapshot(s).pages.length, 1);
  restoreVersion(s, v.id);
  assert.equal(snapshot(s).pages.length, 2);
  assert.equal(snapshot(s).pages[1].title, '第二页');
});

check('版本写进工程文件 versions/，可读回', () => {
  const s = deck();
  saveVersion(s, '保存点');
  const files = filesFromSession(s);
  const paths = Object.keys(files).filter((p) => p.startsWith('versions/'));
  assert.equal(paths.length, 1);
  assert.equal(files[paths[0]].kind, 'json');
  assert.equal(files[paths[0]].label, '保存点');

  const tree = fileTree(files);
  const folder = tree.find((n) => n.path === 'versions');
  assert.ok(folder && folder.folder && folder.children.length === 1);

  const back = sessionFromFiles(files);
  assert.equal(back.versions.length, 1);
  assert.equal(back.versions[0].pages.length, 2);
});

check('版本保留 blocks 几何', () => {
  const s = deck();
  applyOp(s, { type: 'set_blocks', pageIndex: 0, blocks: [{ id: 'b1', kind: 'text', role: 'title', x: 2, y: 1, w: 6, h: 1, sizePt: 30 }] });
  const v = saveVersion(s, '带布局');
  applyOp(s, { type: 'set_blocks', pageIndex: 0, blocks: null });
  restoreVersion(s, v.id);
  assert.equal(snapshot(s).pages[0].blocks[0].x, 2);
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
