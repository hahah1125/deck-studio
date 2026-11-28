// 会话存储：内存 + 可选落盘（.deckstore/<id>.json），便于本地用不同 agent 反复试。
import fs from 'node:fs';
import path from 'node:path';
import { createSession } from '../core/session.js';

export class SessionStore {
  constructor({ dir = null } = {}) {
    this.dir = dir;
    this.map = new Map();
    if (dir) fs.mkdirSync(dir, { recursive: true });
  }

  create(opts = {}) {
    const session = createSession(opts);
    this.map.set(session.id, session);
    this.persist(session);
    return session;
  }

  get(id) {
    const s = this.map.get(id);
    if (!s) throw Object.assign(new Error(`session 不存在: ${id}`), { code: 'not_found' });
    return s;
  }

  list() {
    return [...this.map.values()];
  }

  persist(session) {
    if (!this.dir) return;
    try {
      const { undoStack, redoStack, ...rest } = session;
      fs.writeFileSync(path.join(this.dir, `${session.id}.json`), JSON.stringify(rest, null, 2), 'utf8');
    } catch {
      /* 落盘失败不影响内存态 */
    }
  }
}
