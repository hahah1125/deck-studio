#!/usr/bin/env node
// 一个 stdio 服务，同时说两种协议：
//   MCP     — initialize / tools/list / tools/call（给 Claude Code、DSH 等 agent 用）
//   Executa — initialize / describe / invoke（给 Anna 平台当 Executa 用）
// 两者共用同一套工具实现。工具可以是同步或异步（如解析 pptx），这里统一等结果。
import { SessionStore } from '../bundle/core/store.js';
import { callTool, toolManifest } from './tools.js';
import { DeckError } from '../bundle/core/schema.js';

const NAME = 'deck-studio';
const VERSION = '0.0.7';
const PROTOCOL_VERSION = '2024-11-05';

export function createServer({ dir = null } = {}) {
  const store = new SessionStore({ dir });

  function fail(id, code, message, data) {
    return { jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } };
  }

  function toError(id, e) {
    if (e instanceof DeckError) return fail(id, -32000, e.message, { code: e.code, ...(e.details || {}) });
    return fail(id, -32603, String(e.message || e), { code: 'internal' });
  }

  function wrap(id, promiseOrValue, shape) {
    if (promiseOrValue && typeof promiseOrValue.then === 'function') {
      return promiseOrValue.then(
        (r) => ({ jsonrpc: '2.0', id, result: shape(r) }),
        (e) => toError(id, e)
      );
    }
    return { jsonrpc: '2.0', id, result: shape(promiseOrValue) };
  }

  function handle(msg) {
    const { id, method, params } = msg || {};
    const isNotification = id === undefined || id === null;
    const ok = (result) => ({ jsonrpc: '2.0', id, result });

    try {
      switch (method) {
        case 'initialize':
          return ok({
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: { name: NAME, version: VERSION },
            instructions:
              '这是一份 PPT 的本体。先 deck_create → deck_set_outline（只写标题和一句话）→ 逐页 deck_fill_page → deck_validate。改动用 deck_update_block，可 deck_undo；动工前先 deck_diff 看用户改过什么。',
          });

        case 'notifications/initialized':
          return null;

        case 'ping':
          return ok({});

        case 'tools/list':
          return ok({ tools: toolManifest() });

        case 'tools/call': {
          const name = params?.name;
          const args = params?.arguments || {};
          return wrap(id, callTool(store, name, args), (r) => ({
            content: [{ type: 'text', text: JSON.stringify(r) }],
          }));
        }

        // ---- Executa 协议 ----
        case 'describe':
          return ok({
            name: NAME,
            version: VERSION,
            description: 'Deck Studio：PPT 文档本体。所有写操作都走工具，状态可撤销。',
            tools: toolManifest().map((t) => ({
              name: t.name,
              description: t.description,
              parameters: t.inputSchema,
            })),
          });

        case 'invoke':
          return wrap(id, callTool(store, params?.tool, params?.arguments || {}), (r) => ({ result: r }));

        case 'health':
          return ok({ status: 'ready', message: '', details: { sessions: store.list().length } });

        default:
          if (isNotification) return null;
          return fail(id, -32601, `Method not found: ${method}`);
      }
    } catch (e) {
      return toError(id, e);
    }
  }

  return { handle, store };
}

// 直接运行时进入 stdio 循环（按行分隔的 JSON-RPC 2.0）
if (process.argv[1]?.endsWith('server.js')) {
  const { handle } = createServer({ dir: process.env.DECKSTORE_DIR || null });
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n');
        continue;
      }
      Promise.resolve(handle(msg)).then((res) => {
        if (res) process.stdout.write(JSON.stringify(res) + '\n');
      });
    }
  });
  process.stdin.on('end', () => process.exit(0));
}
