// 真模型端到端：需要一个已经配置好 key 的原型服务器（默认 8789）。
//   BASE_URL=http://127.0.0.1:8789 node test/llm-live.test.js
const path = require('path');
const fs = require('fs');
const { JSDOM } = require('jsdom');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8789';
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
  check('服务器已配置模型', health.llm === true, JSON.stringify(health));

  const dom = new JSDOM(html, { url: `${BASE}/`, runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  window.ResizeObserver = class { observe() {} disconnect() {} };
  window.fetch = (input, init) => fetch(new URL(input, BASE), init);
  window.localStorage.clear();
  window.eval(appJs);
  window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
  await sleep(200);

  check('界面切到真模型', /真模型/.test(window.document.querySelector('#modeChip').textContent));

  const started = Date.now();
  window.document.querySelectorAll('#stage .example')[0].click();

  let thumbs = 0;
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    thumbs = window.document.querySelectorAll('.thumb').length;
    if (thumbs >= 4) break;
  }
  const secs = ((Date.now() - started) / 1000).toFixed(1);

  const text = window.document.querySelector('#stage').textContent || '';
  const body = window.document.body.textContent || '';
  check('模型生成了多页', thumbs >= 4, `${thumbs} 页 / ${secs}s`);
  check('页数在合理区间', thumbs >= 4 && thumbs <= 10, `${thumbs}`);
  check('内容来自模型而非本地模板', !/三个关键判断/.test(body));
  check('封面标题与主题相关', /增长|Q4|策略/.test(text), text.slice(0, 30));
  check('对话里有生成进度', /已生成|完成，共/.test(body));

  const deckTitle = window.document.querySelector('#deckTitle').value;
  check('演示稿标题已生成', deckTitle.length > 2, deckTitle);

  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  dom.window.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('TEST ERROR', e);
  process.exit(2);
});
