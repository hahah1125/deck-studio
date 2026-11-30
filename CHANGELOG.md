# Changelog

## v0.0.61 — 2026-11-30

- **页数透传**：输入「…介绍，12页」现在真的生成 12 页（之前路由写死 8 页）；`create_deck` 的 pages 从路由 → 动作 → `startGeneration` → `generateOutline` 全链路生效
- **对话层收尾**：chat 工具最后只回「（做完了）」时，显示「这一轮结束：当前 N 页，改动已保存（可 Ctrl+Z）」
- 路由测试 14/14；实测 12 页稿：每页 5–8 条要点、结论 36–60 字、备注 111–159 字

## v0.0.60 — 2026-11-29

### 表格 + 空页/重叠/日志噪音修复
- **表格块**：新增 `kind:'table'`（headers + rows，最多 6 列 × 9 行），DOM / SVG / Canvas / pptx 四端一致；pptx 用原生 `addTable`
- **`add_table` 工具**：用户要"对比表"时用表格，不再用要点凑；插入时正文按剩余高度用 `fitBulletsSize` 重算字号，表格固定底部 `y=4.9, h=2.1`
- **空页闸门**：任务中新建的页如果只有标题（没有结论/要点/备注），`done` 会被拒并要求补内容——修"插入「TRCC…」页后只有标题"
- **工具结果摘要**：`get_page` / `get_state` / `validate` / 搜索不再把整段 JSON 倒进对话，只显示"第 2 页：6 条要点，4 个块"
- **挪块防重叠**：`move_block` 把图表/表格/图片挪到文字上会直接拒绝（之前只防出界）
- 提示词：对比表必须 `add_table`；缩写（TRCC）含义不确定先问，不要堆搜索结果
- 测试：表格合法化/渲染；agent 空页；e2e-chart 7/7

## v0.0.59 — 2026-11-29

### agent loop 参考 DSH 重构（@deepseek-ai/dsh-agent-loop）
按 DSH `ReactLoopAgent` 的几个核心机制做轻量移植（浏览器环境没有 durable session / inbox event，只取原则）：

- **上下文装配与压缩**：每步调用前按 60k 字符预算压缩——保留 system + 首条目标 + 最近 24 条，旧工具结果截到 800 字；避免 get_page 的 JSON 把上下文撑爆。
- **工具结果限长**：单条结果 >4000 字截断并标注原长，防止一步工具输出吃掉整个窗口。
- **请求重试**：网络/5xx 失败退避重试 2 次；4xx、鉴权、模型不可用直接抛（对应 DSH 的 `agent/request-error` 重试策略）。
- **输出预算**：工具调用步 maxTokens 900 → 2000（DSH 用模型上限；我们按任务给足，减少 JSON 被截断）。
- **步数预算按页数动态**：`clamp(页数×3, 16, 32)`，不再固定 16。
- **next-step 插话**：agent 运行中输入的新指令进入 steer 队列，下一步注入，不再回"还在处理上一条"（对应 DSH 的 `next-step` inbox）。
- **note 事件**：重试、done 被拒、插话都在对话里逐条回执。
- 测试：新增「退避重试」「插话下一步注入」用例；e2e-agent 8/8 保持通过。

## v0.0.58 — 2026-11-29

### 图表/块操作 + 保存修复
- **保存丢失（最严重）**：对话工具改完稿后，只有"页数变化"才 `persist()` —— 改文字、加图表、挪块都不会落盘，刷新就回到旧稿。现在只要动过就保存。
- **图表压字**：`add_chart` 改为走本体的 `withChartBottom()`：先把正文压到上半区（等比缩字号，最小 10pt），图表固定占底部 `y=4.95, h=2.0`；UI「＋图表」和 agent 共用同一套逻辑。
- **图表缺刻度**：SVG 加 y 轴 0/中间/最大值刻度 + 柱顶数值标签；Canvas 同步；pptx 加 `showValue` 数据标签。
- **`opts is not defined`**：`materialize()` 不再传不存在的 opts，修掉一冻结布局就崩的问题。
- **挪框**：新增 `move_block`（page + 块 id/role + x/y/w/h，越界自动钳制）；`get_page` 返回每个块的 id/role/几何。
- **路由**：含"第 N 页/块/图/主题/位置"的指令不再被误判成新主题建稿。
- skill（deck-fill/deck-generate）与 agent/对话系统提示都加入"插框规则"：先读块几何、不得压字、放不下先压缩，插完复查。

## v0.0.57 — 2026-11-29

### 修 `opts is not defined` 与"不能挪框"
- **图表/块操作崩溃**：`materialize()` 被误改成 `deriveBlocks(page, theme, opts)`，但它没有 `opts` 参数 → 一冻结布局就报 `opts is not defined`，图表加不上。已修复并补 `getBlocks` 的 placeholder 透传。
- **新增 `move_block`**：模型现在可以移动/缩放任意块（`page` + 块 id/role + `x/y/w/h`），自动布局会先冻结成 blocks。
- `get_page` 现在返回每个块的 **id / role / kind / x / y / w / h**，模型能先看清再挪。
- **路由防误判**：含"第 N 页 / 页 / 块 / 框 / 图 / 表 / 背景 / 主题 / 标题 / 要点 / 备注 / 位置 / 移 / 缩放"的指令不再被当成新主题建稿。
- 实测：`把第 3 页的要点块整体往下移 0.4 英寸` → 两栏块 y 3.49 → 3.89，其余页不动；图表 e2e 7/7。

## v0.0.56 — 2026-11-29

### 收尾不再只写「做完了」
- `done` 工具描述要求写清"改了哪几页、还剩什么"
- 模型仍只回「做完了 / 完成了 / 好了」时，界面改为显示真实统计：
  `这一轮结束：N 步，M 页有改动，自检无 error`
- 避免把"模型认为结束"误读成"稿子已经完整"

## v0.0.55 — 2026-11-29

### 修「输入主题被拒绝生成 / 空图框像没做完」
按你的要求把 8791 拉下来复现，看到两个真问题：

- **输入主题不建稿**：输入「中航工业旋转爆震发动机」后，模型先联网搜资料，搜不到就回答
  "没有可靠资料，我不会编造"，并让用户选方案 —— 稿子根本没建。
  - 路由补上确定性分支：短主题（2~40 字、非提问、非编辑指令）直接 `create_deck`，不调模型
  - 实测：同一条输入 → 8 页，结论 22~55 字、每页 5~9 条、备注 104~176 字
- **空图框**：`left-image/right-image` 页没有图时，看板/缩略图/导出都画一个空框占位，看起来像没做完。
  - 看板、缩略图、SVG、pptx：没有图就回退成文字版式，不再留空框
  - 幻灯片编辑态仍保留可点击图位（点它选图），否则没法插图
- 纯文字页字号上限 18 → 20pt、行高 1.7，页面更饱满
- 对话里的"找图"不再被误判成本地导入（v0.0.54 已修，这轮复测通过）

## v0.0.54 — 2026-11-29

### 修「插图失败 / 说改了但没变 / 视觉检查报错」
实测（真 DeepSeek）复现了三个问题，逐个修：

- **视觉检查**：`unsupported content block type: 'image_url'` —— Anna 宿主只认 MCP `{type:'image'}`。
  - `vision.js` 改发 MCP image block；本地适配层再把 MCP 转成 OpenAI `image_url`，两边都能跑
  - 实测：本地视觉检查正常返回「没问题 / 具体问题」，不再报 block type
- **找图/插图**：路由把「找一张图」误判成本地导入，直接弹文件选择器，模型根本没机会搜图。
  - 只有「导入 / 上传 / 从本地」才弹选择器；「找图 / 搜图 / 配图」交给工具链
  - 实测：`search_images`（Bing 6 条候选）→ `fetch_image` → `set_image`，第 1 页成功插入图片
- **谎称已改**：`rewrite_page` / `write_page` 内容没变、`set_layout` 已是该版式、`set_theme` 已是该主题时，现在返回真实状态（"没有产生改动 / 已经是 X"），不再说"已重写/已改"
  - 实测：标题改写生效；重复要求右图版式时正确回答"现在就是右图版式"
- 对话工具轮次 4 → 6，够走完 搜图 → 下载 → 插入 → 回复

## v0.0.53 — 2026-11-29

### 模型下架提示
- `APP_PROVIDER_ERROR` 时提示「Anna 设置 → 模型」重选，不再说"开发者设置"

## v0.0.52 — 2026-11-29

### 修 agent「草草结束、内容随便」
实测（真 DeepSeek）：agent 6 页都写了，但每页只 3 条、内容很薄，视觉检查报「第 1 页大面积空白」它仍说全部补齐。根因不是 skill，是应用内 agent 没有完成标准。

- **完成度闸门**：`整份/每页 + 补全/内容/要点` 类任务，在调 `done` 或模型想用文字结束时检查
  - 结论 ≥12 字、要点 ≥3 条（目标 4~6）、备注 ≥10 字、要点总长 ≥60 字
  - 不达标就把缺口回灌给模型，最多纠正 2 次；步数上限 12 → 16
- **提示词**写入明确完成标准：一次 `write_page` 写满整页（结论+4~6 条+备注），每条 20~100 字
- **封面版式**：有要点时不再忽略，改为标题/结论下的要点块（之前封面永远只有标题+结论，看起来像没做完）
- 实测改善：同一份稿从 `[3,3,3,3,2,3]` 条 → `[5,5,5,5,5,5]` 条；结论 22–37 字、备注 159–177 字

## v0.0.51 — 2026-11-29

### 搜图 / 网页搜索：多源 + Anna 宿主 web
- `/api/image-search` 改为 **Bing 图片 → Openverse → Wikimedia** 依次尝试，不再写死两个源
- 新增 `/api/web-search`（Bing 结果页），agent 新工具 **`web_search`**（19 个工具）
- Anna 内不再禁用联网：走宿主 **`anna.web.image_search` / `image_fetch` / `search`**
  - `image_fetch` 返回 `get_url`，按当前 origin 归一后 fetch；失败退回 `<img>`+Canvas
  - 图片来源、许可、页面 URL 都记录
- 图片下载上限 90KB → **12MB**（Bing 原图很大），下载后浏览器压缩到 ≤88KB 再存
- 实测：
  - 本地：Bing 返回 10 张图 + 8 条网页结果；搜图→设为背景成功
  - Anna harness：搜图 8 张 → 设为背景成功，来源 `n.sinaimg.cn/...`
- 说明：Anna 宿主的 `web.search` 走 DuckDuckGo，当前 staging 超时；`image_search` 正常

## v0.0.50 — 2026-11-29

### 文档同步（代码无功能变更）
- README 重写：GitHub、Anna app 319 / pending_review v0.1.1、当前能力、本地与 harness 运行、测试、安全
- `docs/architecture.md`：Block 模型 / 图表 / 背景 / 工具与 agent loop / 视觉自检 / 工程文件与版本 / Anna 降级
- `docs/product-spec.md`：上限更新（≤8 条，两栏 ≤12）；F-83 图表、F-84 背景、F-85 块编辑、F-86 联网找图；补"实际范围"
- `docs/release.md`：当前状态、被归档后恢复的经过、平台模型阻塞、更新后的限制
- `docs/interaction-design.md`：现行手势；`docs/dev-tasks.md`：M1–M6 完成度
- 仓库推到 GitHub（main + 50 个 tag），密钥扫描通过

## v0.0.49 — 2026-11-29

### 修复：平台模型下架时的错误提示
- `anna.llm` 返回 `APP_PROVIDER_ERROR` / `ModelNotFound` 时，映射成"平台模型不可用，请换模型或离线测试"，不再把 HTTP 500 原文抛给用户
- 单测覆盖（`platform.test.js` 6/6）

## v0.0.48 — 2026-11-29

### Anna 本地 harness 端到端
- 真模型 + 真 APS：7/7（iframe 加载、无 `/api` 依赖、改稿、导出、刷新持久化）
- `anna.files.*` 不可用时导出**回退浏览器下载**
- 新增 `tools/e2e-anna-harness.mjs`、`docs/anna-testing.md`（四层测试 + 已知坑）

## v0.0.47 — 2026-11-29

### 安全
- 新增 `tools/check-secrets.mjs`：扫 git 跟踪文本 + `bundle/`，识别 `sk-…`、`Bearer …`、私钥块、明文 key
- 并入 `npm test`；README 增加"安全 / 密钥"小节

## v0.0.46 — 2026-11-29

### 新增：数据图表（柱状 / 折线）
- 新 block 类型 `chart`：`{ chartType: 'bar'|'line', labels[], values[], title, color }`，2~12 组数据
- **不用 Python、不用截图**：LLM/用户只给数据，应用原生渲染
- 四处一致：
  - DOM：内联 SVG（柱/折线 + 网格 + 标签 + 标题）
  - SVG（截图/导出预览）：嵌套 `<svg>` 复用同一几何
  - Canvas（PNG / 视觉自检）：`drawChartCanvas`
  - **pptx：原生 chart 对象**（`ppt/charts/chartN.xml`，可在 PowerPoint/WPS 里改数据）
- UI：单页工具栏「＋图表」→ 弹层填类型/标题/标签/数值；右键菜单也有「＋ 图表」
- 图表是普通 block：可拖动、缩放、删除、Ctrl+Z
- Agent 工具 `add_chart`；MCP 新增 `deck_add_chart`（平台 agent 可调）；skills 里鼓励"有数据就用图表，不要只写增长明显"

### 测试
- 新增 `test/chart.test.js`（6 项）：校验、几何比例、HTML/SVG 渲染、pptx 原生 chart
- 新增 `tools/e2e-chart.mjs`（7 项）：弹层插入、渲染、拖动、导出、撤销
- 全量：20 组单测 + 34 套 e2e + 5 套探索，0 失败

## v0.0.45 — 2026-11-29

### 内容密度：不再"只有大纲没有正文"
- 放宽内容上限（schema + prompt 同步）：
  - 结论 40 → **120 字**；每条要点 32 → **120 字**
  - 每页要点 3 → **8 条**；两栏 6 → **12 条**；备注 200 → **200+**
- 生成提示改为"写满"：每页 **4~6 条**（两栏 6~10），每条 **20~100 字**，必须带数字/名称/对比/例子
- 布局加**自动缩字号**（`fitTextSize` / `fitBulletsSize`）：内容多时降到 11~12pt，保证不出画布
- 真实模型实测（8 页稿）：每页 **5~8 条**、每条 **55~82 字**、结论 32~51 字（之前是 3 条、10~20 字）

### 新增：一步生成 skill
- `skills/deck-generate.md`：deck_create → deck_set_outline → **逐页 deck_fill_page（4~6 条）** → deck_validate
  - 明确"只出大纲不填正文 = 未完成"，附完成自查清单
- `deck-outline` 改为"只在用户要求先看结构时用"；`deck-fill` 同步新上限
- `manifest.system_prompt_addendum` 重写：一句话生成走窗口 `create_deck`；有 Executa 时按 deck-generate 填满正文；说明图片/背景与联网边界

### Anna 适配
- `?anna=1` 可本地模拟 Anna 宿主（LLM 不支持工具、无外网），用于验证降级路径
- Anna 下对话自动退回**文字 JSON 协议**（`chatOnce`），仍能改稿
- Anna 下多步 agent 不启用；联网找图/抓图给出明确提示（由平台侧完成）
- 新增 `tools/e2e-anna.mjs`（6 项）：模拟启动、对话改稿、找图/抓图降级

### 其它
- 顶部下拉与「工程」列表改为**同一数据源**；启动时把"库里未挂工作区"的稿子补挂回去（`e2e-consistency` 5 项）
- 删除单页工具栏的「版式」切换器（版式由生成与块排版决定），测试同步

### 测试
- 全量：19 组单测 + 33 套 e2e + 5 套探索，0 失败

## v0.0.44 — 2026-11-29
