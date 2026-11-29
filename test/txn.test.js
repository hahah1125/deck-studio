// 事务：多步操作合成一次撤销（验收 F-70）。
import assert from 'node:assert/strict';
import {
  createSession,
  applyOp,
  undo,
  redo,
  snapshot,
  beginTransaction,
  commitTransaction,
  rollbackTransaction,
} from '../bundle/core/session.js';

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

const deckOf = (n = 3) => {
  const s = createSession({ title: 't' });
  applyOp(s, {
    type: 'set_outline',
    pages: Array.from({ length: n }, (_, i) => ({ title: `第${i + 1}页`, lead: '', layoutHint: 'text-only' })),
  });
  return s;
};

check('事务：3 步操作只占 1 条撤销，撤销一次全退', () => {
  const s = deckOf(3);
  const before = JSON.stringify(snapshot(s).pages);
  const undoBefore = s.undoStack.length;

  beginTransaction(s, '统一版式');
  applyOp(s, { type: 'update_block', pageIndex: 0, block: 'title', value: 'A' });
  applyOp(s, { type: 'update_block', pageIndex: 1, block: 'title', value: 'B' });
  applyOp(s, { type: 'update_block', pageIndex: 2, block: 'title', value: 'C' });
  commitTransaction(s);

  assert.equal(s.undoStack.length, undoBefore + 1, '只应多一条撤销记录');
  assert.notEqual(JSON.stringify(snapshot(s).pages), before);

  undo(s);
  assert.equal(JSON.stringify(snapshot(s).pages), before, '一次撤销应全退');

  redo(s);
  const titles = snapshot(s).pages.map((p) => p.title);
  assert.deepEqual(titles, ['A', 'B', 'C'], '一次重做应全上');
});

check('事务：只有一步时退回普通单条撤销', () => {
  const s = deckOf(2);
  const undoBefore = s.undoStack.length;
  beginTransaction(s);
  applyOp(s, { type: 'update_block', pageIndex: 0, block: 'title', value: 'X' });
  commitTransaction(s);
  assert.equal(s.undoStack.length, undoBefore + 1);
  assert.notEqual(s.undoStack[s.undoStack.length - 1].type, '_txn');
});

check('事务：空事务不产生撤销记录', () => {
  const s = deckOf(2);
  const undoBefore = s.undoStack.length;
  beginTransaction(s);
  commitTransaction(s);
  assert.equal(s.undoStack.length, undoBefore);
});

check('回滚事务：状态还原且不影响撤销栈', () => {
  const s = deckOf(3);
  const before = JSON.stringify(snapshot(s).pages);
  const undoBefore = s.undoStack.length;

  beginTransaction(s, '试做');
  applyOp(s, { type: 'update_block', pageIndex: 0, block: 'title', value: '临时' });
  applyOp(s, { type: 'delete_page', pageIndex: 2 });
  rollbackTransaction(s);

  assert.equal(JSON.stringify(snapshot(s).pages), before, '回滚后应完全还原');
  assert.equal(s.undoStack.length, undoBefore, '回滚不应污染撤销栈');
});

check('事务中混入失败操作：已成功的部分仍可整体回滚', () => {
  const s = deckOf(2);
  const before = JSON.stringify(snapshot(s).pages);
  beginTransaction(s);
  applyOp(s, { type: 'update_block', pageIndex: 0, block: 'title', value: '成功了' });
  assert.throws(() => applyOp(s, { type: 'update_block', pageIndex: 9, block: 'title', value: 'x' }));
  rollbackTransaction(s);
  assert.equal(JSON.stringify(snapshot(s).pages), before);
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
