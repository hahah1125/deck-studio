// 对话层单测：提示结构、JSON 解析、动作白名单。
import assert from 'node:assert/strict';
import { buildChatPrompt, normalizeChatReply } from '../bundle/app/chat.js';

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

const deck = {
  title: '珠海航展 2026',
  pages: [
    { id: 'p1', title: '封面', lead: '', bullets: [], notes: '', layoutHint: 'hero' },
    { id: 'p2', title: '一页看懂', lead: '规模创纪录', bullets: ['1200+ 家'], notes: '', layoutHint: 'text-only' },
    { id: 'p3', title: '亮点', lead: '', bullets: [], notes: '', layoutHint: 'left-image' },
  ],
};

check('提示里带大纲、当前页与动作协议', () => {
  const p = buildChatPrompt({ deck, activeIndex: 1, history: [], userText: '把第 2 页改成对比' });
  const sys = p.messages[0].content;
  assert.match(sys, /对话层/);
  assert.match(sys, /1\. 封面/);
  assert.match(sys, /2\. 一页看懂（当前页）/);
  assert.match(sys, /当前在第 2 页/);
  assert.match(sys, /rewrite_page/);
  assert.match(sys, /create_deck/);
  assert.equal(p.messages.at(-1).content, '把第 2 页改成对比');
});

check('历史只带最近 10 条，且不含 note', () => {
  const history = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `m${i}` }));
  const p = buildChatPrompt({ deck, activeIndex: 0, history, userText: 'hi' });
  assert.equal(p.messages.length, 1 + 10 + 1);
});

check('normalize：合法动作保留', () => {
  const r = normalizeChatReply({
    reply: '好',
    actions: [
      { type: 'rewrite_page', page: 2, instruction: '更短' },
      { type: 'set_theme', theme: 'warm' },
      { type: 'add_page', after: 1, title: '新增', layoutHint: 'two-col' },
    ],
  });
  assert.equal(r.reply, '好');
  assert.equal(r.actions.length, 3);
});

check('normalize：非法动作被丢弃', () => {
  const r = normalizeChatReply({
    reply: '',
    actions: [
      { type: 'rewrite_page', page: 0 },
      { type: 'rewrite_page' },
      { type: 'update_field', page: 1, field: 'bullets', value: ['x'] },
      { type: 'set_theme', theme: 'neon' },
      { type: 'delete_page', page: '2' },
      { type: 'nope' },
      null,
    ],
  });
  assert.deepEqual(r.actions, []);
});

check('normalize：缺 reply 时为空串，不抛错', () => {
  assert.deepEqual(normalizeChatReply(null), { reply: '', actions: [] });
  assert.deepEqual(normalizeChatReply({}), { reply: '', actions: [] });
});

check('create_deck 默认 8 页', () => {
  const r = normalizeChatReply({ reply: '好', actions: [{ type: 'create_deck', topic: '新主题' }] });
  assert.equal(r.actions[0].pages, 8);
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
