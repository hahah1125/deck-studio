# Deck Studio

一句话生成 PPT，在对话里逐页改稿，块级排版，最后导出**真正的 .pptx** 的 Anna App。

- 载体：Anna（staging）平台 + 本地开发服务器
- 形态：`schema 4` 的 bundle-only App（无必需 Executa）
- 差异点：**AI 只给内容/数据，渲染与导出由本体负责**——文字、图片、图表、背景都走同一条写路径

## 交付信息

| 项 | 值 |
| --- | --- |
| GitHub | <https://github.com/hahah1125/deck-studio> |
| App name / slug | **Deck Studio** / `deck-studio` |
| Anna app id | `319`（`@hahah/deck-studio`） |
| 发布状态 | `pending_review`，钉在 **v0.1.1**（app 内部版本 `0.1.1`） |
| 源码 tag | `v0.0.50`（历史 tag 从 `v0.0.1` 起） |
| 已知阻塞 | staging 的 App LLM 默认模型 `xiaomi/mimo-v2.5` 在 OpenRouter 下架 → `anna.llm` 返回 500，审核/线上生成不可用（平台侧配置） |
| 发布清单 | [`docs/release.md`](docs/release.md) |
| Anna 测试方法 | [`docs/anna-testing.md`](docs/anna-testing.md) |

## 现在能做什么

| 能力 | 说明 |
| --- | --- |
| 一句话生成 | 8 页，每页 5~8 条要点、每条 55~82 字（真 DeepSeek 实测） |
| 逐页改稿 | 对话 / 本地路由 / 手改；双击改字，`Ctrl+Z` 事务级撤销 |
| 块级排版 | 文本 / 图片 / 分隔线 / **图表**；拖动、缩放、删除、右键菜单 |
| 图片 | 本地导入、素材、背景（导入/搜索/清除/全篇应用）、裁切/拉伸/适应 |
| 图表 | 柱状/折线（2~12 组），DOM/SVG/Canvas/pptx 四处一致，**导出为原生 chart** |
| 主题 | 商务 / 极简 / 暖色 |
| 版本 | 手动检查点（最多 5 个），工程内 `versions/*.json`，可恢复 |
| 视觉自检 | 多模态模型看截图，报溢出/重叠（V4.1-Flash） |
| 导入导出 | 导入 pptx 只导文字；导出真 .pptx（可在 WPS/PowerPoint 继续编辑） |
| 联网 | 网页搜索（Bing）、图片搜索（Bing → Openverse → Wikimedia）、URL 抓取；Anna 内走宿主 nna.web |

## 本地运行

```powershell
cd deck-studio
$env:LLM_API_KEY="你的 key"; $env:LLM_BASE_URL="https://api.deepseek.com/v1"; $env:LLM_MODEL="deepseek-flash"
node tools/serve.mjs        # http://127.0.0.1:8790
```

无模型时用演示数据：直接打开 `http://127.0.0.1:8790/?fresh=1`。

## Anna 本地 harness

```powershell
powershell -ExecutionPolicy Bypass -NoExit -Command "& 'E:\安卓app开发\anna\env-anna.ps1'"
cd deck-studio
uv tool install anna-app-runtime-local==0.2.0a39   # 只需一次
anna-app dev --storage aps --port 5180             # 真模型 + 真 APS
```

浏览器开 <http://localhost:5180>。细节与已知坑见 [`docs/anna-testing.md`](docs/anna-testing.md)。

## 架构

```
bundle/core/   本体：schema 约束、session 操作/撤销、layouts 几何、blocks 块模型、chart、render-html/svg、pptx 解析
bundle/app/    UI + 平台适配：main / board / rail / chat-tools / tools（共享工具）/ agent / vision / export / platform
mcp/           平台侧工具（29 个 deck_*），同时说 MCP 与 Anna Executa 两种协议
skills/        技能：deck-generate（一步生成）、deck-outline、deck-fill、deck-import
manifest.json  schema 4：bundle-only + system_prompt_addendum（含一步生成）
```

原则：**模型只能调工具改稿**，工具入口做校验；人和 AI 走同一条写路径（`applyOp(actor)`）。
agent loop 与对话层共用 `bundle/app/tools.js` 的 18 个工具与同一个执行器。

## 测试

```powershell
npm test                          # 20 组单测 + 密钥扫描
node tools/check-secrets.mjs      # 发布前密钥检查
```

端到端（需先起 8790 + mock LLM + 无头浏览器）：

```powershell
node tools/mock-upstream.js                          # 9999
node tools/serve.mjs                                 # 8790
powershell -ExecutionPolicy Bypass -File tools/browser.ps1
node tools/e2e-gen.mjs ...                           # 34 套，见 tools/e2e-*.mjs
node tools/e2e-anna-harness.mjs                      # 需要 5180 harness
```

## 文档

| 文件 | 说明 |
| --- | --- |
| [`docs/architecture.md`](docs/architecture.md) | 架构图、四层边界、时序、失败降级 |
| [`docs/product-spec.md`](docs/product-spec.md) | 用户故事 + 带验收的功能需求 |
| [`docs/release.md`](docs/release.md) | 发布物料、文案、命令、当前状态 |
| [`docs/anna-testing.md`](docs/anna-testing.md) | 四层测试法 + Anna 专项清单 |
| [`docs/interaction-design.md`](docs/interaction-design.md) | 交互设计（含最新手势） |
| [`docs/dev-tasks.md`](docs/dev-tasks.md) | 开发任务与里程碑 |
| [`CHANGELOG.md`](CHANGELOG.md) | 每个版本的变更（v0.0.1 → 当前） |

## 安全

- 仓库不含任何 key；本地从环境变量读，测试从 `~/.claude/settings.json` 运行时读
- Anna PAT 存在 `anna\.home`（仓库外）
- `npm run check-secrets` 扫描 git 跟踪文本 + `bundle/`，并入 `npm test`
