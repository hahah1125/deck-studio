// 持久化：索引 + 每份文档分键（模拟 Anna 的 storage 结构，单值不会膨胀）。
// 浏览器用 localStorage；Anna 侧换成 anna.storage 时改这一个文件即可。
const LIB_KEY = 'ds.library.v1';
const deckKey = (id) => `ds.deck.${id}.v1`;

const safe = (fn, fallback) => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

export function loadLibrary() {
  return safe(() => {
    const raw = localStorage.getItem(LIB_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  }, []);
}

export function saveLibrary(list) {
  safe(() => localStorage.setItem(LIB_KEY, JSON.stringify(list)));
}

/** 序列化：只存事实（不含撤销栈），history 截断到 80 条 */
export function serialize(session) {
  const { undoStack, redoStack, ...rest } = session;
  return {
    ...rest,
    history: (rest.history || []).slice(-80),
  };
}

export function saveDeck(session) {
  safe(() => localStorage.setItem(deckKey(session.id), JSON.stringify(serialize(session))));
  const lib = loadLibrary();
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
  saveLibrary(lib);
}

export function loadDeck(id) {
  return safe(() => {
    const raw = localStorage.getItem(deckKey(id));
    if (!raw) return null;
    const data = JSON.parse(raw);
    return { ...data, undoStack: [], redoStack: [], history: data.history || [] };
  }, null);
}

export function removeDeck(id) {
  safe(() => localStorage.removeItem(deckKey(id)));
  saveLibrary(loadLibrary().filter((d) => d.id !== id));
}
