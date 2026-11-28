// 模拟一个 agent 只用工具把一份 deck 做出来——证明"模型只能按规矩写"。
// 用法：node scripts/agent-demo.js
import { createServer } from '../mcp/server.js';

const { handle } = createServer();
let id = 0;
const rpc = (method, params) => handle({ jsonrpc: '2.0', id: ++id, method, params });
const tool = (name, args) => {
  const res = rpc('tools/call', { name, arguments: args });
  if (res.error) throw new Error(`${name} 失败: ${res.error.message} (${res.error.data?.code})`);
  return JSON.parse(res.result.content[0].text);
};

console.log('— agent 开始工作 —\n');

const { sessionId } = tool('deck_create', {
  title: '珠海航展 2026：从"看飞机"到"看体系"',
  brief: { scene: 'report', audience: '通用职场', pages: 6, tone: '克制、具体' },
});
console.log('① create      →', sessionId);

const outline = tool('deck_set_outline', {
  sessionId,
  pages: [
    { title: '珠海航展 2026', lead: '从"看飞机"到"看体系"', layoutHint: 'hero' },
    { title: '一页看懂', lead: '规模创纪录，变化在体系' },
    { title: '亮点装备', lead: '重点不是新机型，是有人/无人协同', layoutHint: 'left-image' },
    { title: '飞行表演', lead: '三个动作值得看' },
    { title: '产业信号', lead: '从装备展示到体系化出口', layoutHint: 'two-col' },
    { title: '结尾', lead: '值得关注的三件事' },
  ],
});
console.log('② set_outline →', `${outline.stats.pages} 页，phase=${outline.phase}`);

const fills = [
  { pageIndex: 0, lead: '从"看飞机"到"看体系"', notes: '开场 20 秒，先给结论' },
  {
    pageIndex: 1,
    lead: '规模创纪录，但真正的变化在"体系"',
    bullets: ['参展企业 1200+ 家，境外展商占 35%', '静态展示 12 万㎡，每天 3 场飞行', '首设"无人系统"独立展区'],
    notes: '数字只讲三个，别念表',
  },
  {
    pageIndex: 2,
    lead: '这届的重点不是新机型，是有人/无人协同',
    bullets: ['歼-35A 首次公开静态展示', '攻击-11 与歼-20 编队飞行', '无人僚机概念实物首秀'],
    media: [{ caption: '歼-35A 静态展示 · 横版', ratio: '16:9' }],
    notes: '先讲协同，再讲机型',
  },
  {
    pageIndex: 3,
    lead: '三个动作决定这届表演的观感',
    bullets: ['歼-20 大迎角通场', '直-20 编队低空通场', '无人机编队灯光秀'],
    notes: '现场很吵，讲慢一点',
  },
  {
    pageIndex: 4,
    lead: '从卖装备转向卖体系',
    bullets: ['外贸订单从单品到整包', '无人机与反无人机成对出现', '配套训练与维护占比上升'],
    notes: '这页是给行业内的人看的',
  },
  { pageIndex: 5, lead: '值得关注的三件事', bullets: ['无人系统独立成馆', '体系化出口提速', '低空经济首次设专区'], notes: '收尾留 10 秒提问' },
];

fills.forEach((f) => {
  const r = tool('deck_fill_page', { sessionId, ...f });
  console.log(`③ fill_page ${f.pageIndex + 1} → phase=${r.phase} (${r.stats.filled}/${r.stats.pages})`);
});

// 故意越界一次，证明约束真的在拦
const bad = rpc('tools/call', {
  name: 'deck_update_block',
  arguments: { sessionId, pageIndex: 1, block: 'bullets', value: ['1', '2', '3', '4'] },
});
console.log('\n④ 故意塞 4 条要点 →', bad.error?.data?.code, '|', bad.error?.message);

const deck = tool('deck_get', { sessionId }).deck;
console.log(`\n— 结果：${deck.title} —`);
deck.pages.forEach((p, i) => {
  const mark = p.filled ? '●' : '○';
  console.log(`${mark} ${String(i + 1).padStart(2)} ${p.title}${p.lead ? '｜' + p.lead : ''}`);
  p.bullets.forEach((b) => console.log(`      · ${b}`));
  if (p.media.length) console.log(`      🖼 ${p.media[0].caption}`);
});

const issues = tool('deck_validate', { sessionId }).issues;
console.log(`\n自查：${issues.length} 条 issue（${issues.filter((i) => i.level === 'error').length} 个 error）`);
