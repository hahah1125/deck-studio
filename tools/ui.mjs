#!/usr/bin/env node
// 看界面的工具：连上已经开着的 Edge（remote debugging），做三件事——
//   shot  <url> <out.png> [w] [h] [--wait=ms] [--js="..."]   截图（可先执行一段 JS）
//   eval  <url> "<expr>"                                     在页面里求值，打印结果
//   dom   <url>                                               打印 body 的可读文本
// 不做浏览器启动（启动需要更高权限），启动命令见 tools/browser.ps1。
const CDP_HTTP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
import fs from 'node:fs';

async function wsUrl() {
  const r = await fetch(`${CDP_HTTP}/json/version`);
  if (!r.ok) throw new Error(`连不上 ${CDP_HTTP}，先启动浏览器：node tools/browser.mjs / 见 README`);
  const j = await r.json();
  return j.webSocketDebuggerUrl;
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.rej(new Error(`${msg.error.message} (${msg.error.code})`));
      else p.res(msg.result);
    };
    ws.onclose = () => {
      for (const p of this.pending.values()) p.rej(new Error('CDP 连接断开'));
      this.pending.clear();
    };
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
}

async function openPage() {
  const url = await wsUrl();
  const ws = new WebSocket(url);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error('CDP WebSocket 打不开'));
  });
  return new Cdp(ws);
}

async function withPage(fn, { width = 1600, height = 900 } = {}) {
  const cdp = await openPage();
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
    await cdp.send('Page.enable', {}, sessionId);
    return await fn(cdp, sessionId);
  } finally {
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
    cdp.ws.close();
  }
}

async function navigate(cdp, sessionId, url, waitMs = 1200) {
  const loaded = new Promise((res) => {
    const onMsg = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Page.loadEventFired') {
        cdp.ws.removeEventListener('message', onMsg);
        res();
      }
    };
    cdp.ws.addEventListener('message', onMsg);
  });
  await cdp.send('Page.navigate', { url }, sessionId);
  await Promise.race([loaded, new Promise((r) => setTimeout(r, waitMs))]);
  await new Promise((r) => setTimeout(r, 250));
}

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (const a of argv) {
    const m = /^--([\w-]+)=(.*)$/.exec(a);
    if (m) flags[m[1]] = m[2];
    else positional.push(a);
  }
  return { positional, flags };
}

async function main() {
  const [, , cmd, ...rest] = process.argv;
  const { positional, flags } = parseArgs(rest);

  if (cmd === 'shot') {
    const [url, out] = positional;
    if (!url || !out) throw new Error('用法: shot <url> <out.png> [w] [h] [--wait=ms] [--js="..."]');
    const w = Number(positional[2] || 1600);
    const h = Number(positional[3] || 900);
    const waitMs = Number(flags.wait || 1500);
    await withPage(async (cdp, sid) => {
      await navigate(cdp, sid, url, waitMs);
      if (flags.js) {
        await cdp.send('Runtime.evaluate', { expression: flags.js, awaitPromise: true, returnByValue: true }, sid);
        await new Promise((r) => setTimeout(r, Number(flags.after || 800)));
      }
      const shotParams = { format: 'png' };
      if (flags.clip) {
        const [x, y, width, height] = flags.clip.split(',').map(Number);
        shotParams.clip = { x, y, width, height, scale: Number(flags.scale || 2) };
      }
      const { data } = await cdp.send('Page.captureScreenshot', shotParams, sid);
      fs.writeFileSync(out, Buffer.from(data, 'base64'));
      console.log(`saved ${out} (${w}x${h})`);
    }, { width: w, height: h });
    return;
  }

  if (cmd === 'eval') {
    const [url, expr] = positional;
    await withPage(async (cdp, sid) => {
      await navigate(cdp, sid, url);
      const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sid);
      console.log(JSON.stringify(r.result?.value ?? r, null, 2));
    });
    return;
  }

  if (cmd === 'dom') {
    const [url] = positional;
    await withPage(async (cdp, sid) => {
      await navigate(cdp, sid, url);
      const r = await cdp.send(
        'Runtime.evaluate',
        { expression: 'document.body.innerText', returnByValue: true },
        sid
      );
      console.log(r.result.value);
    });
    return;
  }

  console.log(`用法:
  node tools/ui.mjs shot <url> <out.png> [w] [h] [--wait=ms] [--js="..."] [--after=ms]
  node tools/ui.mjs eval <url> "<expr>"
  node tools/ui.mjs dom  <url>`);
}

main().catch((e) => {
  console.error('UI-TOOL ERROR:', e.message);
  process.exit(1);
});
