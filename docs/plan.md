# Deck Studio 完整实施计划

> 状态：v1 计划稿（2026-11-29）
> 本文是唯一事实来源：定位、交互、架构、数据、里程碑、验收标准都在这里。
> 代码现状见文末「现状快照」，差异会随迭代更新。

---

## 1. 定位

**给明天要交稿的人：把一句话变成一份结构说得通、单页可改、导出即用的 PPT。**

- 用户：C 端，职场新人 / 中小团队 / 学生 / 教师（不按行业切，按"明天要交"这个时刻切）。
- 竞品做法是"输入主题 → 生成 → 下载"，生成正在商品化。
- 我们的空位：**从初稿到定稿的那 80% 时间**——改结构、改单页、保风格、导出还能改。
- 与 WPS 的关系：不替代，做它的上游（产出真 `.pptx`，用户在 WPS 里继续改）。

## 2. 核心判断（不可动摇的四条）

1. **先有稿，再有页**：幻灯片是内容的渲染结果，不是编辑对象。
2. **看板是唯一事实来源**：所有页平铺可见，一眼看完，不靠翻页。
3. **本体化**：确定性逻辑（结构、约束、撤销、导出）在 core；不确定性（理解意图、写内容）交给 agent。agent 只能调工具。
4. **一份 deck = 一个 session**：每次修改是可追溯的 op，任意一步可回退、可续做。

## 3. 产品形态

```
┌──────────────────────────────────────────────────────────────┐
│ 顶栏：← 列表   [稿名]      [一步生成|逐步 ▾] [主题] [导出]   │
├──────────┬──────────────────────────────┬────────────────────┤
│ 左栏      │  看板（卡片墙）/ 幻灯片       │  对话              │
│ 大纲置顶  │                              │                    │
│ 01 封面   │  ┌────┐ ┌────┐ ┌────┐        │  你说的            │
│ 02 一页   │  │ 01 │ │ 02 │ │ 03 │        │  我改的（diff）     │
│ 03 亮点 ◀ │  └────┘ └────┘ └────┘        │                    │
│ ─────────│  ┌────┐ ┌────┐ ┌────┐        │  [输入框]          │
│ 缩略图    │  │ 04 │ │ 05 │ │ 06 │        │                    │
└──────────┴──────────────────────────────┴────────────────────┘
```

三条产品约定：

1. **左栏大纲固定置顶、常驻**：滚动/切页都不消失；与下方页面缩略图在视觉上明确区分（大纲是文字行，缩略图是深色小卡）。不靠高亮强调。
2. **生成模式由用户决定**：
   - 默认「一步生成」：后台仍然先算大纲再逐页填，但**不停下来等确认**；大纲一出来就出现在左栏顶部，用户想改随时改。
   - 可切「一步步来」：大纲闸门（确认结构）→ 逐页确认 → 风格 → 幻灯片。
   - 两种模式的差别只在"是否停顿"，不在"是否算大纲"。
3. **人和 AI 走同一条写路径**：UI 的每次编辑、agent 的每次调用，都落到同一组工具/操作上，所以撤销、diff、审计对两者一致。

## 4. 交互规范

### 4.1 三个空间

| 空间 | 负责 | 典型动作 |
| --- | --- | --- |
| 看板（默认） | 内容与结构 | 一屏看全、改字、拖拽排序、调大纲 |
| 幻灯片 | 版式与精修 | 逐页看效果、换版式、导出前检查 |
| 对话 | 意图 | "第 3 页太挤""整体克制一点" |

### 4.2 卡片（看板的最小单元）

- 内容：序号 · 标题（18px）· 结论一行 · 要点 ≤3 条（14px）· 图位框（16:9 灰块 + 说明）· 备注（默认隐藏，hover 显示）。
- 密度三档（同一块板，缩放值不同）：提纲 4–5 列（只显标题）/ **讲义 3 列（默认）** / 精读 2 列（含备注）。
- 缩放用 `transform: scale()`，卡片内部字号不变（矢量清晰、行为等同 PDF 缩放），范围 0.6–1.6。
- 参考标准：期末复习打印的"讲义 6 页一张"——字看得清、图位认得出。

### 4.3 不做作用域推演：看现场 + 问清楚

不做"选区 × 指代 × 动词"那套代数。模型要判断"改哪儿"，靠两件事：

1. **看现场**：`deck_screenshot(pageIndex?)` 返回当前页/指定页的渲染图，工作 agent 直接看。
2. **问清楚**：说不清就问一句。意图对齐优先于省一次来回。

保守默认（只在没法问的时候用，且必须说出来）：

- 没有明确指向时按**当前可见页**处理，并显式说出理解（"我按第 3 页改"）；
- 破坏性动作（删页、重写整份、统一版式）必须确认；
- 一次多页操作是一个事务，撤销一次全退。

### 4.4 变更感知（像 git）

模型必须知道**用户自己改了什么**，否则会把用户的修改覆盖掉。

- 每个操作进历史：`seq / actor(user|agent) / type / diff{before,after} / ts`；
- `deck_get` 返回当前 `seq`；`deck_diff(sinceSeq)` 只返回之后的变更；
- 工作 agent **动工前必须先 diff**，确认用户手改过哪些页、改了哪些字；
- 撤销/重做也进历史（能追溯"谁退的"）；
- 冲突处理：agent 基于旧 seq 修改时，先重新读取再改，不盲目覆盖。

### 4.5 WPS 基线操作（v1 必须有）

办公软件的底线是"改得动、存得住、导得出"。v1 对齐到这张表：

| 类别 | v1 做 | 不做（v2+） |
| --- | --- | --- |
| 页面 | 新建、复制、删除、重排、切版式 | 分节、母版编辑 |
| 文本 | 就地改标题/结论/要点/备注 | 富文本（加粗/颜色/字号） |
| 版式 | 5 种版式 + 3 套主题 | 自定义模板上传 |
| 对象 | 图位插入/替换/删除（占位） | 表格、图表、形状、线条 |
| 视图 | 看板（三档密度）、大纲、幻灯片、缩略图 | 放映、演讲者视图 |
| 历史 | 撤销/重做（事务级）、版本快照 | 分支、协作修订 |
| 文件 | 导入 pptx、导出 pptx、复制一份 | 打印（线上受限）、PDF |


### 4.6 手势与键盘

| 操作 | 行为 |
| --- | --- |
| 单击卡片 | 选中该页（对话绑定） |
| 双击文字 | 就地编辑；Enter 提交，Shift+Enter 换行 |
| 要点里 Enter | 新建一条；空条目退格 = 删除并合并 |
| 拖卡片头部 | 排序（文字区禁用拖拽，避免与选字冲突）；可 Ctrl+Z |
| hover 卡片间隙 | 出现「+ 在此插入」 |
| 右键卡片 | 复制 / 删除 / 换版式 / 移到首尾 |
| 双击卡片空白 | 展开到精读档（居中、其余压暗） |
| `1/2/3` | 切密度档 |
| `Ctrl+滚轮` | 连续缩放 |
| `Ctrl+Z / Ctrl+Shift+Z` | 撤销 / 重做 |
| `Ctrl+↑/↓` | 上下移页 |

### 4.7 失败与取消

- 单页生成失败 → 该卡显示「生成失败 · 重试」，其余页不受影响；
- 批量填充可随时停止，已完成的页保留；
- 危险操作（删页、全篇重写）在卡片内出「确认 / 撤销」条，不弹模态框；
- 对话回复以 diff 呈现：`第 3 页：要点 3 条 → 2 条`，不写"已完成"。

## 5. 架构

### 5.1 四层

```
bundle/core/ 本体   文档状态 + 合法操作 + 不变量（纯函数，不碰 LLM / DOM / 网络）
mcp/        工具   带 schema 的工具；同一份服务说 MCP 与 Anna Executa 两种协议
skills/     技能   SKILL.md 流程（大纲 / 填充 / 导入），改流程不改代码
bundle/     UI     看板与幻灯片；人和 AI 共用一条写路径
```

### 5.2 为什么这样分

- 行为不再写死在应用里（旧实现：提示词硬编码 + 正则解析指令 + 任意 JSON merge）。
- 模型只能调工具，工具入口校验；越界直接拒绝（`too_long` / `too_many` / `not_found`）。
- 撤销靠操作日志（每个 op 自带逆操作），不靠整份快照。
- 同一份 core 同时服务三个宿主：本地 UI、MCP 客户端（Claude Code / DSH）、Anna Executa。

### 5.3 宿主适配

| 宿主 | 生成 | 存储 | 导出 |
| --- | --- | --- | --- |
| 本地原型 | `POST /api/complete` | 内存 + 文件 | 暂缺 |
| MCP（Claude Code / DSH） | agent 自带 | `DECKSTORE_DIR` | 由 agent 取数据 |
| Anna App | `anna.llm.complete` | `anna.storage` | `anna.files.*` |

### 5.4 主 agent / 工作 agent：意图对齐优先

宁可多一层，也不让"改错地方"发生：

| | 主 agent（沟通） | 工作 agent（执行） |
| --- | --- | --- |
| 职责 | 跟用户对话、澄清、复述确认 | 读文档、调工具、截图自检 |
| 是否直接改文档 | **不改** | 改（只能走工具） |
| 上下文 | 干净，只有对话 | 只有任务与文档事实 |
| 输出 | 一句"我理解的任务" + 结果摘要 | diff（改了哪几页） |

- 主 agent 每次动手前**复述任务**（1–2 句），用户点头再派活；
- 工作 agent 独立上下文，避免工具输出污染主对话；
- 工作 agent 动工前先 `deck_diff`，改完再 `deck_validate` + `deck_screenshot` 自检；
- Anna 落地：主 agent 是平台聊天；工作 agent 用 `agent.session`（或由 Executa 反向创建会话）。

### 5.5 截图能力（让 agent 看得到）

`deck_screenshot(pageIndex?)` → PNG（data URL / 公网 URL）。

实现要点：**一份几何，三个渲染器**——`layouts.js` 定义版式（英寸），DOM 渲染交互、Canvas 渲染截图与缩略图、pptxgenjs 渲染导出。Canvas 渲染不需要浏览器，可在 bundle 内跑，也能在 Node 侧用同一份代码生成预览图（供测试与评审）。


## 6. 数据模型

```jsonc
session = {
  id, title, brief,                 // brief: {scene, audience, pages, tone}
  theme,                            // biz | minimal | warm
  pages: [page],                    // 唯一事实来源
  seq, undoStack, redoStack,        // 操作日志与撤销栈
  history,                          // 变更历史：{seq, actor, type, diff, ts}
  createdAt, updatedAt
}

page = {
  id, title, lead,                  // 标题（≤24）、结论（≤40）
  bullets: ["…"],                   // ≤3 条 × ≤32 字
  media: [{ caption, ratio }],      // 图位（不生成图）
  notes,                            // 演讲备注 ≤200
  layoutHint,                       // text-only | left-image | right-image | two-col | hero
  written                           // 是否已写正文（大纲阶段为 false）
}

op = { type, scope, txnId, ...payload }
// type: set_title | set_theme | set_outline | fill_page | update_block |
//       insert_page | delete_page | reorder | _restore_page | _restore_pages
// scope: { pages:[…] } | { pageIndex, block } | { all:true }   （见 4.3）
// txnId: 多页操作共用，撤销按事务回退
```

阶段派生：`empty → outline（有页无正文）→ filling（部分有正文）→ content（全部有正文）`。

## 7. 能力清单

### 7.1 已实现（有测试）

| 能力 | 位置 | 测试 |
| --- | --- | --- |
| 文档约束（长度/条数/枚举） | `bundle/core/schema.js` | core 17 项 |
| 操作 + 撤销/重做 + diff | `bundle/core/session.js` | 同上 |
| 逐页读 | `deck_get_page` | core |
| 解析真实 `.pptx` | `bundle/core/pptx.js`（自带同步 ZIP 读取器） | pptx 11 项 |
| 导入 `.pptx` 到本体 | `deck_import_pptx` | 同上 |
| MCP / Executa 双协议服务 | `mcp/server.js` | core |
| 3 个技能 | `skills/deck-*.md` | — |
| 旧 UI 原型（单文件 + 本地代理） | `prototype/` | dom 22 / standalone 7 / llm 6+8 |

工具集（16 个）：`deck_create` `deck_list` `deck_get` `deck_get_page` `deck_set_outline` `deck_fill_page` `deck_update_block` `deck_insert_page` `deck_delete_page` `deck_reorder` `deck_set_theme` `deck_validate` `deck_undo` `deck_redo` `pptx_read` `deck_import_pptx`。

### 7.2 待实现

| 能力 | 说明 |
| --- | --- |
| 看板 UI | 卡片墙、三档密度、拖拽、就地编辑、选中层级 |
| 左栏固定大纲 | 置顶常驻、与缩略图区分 |
| 模式开关 | 一步生成（默认）/ 逐步 |
| 对话作用域 | 随选中变化 + diff 呈现 + 危险确认 |
| 主流程编排 | outline → fill（一步生成也是这个流程，只是不停顿） |
| 幻灯片视图 | 逐页渲染、换版式 |
| 导出 `.pptx` | pptxgenjs（vendored）+ 版式几何共享 + 备注 + 结构校验 |
| Anna 适配 | `anna.llm.complete` / `anna.storage` / `anna.files.*` |
| 发布 | manifest 清理、listing 素材、提审 |

## 8. 生成管线

| 阶段 | 调用 | maxTokens | 失败策略 |
| --- | --- | --- | --- |
| 大纲 | 1 次 | 800 | 非 JSON → 修一次 → 本地模板降级 |
| 内容 | 每 2–3 页 1 次 | 900/次 | `finish_reason=length` → ×1.5 重试一次；仍失败则该页标记可重试 |
| 改块/改页 | 1 次 | 300 | 保留原文 + 提示 |

- 统一 `thinking:{type:"disabled"}`（DeepSeek 系推理模型的 reasoning 计入 maxTokens，短调用会返回空 content，已实测）。
- 并发 2，429 退避一次后提示"稍后重试"。
- 每份 8 页约 4 次调用、~4k output tokens。

## 9. 导出 `.pptx`

- `pptxgenjs` vendored 到 `bundle/vendor/`（CSP `script-src 'self'`，不能 CDN）。
- **几何单一来源**：`layouts.js` 用英寸定义 5 种版式，DOM 用 `px = in × 96`，导出用同一份数值，保证预览≈导出。
- 图位渲染为**带说明的空图框**（浅灰底 + caption），用户在 WPS 里双击替换。
- 备注进 `addNotes`；文件名取自标题并清洗非法字符。
- 校验：解压断言 `ppt/slides/*.xml` 数量、关键文本、`notesSlides` 数量、`[Content_Types].xml` 完整。

## 10. Anna 平台落地

- manifest：`schema: 4`，`required_executas: []`（bundle-only，避免 UI 被 gate），`views.main` 960×640，`system_prompt_addendum` 写明"用户提到某页时调 `update_app_view` 发意图，窗口负责执行"。
- 生成走 `anna.llm.complete`；存储索引 + 每份文档分键（避开 256 KB）；导出走 `files.*`。
- Executa（可选）：同一份 `mcp/server.js` 的 `describe/invoke` 已兼容 Anna 协议，需要时可直接发布为工具。
- 发布依赖：**PAT 登录**与 **Verified Developer**（需用户操作）。

## 11. 自测体系（重点）

原则：**改一次样式就必须自己看一次**，不靠"应该没问题"。

### 11.1 已有的自测手段

| 手段 | 工具 | 用途 |
| --- | --- | --- |
| 单元/协议测试 | `node test/core.test.js`、`node test/pptx.test.js` | 约束、撤销、解析 |
| DOM 测试 | jsdom（`prototype/test/*.test.js`） | 交互逻辑（不渲染 CSS） |
| **真实渲染截图** | `tools/ui.mjs` + 常驻 Edge（CDP 9222） | 看样式、量几何、改视口 |
| 页面内求值 | `tools/ui.mjs eval <url> "<expr>"` | 读 computed style / 点击 / 断言布局 |
| 局部放大截图 | `shot … --clip=x,y,w,h --scale=3` | 检查输入框、按钮、间距 |

### 11.2 用法

```bash
# 1) 启动常驻无头浏览器（需要较高权限；它自己要写 ACL/管道）
powershell -ExecutionPolicy Bypass -File tools/browser.ps1

# 2) 截图（先跑一段 JS 也行）
node tools/ui.mjs shot http://127.0.0.1:8787/ out.png 1600 900 --wait=1500
node tools/ui.mjs shot http://127.0.0.1:8787/ edit.png 1600 900 \
  --js="document.querySelector('#stage .example').click()" --after=3500

# 3) 量几何
node tools/ui.mjs eval http://127.0.0.1:8787/ "JSON.stringify(document.querySelector('#stage').getBoundingClientRect())"
```

### 11.3 验收方式

- 每个 UI 改动：截图 ≥ 2 张（首页 / 编辑态），人工看图确认；
- 版式类改动：用 `eval` 量关键几何（如舞台宽高比必须 ≈1.778、输入框宽度 > 200）；
- 交互类改动：jsdom 断言 + 截图确认视觉结果。

## 12. 已知问题（截图发现，待修）

| # | 问题 | 证据 | 修法 |
| --- | --- | --- | --- |
| 1 | 舞台不是 16:9（实测约 1.57） | 编辑态截图 | 舞台改为绝对定位居中 + `translate(-50%,-50%) scale(k)`，去掉 flex 挤压 |
| 2 | 内容整体偏下 | 顶部大片空白 | 删除 JS 里额外加的 `margin`（与 flex 居中重复） |
| 3 | 备注条挤压画布 | 备注占高过大 | 备注默认折叠成一行，聚焦时展开 |
| 4 | 缩略图文字不可读 | 左栏截图 | 属预期（0.11 缩放）；改为"色块 + 序号 + 版式图标"更可辨 |
| 5 | 输入框被裁 + 白色滚动条 | 局部放大截图 | 已修（隐藏 scrollbar + 缩短占位文案） |
| 6 | `main` 静态 `class="home"` 与 `is-home` 冲突 | DOM 检查 | 已修（删除静态类） |

## 13. 里程碑

| 阶段 | 内容 | 依赖 | 估时 |
| --- | --- | --- | --- |
| M1 | 视觉与交互骨架：修 §12 的 1–4；看板三档密度；左栏固定大纲；模式开关 | 无 | 2d |
| M2 | 主流程：大纲 → 逐页填充（两种模式）、进度、取消、断点 | 无 | 2d |
| M3 | 改稿：选中层级作用域、单页重算、diff、撤销/重做、checkpoint | 无 | 2d |
| M4 | 导出 `.pptx` + 结构校验 + 预览一致性 | 无 | 1.5d |
| M5 | Anna 落地与发布：适配层、dev 跑通、listing、提审 | PAT + Verified | 1.5d + 审核 |

## 14. 风险与对策

| 风险 | 对策 |
| --- | --- |
| 看板密度过高不可读 | 三档密度 + 截图验收（默认 3 列，正文字号 14px） |
| 拖拽与选字冲突 | 仅卡片头部可拖，文字区禁用 |
| 预览与导出版式不一致 | 单一 `layouts.js` 几何源 + 导出结构断言 |
| 长 deck 触发 8192 截断 | 每 2–3 页一次调用，逐页进度 |
| 256 KB 存储上限 | 索引/正文分键；ops 上限 200；checkpoint ≤3 |
| Anna iframe 打印受限 | 打印只保证本地；线上只做 pptx 导出 |
| 无头浏览器需高权限 | 常驻 CDP 浏览器（一次授权，多次截图）；失败时退回 jsdom 断言 |

## 15. 假设

1. 版式固定 5 种，v1 不支持上传自有 pptx 模板；
2. v1 不生成图，只做图位占位；
3. 桌面优先，移动端 v2；
4. 场景目录 6 个（工作汇报 / 方案提案 / 课程讲解 / 产品发布 / 年终总结 / 答辩），仅作 brief 默认值；
5. 发布名 `Deck Studio`，slug `deck-studio`。

## 16. 现状快照（v0.0.11）

```
测试：单元 61（core 17 / pptx 11 / diff 4 / layouts 9 / pipeline 10 / export 5 / platform 5）
      端到端 56（smoke 10 / gen 6 / export 6 / persist 6 / import 5 / step 6 / intent 8 / edit 9）
工具：17 个（含 pptx_read、deck_import_pptx、deck_diff）
技能：3 个（outline / fill / import）
UI：看板（三档缩放、就地编辑、拖拽排序、复制删除）、幻灯片视图、主题色板、导入导出
宿主：Anna harness 内 platform=anna，storage 走宿主 RPC（见 docs/screenshots/anna-harness.png）
发布：validate --strict 通过；apps publish --dry-run 仅剩 no PAT
```

已完成的里程碑：M1–M6。下一步只有 M7（发布），依赖账号 PAT 与 Verified Developer。
