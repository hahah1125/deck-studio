# Changelog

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
