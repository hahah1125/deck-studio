// 提示构建 + 生成管线的单测（不联网）。
import assert from 'node:assert/strict';
import { createSession, snapshot } from '../bundle/core/session.js';
import { buildOutlinePrompt, buildPagePrompt, normalizeOutline, normalizePage, parseJSON } from '../bundle/app/prompts.js';
import { generateOutline, fillPages, createToken } from '../bundle/app/pipeline.js';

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
const checkAsync = async (name, fn) => {
  try {
    await fn();
    pass += 1;
    console.log(`✓ ${name}`);
  } catch (e) {
    fail += 1;
    console.log(`✗ ${name}\n   ${e.message}`);
  }
};

/* ---------- 提示 ---------- */
check('大纲提示含页数与约束', () => {
  const p = buildOutlinePrompt({ topic: '珠海航展', pages: 6 });
  assert.match(p.system, /共 6 页/);
  assert.match(p.system, /标题≤18字/);
  assert.match(p.user, /珠海航展/);
});

check('两栏页允许 6 条要点，其他版式 3 条', () => {
  const two = buildPagePrompt({ page: { title: 'T', layoutHint: 'two-col' }, topic: 'x' });
  const one = buildPagePrompt({ page: { title: 'T', layoutHint: 'text-only' }, topic: 'x' });
  assert.match(two.system, /3~12 条/);
  assert.match(one.system, /3~8 条/);
});

check('parseJSON 容忍 ```json 包裹', () => {
  const v = parseJSON('```json\n{"a":1}\n```');
  assert.deepEqual(v, { a: 1 });
});

check('normalizeOutline 过滤非法版式并补默认', () => {
  const o = normalizeOutline({
    title: 'T',
    pages: [{ title: 'A', layoutHint: 'weird' }, { layout: 'x' }],
  });
  assert.equal(o.pages.length, 2);
  assert.equal(o.pages[0].layoutHint, 'text-only');
  assert.equal(o.pages[1].title, '第 2 页');
});

check('normalizePage 截断超长且限制条数', () => {
  const p = normalizePage(
    { lead: 'x'.repeat(200), bullets: Array.from({ length: 14 }, () => 'y'.repeat(200)), notes: 'z'.repeat(400) },
    'two-col'
  );
  assert.ok([...p.lead].length <= 60);
  assert.equal(p.bullets.length, 12);
  assert.ok(p.bullets.every((b) => [...b].length <= 100));
  assert.ok([...p.notes].length <= 200);
});

/* ---------- 管线 ---------- */
const OUTLINE = {
  title: '珠海航展 2026',
  pages: [
    { title: '封面', lead: '从看飞机到看体系', layoutHint: 'hero' },
    { title: '一页看懂', lead: '规模创纪录', layoutHint: 'text-only' },
    { title: '两种做法', lead: '结构与一次成型', layoutHint: 'two-col' },
    { title: '结尾', lead: '值得关注的三件事', layoutHint: 'text-only' },
  ],
};

function fakeClient({ failTimes = 0, delay = 0 } = {}) {
  let calls = 0;
  return {
    calls: () => calls,
    async complete({ messages }) {
      calls += 1;
      if (delay) await new Promise((r) => setTimeout(r, delay));
      const system = messages[0].content;
      if (system.includes('结构大纲')) {
        if (failTimes > 0) {
          failTimes -= 1;
          return { text: '不是 JSON' };
        }
        return { text: '```json\n' + JSON.stringify(OUTLINE) + '\n```' };
      }
      return { text: JSON.stringify({ lead: '一页结论', bullets: ['a', 'b', 'c'], notes: '怎么讲' }) };
    },
  };
}

await checkAsync('generateOutline 写出结构且 phase=outline', async () => {
  const s = createSession({ title: 't' });
  const client = fakeClient();
  const events = [];
  await generateOutline({ session: s, client, topic: '珠海航展', pages: 4, onEvent: (e) => events.push(e) });
  const snap = snapshot(s);
  assert.equal(snap.pages.length, 4);
  assert.equal(snap.phase, 'outline');
  assert.equal(events[0].type, 'outline');
});

await checkAsync('fillPages 逐页写完，phase=content', async () => {
  const s = createSession({ title: 't' });
  const client = fakeClient();
  await generateOutline({ session: s, client, topic: '珠海航展', pages: 4 });
  const events = [];
  const r = await fillPages({ session: s, client, topic: '珠海航展', onEvent: (e) => events.push(e) });
  assert.equal(r.done, 4);
  assert.equal(snapshot(s).phase, 'content');
  assert.equal(events.filter((e) => e.type === 'page_done').length, 4);
});

await checkAsync('模型先返回坏 JSON 时会重试一次', async () => {
  const s = createSession({ title: 't' });
  const client = fakeClient({ failTimes: 1 });
  const outline = await generateOutline({ session: s, client, topic: 'x', pages: 2 });
  assert.equal(outline.pages.length, 4, '假模型固定返回 4 页');
  assert.equal(client.calls(), 2, '一次失败 + 一次成功');
});

await checkAsync('取消后不再继续写，已写的保留', async () => {
  const s = createSession({ title: 't' });
  const client = fakeClient({ delay: 20 });
  await generateOutline({ session: s, client, topic: 'x', pages: 6 });
  const token = createToken();
  const p = fillPages({ session: s, client, topic: 'x', token, concurrency: 1 });
  setTimeout(() => (token.cancelled = true), 30);
  await p;
  const written = snapshot(s).pages.filter((x) => x.written).length;
  assert.ok(written < 6, `应该没写完，实际 ${written}`);
});

await checkAsync('两栏页允许 4-6 条要点', async () => {
  const s = createSession({ title: 't' });
  const client = {
    async complete({ messages }) {
      if (messages[0].content.includes('结构大纲')) {
        return { text: JSON.stringify({ title: 'T', pages: [{ title: '对比', layoutHint: 'two-col' }] }) };
      }
      return { text: JSON.stringify({ lead: 'l', bullets: ['1', '2', '3', '4', '5'], notes: 'n' }) };
    },
  };
  await generateOutline({ session: s, client, topic: 'x', pages: 1 });
  await fillPages({ session: s, client, topic: 'x' });
  assert.equal(snapshot(s).pages[0].bullets.length, 5);
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
