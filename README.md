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
| App name | Deck Studio（待确认） |
| slug | `deck-studio` |
| 线上版本 | `0.1.0`（未发布） |
| git tag | `v0.1.0`（未打） |
| 开发者 handle | 待回填 |
| 平台地址 | 待回填 `https://staging.anna.partners/apps/@<handle>/deck-studio` |

## 交付物

| 文件 | 说明 |
| --- | --- |
| [`docs/deck-studio.html`](docs/deck-studio.html) | **单文件可运行原型**，双击即开，离线可用（演示数据） |
| [`docs/interaction-design.md`](docs/interaction-design.md) | **交互设计说明**：为什么三段式、焦点绑定、入口为什么在对话里、与平台的映射 |
| `prototype/` | 开发版原型：带本地代理，可用自己的 key 接真模型 |
| `bundle/` | Anna App 的静态 SPA（M1 落地） |

## 本地运行

前置：Node 22+、`uv`、`anna-app` CLI。本工作区的现成环境见 `../anna/README.md`。

```bash
anna-app validate --strict      # 提交前必跑
anna-app dev --no-llm           # 离线 harness，不需要账号
anna-app dev                    # 真模型，需要先 anna-app login
```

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
bundle/                  # 静态 SPA（iframe 内运行）
  index.html
  app.js
  styles.css
docs/                    # 交付物：单文件原型 + 交互设计说明
  deck-studio.html
  interaction-design.md
prototype/               # 开发版原型（本地代理 + jsdom 测试）
executas/deck-studio/    # 脚手架自带的本地插件（占位，当前未纳入 manifest）
```

## 进度

- [x] M0 交互原型：三段式布局、焦点绑定、对话指令、撤销
- [x] M0 多文档：演示稿库、每份独立保存、大纲视图、演讲备注（22 项测试）
- [x] M0 交付物：单文件 HTML + 交互设计文档（离线 7 项测试）
- [x] M0.5 真模型打通：DeepSeek OpenAI 兼容端点，7 页 / 7 秒 / 1 次调用（8 项测试）
- [ ] M1 垂直切片：大纲闸门 → 导出 .pptx
- [ ] M2 对话改稿（`entry_payload` 链路，需真模型）
- [ ] M3 主题/版式打磨、额度面板、错误重试
- [ ] M4 发布到 Anna staging
