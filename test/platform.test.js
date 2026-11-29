// 适配层单测：用假 Anna 对象验证调用的是宿主 API（而不是本地实现）。
import assert from 'node:assert/strict';
import { createAnnaAdapter } from '../bundle/app/platform.js';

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

function fakeAnna() {
  const log = [];
  return {
    log,
    llm: {
      async complete(req) {
        log.push(['llm.complete', req.maxTokens]);
        return { content: { text: '{"ok":true}' }, usage: { totalTokens: 12 }, model: 'mock-anna' };
      },
    },
    storage: {
      async get({ key }) {
        log.push(['storage.get', key]);
        return { value: key === 'k' ? { a: 1 } : null };
      },
      async set({ key, value }) {
        log.push(['storage.set', key, JSON.stringify(value)]);
      },
      async delete({ key }) {
        log.push(['storage.delete', key]);
      },
    },
    files: {
      async upload_init({ path, size }) {
        log.push(['files.upload_init', path, size > 0]);
        return { put_url: 'https://r2.example/put', headers: { 'Content-Type': 'x' } };
      },
      async upload_finalize({ path }) {
        log.push(['files.upload_finalize', path]);
      },
      async download({ path, filename }) {
        log.push(['files.download', path, filename]);
      },
    },
    window: {
      async set_title({ title }) {
        log.push(['window.set_title', title]);
      },
    },
  };
}

const anna = fakeAnna();
const p = createAnnaAdapter(anna);

check('kind 标记为 anna', () => assert.equal(p.kind, 'anna'));

await checkAsync('llm.complete 走宿主并把 content.text 摊平', async () => {
  const r = await p.llm.complete({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 256 });
  assert.equal(r.text, '{"ok":true}');
  assert.equal(r.model, 'mock-anna');
  assert.deepEqual(anna.log.at(-1), ['llm.complete', 256]);
});

await checkAsync('平台模型下架时给出可读错误（APP_PROVIDER_ERROR）', async () => {
  const bad = createAnnaAdapter({
    viewMeta: {},
    llm: {
      async complete() {
        throw new Error('HTTP 500: {"detail":{"errorCode":"APP_PROVIDER_ERROR","message":"upstream LLM call failed: OpenAIModelNotFoundError: 404 - xiaomi/mimo-v2.5 is no longer available on OpenRouter"}}');
      },
    },
    storage: { async get() {}, async set() {}, async delete() {} },
    files: {},
    window: {},
    on() {
      return () => {};
    },
  });
  await assert.rejects(
    () => bad.llm.complete({ messages: [{ role: 'user', content: 'x' }] }),
    /平台模型不可用/
  );
});

await checkAsync('storage 读写删映射到宿主 key/value', async () => {
  const v = await p.storage.get('k');
  assert.deepEqual(v, { a: 1 });
  await p.storage.set('k2', { b: 2 });
  assert.deepEqual(anna.log.at(-1), ['storage.set', 'k2', '{"b":2}']);
  await p.storage.remove('k3');
  assert.deepEqual(anna.log.at(-1), ['storage.delete', 'k3']);
});

await checkAsync('文件导出走 两段上传 + 宿主下载', async () => {
  const origFetch = globalThis.fetch;
  let putCalled = null;
  globalThis.fetch = async (url, init) => {
    putCalled = { url, method: init?.method };
    return { ok: true, status: 200 };
  };
  try {
    const blob = new Blob(['x'.repeat(100)], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
    const out = await p.files.save(blob, '我的稿.pptx');
    const names = anna.log.map((l) => l[0]);
    assert.ok(names.includes('files.upload_init'));
    assert.ok(names.includes('files.upload_finalize'));
    assert.ok(names.includes('files.download'));
    assert.equal(putCalled.method, 'PUT');
    assert.equal(out.filename, '我的稿.pptx');
    assert.equal(out.mode, 'host-download');
  } finally {
    globalThis.fetch = origFetch;
  }
});

await checkAsync('window.set_title 同步标题', async () => {
  await p.window.setTitle('新标题');
  assert.deepEqual(anna.log.at(-1), ['window.set_title', '新标题']);
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
