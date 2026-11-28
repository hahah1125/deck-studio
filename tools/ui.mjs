#!/usr/bin/env node
// 看界面的工具：连上已经开着的 Edge（remote debugging），做这些事——
//   shot  <url> <out.png> [w] [h] [--wait=ms] [--js="..."] [--after=ms] [--clip=x,y,w,h] [--scale=n]
//   eval  <url> "<expr>"
//   dom   <url>
//   logs  <url>            捕获页面异常 / console（白屏排查用）
// 不做浏览器启动（启动需要更高权限），启动命令见 tools/browser.ps1。
const CDP_HTTP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
import fs from 'node:fs';

async function wsUrl() {
  const r = await fetch(`${CDP_HTTP}/json/version`);
  if (!r.ok) throw new Error(`连不上 ${CDP_HTTP}，先启动浏览器：tools/browser.ps1`);
  const j = await r.json();
  return j.webSocketDebuggerUrl;
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = [];
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.method) {
        for (const fn of this.listeners) fn(msg);
        return;
      }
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
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width, height, deviceScaleFactor: 1, mobile: false },
      sessionId
    );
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
    if (!url || !out) throw new Error('用法: shot <url> <out.png> [w] [h] [--wait=ms] [--js=...]');
    const w = Number(positional[2] || 1600);
    const h = Number(positional[3] || 900);
    await withPage(
      async (cdp, sid) => {
        await navigate(cdp, sid, url, Number(flags.wait || 1500));
        if (flags.js) {
          const r = await cdp.send(
            'Runtime.evaluate',
            { expression: flags.js, awaitPromise: true, returnByValue: true },
            sid
          );
          if (r.exceptionDetails) console.error('JS 异常:', r.exceptionDetails.text, r.exceptionDetails.exception?.description);
          await new Promise((r2) => setTimeout(r2, Number(flags.after || 800)));
        }
        const params = { format: 'png' };
        if (flags.clip) {
          const [x, y, width, height] = flags.clip.split(',').map(Number);
          params.clip = { x, y, width, height, scale: Number(flags.scale || 2) };
        }
        const { data } = await cdp.send('Page.captureScreenshot', params, sid);
        fs.writeFileSync(out, Buffer.from(data, 'base64'));
        console.log(`saved ${out} (${w}x${h})`);
      },
      { width: w, height: h }
    );
    return;
  }

  if (cmd === 'eval') {
    const [url, expr] = positional;
    await withPage(async (cdp, sid) => {
      await navigate(cdp, sid, url);
      const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sid);
      if (r.exceptionDetails) {
        console.log('EXCEPTION:', r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return;
      }
      console.log(JSON.stringify(r.result?.value ?? r, null, 2));
    });
    return;
  }

  if (cmd === 'logs') {
    const [url] = positional;
    await withPage(async (cdp, sid) => {
      const lines = [];
      await cdp.send('Runtime.enable', {}, sid);
      await cdp.send('Log.enable', {}, sid);
      cdp.listeners.push((m) => {
        if (m.method === 'Runtime.exceptionThrown') {
          const d = m.params.exceptionDetails;
          lines.push('EXCEPTION: ' + (d.exception?.description || d.text));
        } else if (m.method === 'Log.entryAdded') {
          lines.push(m.params.entry.level.toUpperCase() + ': ' + m.params.entry.text);
        } else if (m.method === 'Runtime.consoleAPICalled') {
          lines.push('CONSOLE: ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
        }
      });
      await navigate(cdp, sid, url, 2000);
      await new Promise((r) => setTimeout(r, 800));
      console.log(lines.length ? lines.join('\n') : '(no console output)');
    });
    return;
  }

  if (cmd === 'dom') {
    const [url] = positional;
    await withPage(async (cdp, sid) => {
      await navigate(cdp, sid, url);
      const r = await cdp.send('Runtime.evaluate', { expression: 'document.body.innerText', returnByValue: true }, sid);
      console.log(r.result.value);
    });
    return;
  }

  console.log(`用法:
  node tools/ui.mjs shot <url> <out.png> [w] [h] [--wait=ms] [--js="..."] [--after=ms] [--clip=x,y,w,h] [--scale=n]
  node tools/ui.mjs eval <url> "<expr>"
  node tools/ui.mjs logs <url>
  node tools/ui.mjs dom  <url>`);
}

main().catch((e) => {
  console.error('UI-TOOL ERROR:', e.message);
  process.exit(1);
});
