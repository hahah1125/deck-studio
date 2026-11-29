// 持久化：索引 + 每份文档分键。走平台适配层，Anna 里就是 anna.storage。
// 一份稿 = 一个工程目录：文件树存在 ds.project.<id>.v1。
import { getPlatform } from './platform.js';
import { filesFromSession, sessionFromFiles } from '../core/project.js';

const LIB_KEY = 'ds.library.v1';
const projectKey = (id) => `ds.project.${id}.v1`;
const legacyDeckKey = (id) => `ds.deck.${id}.v1`;

/** 序列化：只存事实（不含撤销栈），history 截断到 80 条 */
export function serialize(session) {
  const { undoStack, redoStack, ...rest } = session;
  return { ...rest, history: (rest.history || []).slice(-80) };
}

export async function loadLibrary() {
  const p = getPlatform();
  try {
    const arr = await p.storage.get(LIB_KEY);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export async function loadDeck(id) {
  const p = getPlatform();
  try {
    const project = await p.storage.get(projectKey(id));
    if (project && project.files) return sessionFromFiles(project.files, { id });
  } catch {
    /* 落到旧格式 */
  }
  // 兼容旧版整块 JSON
  try {
    const data = await p.storage.get(legacyDeckKey(id));
    if (!data || !data.pages) return null;
    return { ...data, undoStack: [], redoStack: [], history: data.history || [] };
  } catch {
    return null;
  }
}

export async function saveDeck(session, { exports = [] } = {}) {
  const p = getPlatform();
  const files = filesFromSession(session, { exports });
  try {
    await p.storage.set(projectKey(session.id), { id: session.id, files, updatedAt: Date.now() });
  } catch {
    return;
  }
  const lib = await loadLibrary();
  const entry = {
    id: session.id,
    title: session.title,
    theme: session.theme,
    pages: session.pages.length,
    updatedAt: session.updatedAt || Date.now(),
  };
  const idx = lib.findIndex((d) => d.id === session.id);
  if (idx >= 0) lib[idx] = entry;
  else lib.unshift(entry);
  try {
    await p.storage.set(LIB_KEY, lib);
  } catch {
    /* 忽略 */
  }
}

export async function removeDeck(id) {
  const p = getPlatform();
  for (const key of [projectKey(id), legacyDeckKey(id)]) {
    try {
      await p.storage.remove(key);
    } catch {
      /* 忽略 */
    }
  }
  const lib = (await loadLibrary()).filter((d) => d.id !== id);
  try {
    await p.storage.set(LIB_KEY, lib);
  } catch {
    /* 忽略 */
  }
}

/* ---------- 工作区（仿 DSH：工作区 → 项目） ---------- */
const WS_KEY = 'ds.workspaces.v1';
export const DEFAULT_WS = { id: 'ws_default', name: '我的项目' };

export async function loadWorkspaces() {
  const p = getPlatform();
  try {
    const list = await p.storage.get(WS_KEY);
    return Array.isArray(list) && list.length ? list : [{ ...DEFAULT_WS }];
  } catch {
    return [{ ...DEFAULT_WS }];
  }
}

export async function saveWorkspaces(list) {
  const p = getPlatform();
  try {
    await p.storage.set(WS_KEY, list);
  } catch {
    /* 忽略 */
  }
}

/* ---------- 导出记录（左栏文件树里可见） ---------- */
const EXPORTS_KEY = 'ds.exports.v1';

export async function loadExports() {
  const p = getPlatform();
  try {
    const list = await p.storage.get(EXPORTS_KEY);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export async function addExport(name) {
  const p = getPlatform();
  const list = (await loadExports()).filter((e) => e.name !== name);
  list.unshift({ name, at: Date.now() });
  try {
    await p.storage.set(EXPORTS_KEY, list.slice(0, 20));
  } catch {
    /* 忽略 */
  }
  return list.slice(0, 20);
}

/* ---------- 对话记录（每份稿子一份） ---------- */
const chatKey = (id) => `ds.chat.${id}.v1`;

export async function loadChat(deckId) {
  const p = getPlatform();
  try {
    const msgs = await p.storage.get(chatKey(deckId));
    return Array.isArray(msgs) ? msgs : [];
  } catch {
    return [];
  }
}

export async function saveChat(deckId, messages) {
  const p = getPlatform();
  try {
    await p.storage.set(chatKey(deckId), messages.slice(-200));
  } catch {
    /* 忽略 */
  }
}
