// 端到端验证"真模型"分支：需要先起 mock 上游 + 带 key 的原型服务器。
//   1) node test/mock-upstream.js
//   2) LLM_API_KEY=dummy LLM_BASE_URL=http://127.0.0.1:9999/v1 PORT=8788 node server.js
//   3) node test/llm-e2e.test.js
const path = require('path');
const fs = require('fs');
const { JSDOM } = require('jsdom');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8788';
const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  check('代理读到了 key', health.llm === true, JSON.stringify(health));

  const direct = await fetch(`${BASE}/api/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
  }).then((r) => r.json());
  check('上游返回被解析成 text', /MOCK/.test(direct.text || ''), `model=${direct.model}`);

  const dom = new JSDOM(html, { url: `${BASE}/`, runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  window.ResizeObserver = class { observe() {} disconnect() {} };
  window.fetch = (input, init) => fetch(new URL(input, BASE), init);
  window.localStorage.clear();
  window.eval(appJs);
  window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
  await sleep(150);

  const chip = window.document.querySelector('#modeChip').textContent;
  check('界面切到真模型模式', /真模型/.test(chip), chip);

  window.document.querySelectorAll('#stage .example')[0].click();
  await sleep(1800);

  const text = window.document.querySelector('#stage').textContent || '';
  const thumbs = window.document.querySelectorAll('.thumb').length;
  check('画布显示模型返回的封面', /MOCK 封面标题/.test(text), text.slice(0, 40));
  check('页数来自模型（5 页）', thumbs === 5, `实际 ${thumbs}`);
  check('模型返回的要点进入页面', /MOCK-BULLET-A/.test(window.document.body.textContent));

  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  dom.window.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('TEST ERROR', e);
  process.exit(2);
});
