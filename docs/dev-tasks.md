# Deck Studio 开发清单

> 配套：[架构](architecture.md) · [产品需求](product-spec.md) · [总计划](plan.md)
> 勾选即完成。每个任务都写清"改哪里 / 什么算完成"。

## 进度（v0.0.11）

| 阶段 | 状态 | 证据 |
| --- | --- | --- |
| M1 几何与渲染 | ✅ | `bundle/core/layouts.js`；layouts 9 项 |
| M2 看板接 core | ✅ | 选中/编辑/拖拽/复制删除；smoke 10 + edit 9 |
| M3 生成管线 | ✅ | 一步/逐步、取消；pipeline 10 + gen 6 + step 6 |
| M4 截图自检 | ✅ | SVG/Canvas 渲染 + `deck_screenshot` + 溢出检测；render 7 + tool 3 + e2e-png 9 |
| M5 导出 pptx | ✅ | export 5 + export e2e 6；样例 docs/samples/demo-deck.pptx |
| M6 Anna 落地 | ✅ | platform 5 + intent 8 + harness 实机验证 |
| M7 发布 | ⛔ 待账号 | `apps publish --dry-run` 仅剩 no PAT |

## 0. 开发约定

1. **唯一写入口**：任何改动都走 `applyOp`（UI 标 `actor=user`，工具标 `actor=agent`）。禁止直接改 `session.pages`。
2. **UI 改动必须附截图**：`node tools/ui.mjs shot …` 至少两张（改前/改后），否则不算完成。
3. **核心逻辑先写测试**：core / tools 的改动先加断言，再改实现。
4. **提交粒度**：一个任务一个 commit，消息写"做了什么 + 为什么"。
5. **不引入构建链**：bundle 用原生 ESM；第三方库一律 vendored。

## 1. 基线（已完成，不用重做）

- [x] core：schema 约束 / 操作 / 撤销 / 历史（17 tests）
- [x] pptx：同步 ZIP 解析 + 导入（11 tests）
- [x] diff：actor + before/after + sinceSeq（4 tests）
- [x] 工具层 17 个 + MCP/Executa 双协议 stdio 服务
- [x] 技能 3 个（outline / fill / import）
- [x] 旧 UI 原型（单文件 + 本地代理）+ 三套测试（dom 22 / standalone 7 / llm 6+8）
- [x] 自测工具 `tools/ui.mjs` + `tools/browser.ps1`

## 2. M1：视觉与布局基线

| ID | 任务 | 改哪里 | 完成标准 | 依赖 |
| --- | --- | --- | --- | --- |
| T1.1 | 舞台 16:9 | `prototype/styles.css` `.stage` | 实测宽高比 1.778±0.005（`eval` 量） | — |
| T1.2 | 垂直居中 | 同上 + `scaleStage()` | 去掉 JS margin；上下留白相等 | T1.1 |
| T1.3 | 备注折叠 | 样式 + `renderNotes()` | 默认一行；聚焦展开；画布高度不变 | — |
| T1.4 | 缩略图可辨 | `renderRail()` | 色块 + 序号 + 版式图标；100px 宽可辨 | — |
| T1.5 | 几何抽离 | 新建 `bundle/core/layouts.js` | 5 版式以英寸定义；DOM 用 `px = in×96` | — |
| T1.6 | 回归截图 | `tools/ui.mjs` | 首页/编辑/大纲三张图存 `docs/screenshots/` | T1.1–T1.5 |

## 3. M2：看板接 core

| ID | 任务 | 改哪里 | 完成标准 | 依赖 |
| --- | --- | --- | --- | --- |
| T2.1 | bundle 骨架 | `bundle/index.html` `bundle/app/*` | 原生 ESM 启动；无外链 | T1.5 |
| T2.2 | 渲染卡片 | `app/board.js` | 用 `layouts.js` 渲染；三档密度可切 | T1.5 |
| T2.3 | 就地编辑 | board | 双击改字 → `applyOp(update_block)`，`actor=user` | T2.1 |
| T2.4 | 拖拽排序 | board | 仅卡片头部可拖；落点指示；可撤销 | T2.3 |
| T2.5 | 选中层级 | board | 页/块/字三级；Esc 退出 | T2.3 |
| T2.6 | 左栏大纲置顶 | `app/rail.js` | 常驻、滚动不动、点击跳转 | T2.2 |
| T2.7 | 模式开关 | 顶栏 | 一步 / 逐步切换并持久化 | — |
| T2.8 | 与 prototype 对齐 | 迁移 | 旧原型的编辑能力在新 UI 上等价 | T2.4–T2.7 |

## 4. M3：生成主流程

| ID | 任务 | 改哪里 | 完成标准 | 依赖 |
| --- | --- | --- | --- | --- |
| T3.1 | 提示构建 | `app/prompts.js` | 纯函数：outline / page / rewrite / notes | — |
| T3.2 | 进度与状态机 | `app/pipeline.js` | empty→outline→filling→content | T3.1 |
| T3.3 | 一步生成 | pipeline | 不停顿，大纲先出现在左栏 | T3.2 |
| T3.4 | 逐步生成 | pipeline + 大纲确认 UI | 未确认不写正文 | T3.2 |
| T3.5 | 取消 / 续跑 | pipeline | 取消保留已完成；续跑只补缺 | T3.2 |
| T3.6 | 单页重试 | pipeline | 失败页单独可重试，不影响其他页 | T3.5 |
| T3.7 | 成本记录 | pipeline | 每次调用累加 usage；面板可看 | T3.2 |

## 5. M4：截图与自检

| ID | 任务 | 改哪里 | 完成标准 | 依赖 |
| --- | --- | --- | --- | --- |
| T4.1 | Canvas 渲染 | `app/canvas-render.js` | 5 版式与 DOM 视觉一致（叠图差异 <5%） | T1.5 |
| T4.2 | `deck_screenshot` 工具 | `mcp/tools.js` | 返回 PNG data URL；指定页 | T4.1 |
| T4.3 | 工作 agent 自检 | `skills/deck-fill.md` | 改完必须 validate + screenshot | T4.2 |
| T4.4 | 截图回归脚本 | `tools/` | 一次命令渲染全部页并拼图 | T4.1 |

## 6. M5：导出 pptx

| ID | 任务 | 改哪里 | 完成标准 | 依赖 |
| --- | --- | --- | --- | --- |
| T5.1 | vendor pptxgenjs | `bundle/vendor/` | 离线可用；无 CDN | — |
| T5.2 | 版式映射 | `app/export.js` | 5 版式 → 形状/文本框；主题色 | T1.5 |
| T5.3 | 备注与文件名 | export | `addNotes`；文件名清洗 | T5.2 |
| T5.4 | 结构校验 | `test/export.test.js` | 解压断言页数/文本/备注/Content_Types | T5.2 |
| T5.5 | 预览一致性 | 对比 | 同页 DOM 截图与 pptx 导出图差 ≤ 8px | T5.2 |

## 7. M6：Anna 落地与发布

| ID | 任务 | 改哪里 | 完成标准 | 依赖 |
| --- | --- | --- | --- | --- |
| T6.1 | 平台适配 | `app/platform.js` | 探测 Anna 运行时；llm/storage/files 三件套 | T2.1 |
| T6.2 | manifest | `manifest.json` | `required_executas: []`；view 960×640；prompt 写明意图协议 | — |
| T6.3 | Executa（可选） | `mcp/server.js` | `describe/invoke` 可直接发布 | T4.2 |
| T6.4 | dev 跑通 | `anna-app dev` | 生成 + 导出全链路（需 PAT） | T6.1 |
| T6.5 | 发布物料 | `docs/` | logo、3 张截图、tagline、描述 | T6.4 |
| T6.6 | 提审 | 平台 | `submit-review` 通过 | 账号 + Verified |

## 8. 横切任务（贯穿）

| ID | 任务 | 完成标准 |
| --- | --- | --- |
| X1 | 每阶段补测试 | core/pptx/diff/dom/standalone 全绿 |
| X2 | `npm test` 一键跑 | 输出总览 |
| X3 | 文档同步 | 需求变了先改 spec，再改代码 |
| X4 | 截图归档 | `docs/screenshots/` 每阶段一组 |
| X5 | 已知问题表 | `plan.md` §12 保持最新 |

## 9. 自测命令

```bash
node test/core.test.js      # 17
node test/pptx.test.js      # 11
node test/diff.test.js      #  4
node test/dom.test.js       # 22（需 8787 服务）
node test/standalone.test.js#  7

# 看界面
powershell -ExecutionPolicy Bypass -File tools/browser.ps1         # 一次
node tools/ui.mjs shot http://127.0.0.1:8787/ out.png 1600 900 --wait=1500
node tools/ui.mjs eval http://127.0.0.1:8787/ "JSON.stringify(document.querySelector('#stage').getBoundingClientRect())"
```

## 10. 完成定义（DoD）

一个任务算完成，必须同时满足：

1. 功能按 spec 验收条件通过；
2. 相关测试新增或更新且全绿；
3. UI 改动附截图（改前/改后）；
4. 文档（spec / plan / 本清单）同步；
5. commit 信息说明"做了什么 + 为什么"。

## 8. 完成度（v0.0.50）

- M1 本体（schema/session/layouts/pptx 解析）：完成
- M2 UI（看板/单页/大纲/文件树/聊天）：完成
- M3 生成（一步/逐步/取消）：完成
- M4 编辑（就地改字/拖拽排序/块排版/图表/背景）：完成
- M5 导入导出（pptx 读/写、图片、图表）：完成
- M6 平台（MCP/Executa/skills/manifest/Anna 适配）：完成，发布 pending_review
- 后续：文字格式（粗体/字号/颜色）、表格、形状、多选/对齐、PDF、放映
