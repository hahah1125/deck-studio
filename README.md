# Deck Studio

用一句话主题生成 PPT，在对话里逐页改稿，最终导出**真正的 .pptx** 的 Anna App。

- 载体：Anna staging 平台（AI agent + 沙箱窗口）
- 形态：`schema 4` 的 bundle-only App（无必需 Executa，装完即用）
- 差异点：**对话式改稿**——聊天里说"第 3 页改成对比表"，agent 通过 `update_app_view`
  把意图推给窗口，窗口只重算那一页

## 交付信息

> 发布后回填，评审按这里核对线上产物与源码是否一致。

| 项 | 值 |
| --- | --- |
| App name | **Deck Studio** |
| slug | `deck-studio` |
| 线上版本 | `0.1.0`（待发布；`anna-app apps publish --dry-run` 已验证到"只差 PAT"） |
| git tag | `v0.1.0`（发布时打） |
| 开发者 handle | 待回填（登录后 `anna-app account` 设置） |
| 平台地址 | 待回填 `https://staging.anna.partners/apps/@<handle>/deck-studio` |
| 发布清单 | [`docs/release.md`](docs/release.md)：物料、文案、命令、自检 |

## 交付物

| 文件 | 说明 |
| --- | --- |
| [`docs/plan.md`](docs/plan.md) | **总计划**：定位、交互规范、里程碑、自测体系、已知问题 |
| [`docs/architecture.md`](docs/architecture.md) | **架构图**：四层边界、请求时序、宿主适配、失败降级 |
| [`docs/product-spec.md`](docs/product-spec.md) | **产品需求清单（工程版）**：10 条用户故事 + 50 条带验收的功能需求 |
| [`docs/dev-tasks.md`](docs/dev-tasks.md) | **开发清单**：M1–M6 共 40 个任务，标注改哪里、什么算完成 |
| [`docs/deck-studio.html`](docs/deck-studio.html) | **单文件可运行原型**，双击即开，离线可用（演示数据） |
| [`docs/interaction-design.md`](docs/interaction-design.md) | 交互设计说明：三段式、焦点绑定、入口在对话里 |
| `prototype/` | 开发版原型：带本地代理，可用自己的 key 接真模型 |
| `bundle/` | Anna App 的静态 SPA（M2 落地） |

## 自测工具

```bash
# 常驻无头浏览器（需较高权限），之后可反复截图
powershell -ExecutionPolicy Bypass -File tools/browser.ps1

node tools/ui.mjs shot http://127.0.0.1:8787/ out.png 1600 900 --wait=1500
node tools/ui.mjs eval http://127.0.0.1:8787/ "JSON.stringify(document.querySelector('#stage').getBoundingClientRect())"
node tools/ui.mjs dom  http://127.0.0.1:8787/
```

## 本地运行

前置：Node 22+、`uv`、`anna-app` CLI。本工作区的现成环境见 `../anna/README.md`。

```bash
anna-app validate --strict      # 提交前必跑
anna-app dev --no-llm           # 离线 harness，不需要账号
anna-app dev                    # 真模型，需要先 anna-app login
```

## 架构：本体 / 工具 / 技能

行为不写在应用里，而是分成四层——**确定性的归本体，不确定性的归 agent**：

```
bundle/core/  本体：文档状态 + 合法操作 + 不变量（纯函数，不碰 LLM）
             schema.js 约束、session.js 操作与撤销、store.js 会话
mcp/         工具：把本体的操作暴露成带 schema 的 MCP 工具
             server.js 同时说 MCP 与 Anna Executa 两种协议
skills/      技能：SKILL.md 流程知识（先大纲、后内容、再自查），改流程不改代码
bundle/      UI：本体的一个视图；人和 AI 走同一条写路径（后续接入）
```

为什么这样分层：之前把提示词和指令解析写死在 `app.js` 里，加一种改法就要改代码、测代码，模型还能返回任意结构把文档写坏。现在**模型只能调工具**，工具入口做校验，越界直接被拒（`too_long` / `too_many` / `not_found`），撤销靠操作日志而不是整份快照。

工具集：`deck_create` `deck_set_outline` `deck_fill_page` `deck_update_block` `deck_insert_page` `deck_delete_page` `deck_reorder` `deck_set_theme` `deck_validate` `deck_undo` `deck_redo` `deck_get` `deck_get_page` `deck_diff` `deck_list` `pptx_read` `deck_import_pptx`。

**变更感知（像 git）**：每个操作记 `seq / actor(user|agent) / type / diff{before,after}`；`deck_get` 给 `seq`，`deck_diff(sinceSeq)` 只回答"之后发生了什么"。工作 agent 动工前必须先 diff，否则会覆盖用户的手改。

**读取能力**（agent 能读自己的产物，也能读成品文件）：

- `deck_get` / `deck_get_page`：逐页读当前文档的结构化内容；
- `pptx_read({path, from, to})`：解析磁盘上的真实 `.pptx`（自带同步 ZIP 读取器，只用 `node:zlib`），返回逐页标题/段落/备注，支持分段读；
- `deck_import_pptx({path})`：把 `.pptx` 读进本体，转成可继续编辑的页面（只导文字，超限截断并报告数量）。

```bash
npm test                      # core 17 项 + pptx 11 项
node scripts/agent-demo.js    # 模拟 agent 只用工具做出 6 页珠海航展
```

## 图片与版权

- 导入/抓取的图片会记录**来源**；网络图片在图位 `title` 与文件树里标「网络图」，鼠标悬停可见来源链接
- `deck_fetch_image` 的返回里带 `notice`：**请确认你有权使用（版权/授权）**
- 抓图有硬限制：只允许公网 http/https（挡内网 SSRF）、≤90KB、非图片拒绝
- 商用/公开发布前，请自行确认图片授权；本工具不提供版权审查


1. **生成模式由用户决定**：默认「一步生成」，可切「一步步来」（大纲闸门 → 逐页 → 风格）。
2. **左栏大纲固定置顶**：大纲常驻在左栏最上方、始终可见，与下方页面缩略图在视觉上区分开（不强调高亮）。

## 设计要点

1. **按 PowerPoint 的层级建模**：演示稿库 → 演示稿 → 母版/主题 → 版式（5 种枚举）→ 页面 → 演讲备注。
   多份稿各自独立保存，换主题只改 `deck.theme`，模型永远不碰颜色字号。
2. **状态机 + 幂等步骤**：`outline → pages → render → export`，每步结果落 `storage`，
   失败只回退当前步；改一页不动其余页。
3. **受约束的版式 DSL**：LLM 只输出结构化页面描述（版式枚举 + 语义字段），
   不输出自由 HTML/CSS，也不输出可执行代码——保证风格不漂移、导出可保真。
4. **双渲染**：同一份 DSL 同时喂给 DOM 预览与 pptx 生成器，避免"预览好看、导出变形"。
5. **成本控制**：`maxTokens` 显式给小值；配图默认关闭（16 CU/张）；
   每步记录 `_meta.quotaConsumed`。

## 目录

```
manifest.json            # App 清单（schema 4）
app.json                 # 商店 listing 元数据
bundle/core/             # 本体：schema / session / store（无 DOM、无网络）
mcp/                     # 工具层 + stdio 服务（MCP & Executa 双协议）
skills/                  # 流程技能（deck-outline / deck-fill）
scripts/agent-demo.js    # 只用工具驱动一份 deck 的演示
test/core.test.js        # 本体与协议测试
bundle/                  # 静态 SPA（iframe 内运行；待接 core）
docs/                    # 交付物：单文件原型 + 交互设计说明
prototype/               # 旧的单文件原型（本地代理 + jsdom 测试）
executas/deck-studio/    # 脚手架自带的本地插件（占位，当前未纳入 manifest）
```

## 进度

- [x] M1 版式几何（`bundle/core/layouts.js`）+ HTML 渲染（9 项测试）
- [x] M2 看板 UI 接 core：选中、就地编辑、拖拽排序、复制/删除、三档缩放（smoke 10 + edit 9）
- [x] M3 生成管线：大纲 → 逐页填充，一步/逐步两种模式，可取消（pipeline 10 + gen 6 + step 6）
- [x] M4 渲染与截图：SVG / Canvas PNG / `deck_screenshot` / 溢出检测（render 7 + tool 3 + png 9）
- [x] M4b 导入 `.pptx`（只导文字，带截断提示）（pptx 11 + import 5）
- [x] M5 导出 `.pptx`：同一份几何、备注、图位空框（export 5 + export e2e 6）
- [x] M6 接入 Anna：平台适配层 + 意图通道 + manifest 清理（platform 5 + intent 8 + harness 实机验证）
- [ ] M7 发布到 Anna staging（**只差账号 PAT 与提审**，见 [docs/release.md](docs/release.md)）

完整需求与验收见 [docs/product-spec.md](docs/product-spec.md)，任务拆解见 [docs/dev-tasks.md](docs/dev-tasks.md)。

## 当前状态（v0.0.11）

| 项 | 值 |
| --- | --- |
| 测试 | 单元 71 + 端到端 65 = **136** |
| 真模型 | DeepSeek **flash**（默认），8 页 / 1 次大纲 + 8 次单页；也支持 `deepseek-v4-pro`（`LLM_MODEL` 切换） |
| 宿主 | Anna harness 内 `platform=anna`，写入走 `anna.storage`（RPC 日志可查） |
| 导出 | 6 页 / 85KB，坐标与 `layouts.js` 一致（误差 ≤2 EMU） |
| 发布 | `anna-app validate --strict` 通过；`apps publish --dry-run` 仅剩 `no PAT` |

## 安全 / 密钥

- 本仓库**不存任何 key**：本地开发从环境变量读（`LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL`），
  测试脚本从 `~/.claude/settings.json` 临时读取，不会写进文件。
- Anna 的 PAT 存在 `anna\.home`（仓库外），`anna-app login` 生成，不会进 git。
- 发布前跑一遍：`npm run check-secrets`（已并入 `npm test`）
  - 扫描 git 跟踪的文本 + `bundle/`（会随发布上传的那部分）
  - 识别 `sk-…`、`sk-ant-…`、`Bearer …`、私钥块、明文 `api_key = "…"`
  - 历史里只出现过注释占位符 `sk-...`，没有真实密钥
- 如果曾经把 key 贴进任何文件：先删文件、再**轮换 key**，然后 `git filter-repo` 清历史。
