# Deck Studio 架构

> 配套：[产品需求清单](product-spec.md) · [开发清单](dev-tasks.md) · [总计划](plan.md)

## 1. 一张图

```
┌────────────────────────────── 用户 ─────────────────────────────────┐
│                                                                     │
│   对话（说）                                     看板 / 幻灯片（点）  │
│      │                                                  │           │
│      ▼                                                  │           │
│  ┌────────────────────┐                                 │           │
│  │ 主 agent（沟通）    │  只对话、澄清、复述、派活          │           │
│  │ 不直接改文档        │                                 │           │
│  └─────────┬──────────┘                                 │           │
│            │ 任务（含页面、意图、约束）                     │           │
│            ▼                                            │           │
│  ┌────────────────────┐        ┌────────────────────────────────┐   │
│  │ 工作 agent（执行）  │───────▶│ UI（bundle，iframe 内）         │   │
│  │ 读文档/调工具/截图  │        │ 看板 · 大纲 · 对话 · 工具栏      │   │
│  └─────────┬──────────┘        └───────────────┬────────────────┘   │
│            │ 只能走工具                          │ applyOp(actor=user)│
│            ▼                                    ▼                    │
│  ┌──────────────────────────────────────────────────────────────┐   │
│  │ 工具层（17 个）  MCP tools/call  ⇄  Anna Executa invoke       │   │
│  │ deck_create · set_outline · fill_page · update_block ·        │   │
│  │ insert/delete/reorder · set_theme · validate · undo/redo ·    │   │
│  │ get · get_page · diff · list · pptx_read · import_pptx         │   │
│  └───────────────────────────┬──────────────────────────────────┘   │
│                              ▼                                      │
│  ┌──────────────────────────────────────────────────────────────┐   │
│  │ Core（本体，确定性，无 LLM / 无 DOM / 无网络）                  │   │
│  │  schema：长度/条数/枚举约束                                    │   │
│  │  session：applyOp · undo · redo · diff · inspect              │   │
│  │  history：seq · actor(user|agent) · diff{before,after}        │   │
│  └───────┬───────────────────────────────────────┬──────────────┘   │
│          │ pages                                  │ history / ops    │
│          ▼                                        ▼                  │
│  ┌──────────────────────┐              ┌──────────────────────────┐ │
│  │ 渲染层（一份几何）     │              │ 存储层                    │ │
│  │ layouts.js（英寸）     │              │ ds:library:v1  索引       │ │
│  │  ├ DOM   交互+预览    │              │ ds:deck:<id>  正文+历史   │ │
│  │  ├ Canvas 截图+缩略图  │              │ checkpoint ≤3             │ │
│  │  └ pptx  pptxgenjs    │              └──────────────────────────┘ │
│  └──────────────────────┘                                           │
└─────────────────────────────────────────────────────────────────────┘
                               │
                               ▼
                    ┌─────────────────────┐
                    │ 导出 .pptx → WPS/PPT │
                    └─────────────────────┘
```

## 2. 三层职责边界（最重要的约定）

| 层 | 可以做什么 | 绝对不做 |
| --- | --- | --- |
| **Core** | 校验、改状态、记历史、算撤销 | 调模型、读文件、碰 DOM |
| **工具层** | 把 core 暴露成 schema 化工具；标 `actor=agent` | 绕过 core 直接改 pages |
| **Agent** | 理解意图、调工具、截图自检 | 直接写文档结构、伪造工具结果 |
| **UI** | 渲染、收集交互、发同样的 op | 自己算业务规则（长度、枚举、阶段） |

一句话：**唯一的写入口是 `applyOp`**。UI 和 agent 都从这里进，所以撤销、diff、审计天然一致。

## 3. 一次请求的时序（"把第 3 页改成对比"）

```
用户 ──▶ 主 agent：把第 3 页改成对比
主 agent ──▶ 用户：确认"第 3 页换成左右对比，保留结论，要点拆两栏"
用户 ──▶ 主 agent：对
主 agent ──▶ 工作 agent：{task:'page->compare', page:3}

工作 agent ──▶ deck_get_session        → 拿 seq / 现状
工作 agent ──▶ deck_diff(sinceSeq)     → 用户刚才手改过什么（不覆盖）
工作 agent ──▶ llm.complete(prompt)    → 生成两栏内容（JSON）
工作 agent ──▶ deck_update_block(3,'layoutHint','two-col')
工作 agent ──▶ deck_update_block(3,'bullets',[…])
工作 agent ──▶ deck_validate           → 自检
工作 agent ──▶ deck_screenshot(3)      → 看一眼有没有溢出

工作 agent ──▶ 主 agent：diff 摘要（第 3 页：版式 text→two-col，要点 3→4）
主 agent ──▶ 用户："改好了：版式换成对比，左'现状'右'下一步'"+ 图
```

## 4. 运行宿主（同一份代码，三种壳）

| 宿主 | agent 从哪来 | 模型调用 | 存储 | 导出 |
| --- | --- | --- | --- | --- |
| 本地开发 | 无（脚本/Claude Code/DSH 通过 MCP） | `POST /api/complete` | 内存 + `DECKSTORE_DIR` | 浏览器下载 |
| Anna App | 平台聊天（主）+ 工作 agent | `anna.llm.complete` | `anna.storage` | `files.*` |
| 纯 MCP 客户端 | Claude Code / DSH | 客户端自己 | 文件 | 由客户端取数据 |

适配收敛在 `bundle/app/platform.js`：启动时用 `?wid=` 判断是否在 Anna iframe 里，
是则 `AnnaAppRuntime.connect()`，否则本地实现。四件套：

| 能力 | 本地 | Anna |
| --- | --- | --- |
| llm | `POST /api/complete` | `anna.llm.complete({messages,maxTokens})` |
| storage | `localStorage`（JSON） | `anna.storage.get/set/delete({key,value})` |
| files | `<a download>` + Blob URL | `files.upload_init → PUT → finalize → files.download` |
| window | `document.title` | `anna.window.set_title` |


## 5. 关键数据流

```
操作：  UI/agent ──▶ tools ──▶ applyOp ──▶ 校验 ──▶ 改 pages
                                        └─▶ undoStack（逆操作）
                                        └─▶ history（actor + before/after）

读取：  deck_get（全文） / deck_get_page（单页） / deck_diff（增量）

渲染：  layouts.js ──┬──▶ DOM      （看板卡片 / 幻灯片 / 缩略图）
                    ├──▶ Canvas   （deck_screenshot / 导出前预览）
                    └──▶ pptxgenjs（.pptx，英寸 → EMU）

存储：  library 索引（id/标题/主题/时间） + 每份 deck 一个键（正文 + 截断的历史）
```

## 6. 为什么这样分（决策记录）

| 决策 | 原因 |
| --- | --- |
| 本体化（core 纯函数） | 之前提示词和正则写死在 UI 里，加一种改法要改代码，模型还能写坏文档 |
| 工具走 schema | 越界可拒绝（`too_long` / `too_many` / `not_found`），模型只能"按规矩写" |
| 一份服务双协议（MCP + Executa） | 本地 agent 与 Anna 平台共用一套实现，行为不分叉 |
| 一份几何三渲染器 | 预览、截图、导出不会各画一套，避免"预览好看、导出变形" |
| actor + 历史 | 让 agent 知道用户手改了什么，避免覆盖 |
| 主/工作 agent 分离 | 意图对齐优先：主对话干净，工具输出不污染；执行失败可重派 |

## 7. 失败与降级

| 场景 | 行为 |
| --- | --- |
| 模型返回非 JSON | 修一次（提示"只输出 JSON"）→ 仍失败则用本地模板并标注"降级" |
| 输出被截断（`finish_reason=length`） | 提高 maxTokens 重试一次 → 仍失败则该页标记可重试 |
| 配额 429 | 退避一次 → 提示"稍后重试"，已完成页保留 |
| 工具越界 | 立即返回错误码，不写状态（校验先于修改） |
| 导入的 pptx 超限 | 截断并返回 `truncated` 数量，导入后满足本体约束 |
| 存储超限 | 索引与正文分键；history 截断到 500 条；checkpoint ≤3 |

## 8. 2026-11 更新（v0.0.4x）

### 8.1 Block 模型
一页 = `blocks:[{id,kind,x,y,w,h,...}]`（英寸）。没有 `blocks` 时仍走 `layouts.js` 自动排版；
第一次拖动/加块时把自动布局冻结成 blocks。`getBlocks(page,theme)` 是唯一入口，
DOM / SVG / Canvas / pptx 四处共用。

### 8.2 图表
`kind:'chart'`：`{chartType:'bar'|'line', labels[], values[], title, color}`，2~12 组。
`core/chart.js` 提供 `chartModel` / `chartInnerSVG` / `drawChartCanvas`；pptx 用 `addChart` 导出**原生图表**。

### 8.3 背景
每页可带 `background:{src,fit,dim}`；渲染在 blocks 之下，`dim` 压暗保证文字可读；参与撤销与导出。

### 8.4 工具与 agent loop
- `bundle/app/tools.js`：18 个工具定义 + 一个执行器，对话层与工作 agent 共用
- 对话：原生 function calling；Anna（`anna.llm` 不支持工具）自动退回文字 JSON 协议
- 工作 agent：原生工具调用，最多 16 步；整份补全类任务有完成度闸门（结论/要点/备注不达标会回灌并继续）；用户手改过的页会被跳过；删页需确认
- MCP 侧：`mcp/tools.js` 29 个 `deck_*`，命名不同、能力对齐

### 8.5 视觉自检
`vision.js`：Canvas 渲染 PNG → 多模态模型（V4.1-Flash，`input_modalities` 含 image）
→ 返回 `{ok, issues[]}`。入口：单页「视觉检查」、agent 工具 `review_page`、任务结束自动查一页。

### 8.6 工程文件与版本
一个工程 = 一个目录：`deck.json`、`outline.md`、`pages/*.page.json`、`assets/*`、`exports/*`、`versions/*.json`。
版本快照最多 5 个，恢复是可撤销操作。

### 8.7 Anna 适配与降级
- `?anna=1` 本地模拟宿主（无工具、无外网）
- `anna.llm` 不支持工具 → 对话走 `chatOnce`（文字 JSON）
- `anna.files.*` 不可用时导出回退浏览器下载
- 平台模型下架（`APP_PROVIDER_ERROR`）→ 可读错误，不把 500 原文抛给用户
- `--storage aps` 才有跨刷新持久化；legacy 为内存态
