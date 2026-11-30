// 本地指令路由单测：常见指令不该落到模型。
import assert from 'node:assert/strict';
import { localRoute } from '../bundle/app/router.js';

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

const r = (text, opts = {}) => localRoute(text, { pageCount: 6, activeIndex: 0, ...opts });

check('换主题', () => {
  const out = r('换成暖色主题');
  assert.deepEqual(out.actions, [{ type: 'set_theme', theme: 'warm' }]);
});

check('改第 N 页标题（带引号）', () => {
  const out = r('把第 3 页的标题改成「新标题」');
  assert.deepEqual(out.actions, [{ type: 'update_field', page: 3, field: 'title', value: '新标题' }]);
});

check('改当前页结论', () => {
  const out = r('这页的结论改成：一句话结论', { activeIndex: 2 });
  assert.deepEqual(out.actions, [{ type: 'update_field', page: 3, field: 'lead', value: '一句话结论' }]);
});

check('加页（指定页后）', () => {
  const out = r('在第 2 页后加一页');
  assert.equal(out.actions[0].type, 'add_page');
  assert.equal(out.actions[0].after, 2);
});

check('删页', () => {
  const out = r('删掉第 4 页');
  assert.deepEqual(out.actions, [{ type: 'delete_page', page: 4 }]);
});

check('重写成两栏', () => {
  const out = r('把第 5 页改成左右对比');
  assert.equal(out.actions[0].type, 'rewrite_page');
  assert.equal(out.actions[0].page, 5);
});

check('页号越界会被夹到有效范围', () => {
  const out = r('把第 99 页的标题改成「X」');
  assert.equal(out.actions[0].page, 6);
});

check('找图/搜图不接管，交给工具（search_images）', () => {
  assert.equal(r('找一张珠海航展的图插到第 1 页'), null);
  assert.equal(r('给第 2 页配一张图'), null);
});

check('只有明确"导入/上传"才打开本地选择器', () => {
  const out = r('从本地导入一张图片');
  assert.deepEqual(out.actions, [{ type: 'pick_image' }]);
});

check('输入主题直接建稿（不走模型）', () => {
  const out = r('中航工业旋转爆震发动机');
  assert.equal(out.actions[0].type, 'create_deck');
  assert.equal(out.actions[0].topic, '中航工业旋转爆震发动机');
  assert.equal(out.actions[0].pages, 8);
});

check('"做一份关于 AI 的 PPT"也能建稿', () => {
  const out = r('做一份关于 AI 营销的 PPT');
  assert.equal(out.actions[0].type, 'create_deck');
  assert.match(out.actions[0].topic, /AI/);
});

check('页数（12 页）会透传到建稿', () => {
  const out = r('涡轮火箭组合循环（TRCC）介绍，12页');
  assert.equal(out.actions[0].type, 'create_deck');
  assert.equal(out.actions[0].pages, 12);
  assert.match(out.actions[0].topic, /TRCC/);
});

check('页面/块操作不误判成新主题', () => {
  assert.equal(r('把第 3 页的要点块整体往下移 0.4 英寸'), null);
  assert.equal(r('第 3 页加个图表'), null);
  assert.equal(r('把第 1 页标题颜色改成红色'), null);
});

check('闲聊 / 提问不接管', () => {
  assert.equal(r('这页讲什么'), null);
  assert.equal(r('帮我想想整体结构'), null);
  assert.equal(r(''), null);
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
