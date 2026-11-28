// 模型客户端：统一走平台适配层（Anna 用宿主 llm，本地用 /api/complete）。
import { getPlatform } from './platform.js';

export function createClient(platform = getPlatform()) {
  return {
    async complete(req) {
      return platform.llm.complete(req);
    },
    async health() {
      return platform.health();
    },
  };
}
