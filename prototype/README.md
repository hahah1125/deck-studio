# 交互原型（本地，不进平台）

用来验证"对话 + 画布"这套交互。两种模式：

- **演示模式**（默认）：不配 key，用本地模板生成，不花钱，完整交互可走通；
- **真模型模式**：配置任意 OpenAI / Anthropic 兼容端点，走真实生成。

```bash
cd prototype
npm install          # 只有 jsdom（测试用）
node server.js       # http://127.0.0.1:8787/
```

## 接真模型

key 只从环境变量读，不进前端、不进仓库、不落盘。

| 变量 | 说明 | 默认 |
| --- | --- | --- |
| `LLM_API_KEY` | 上游 key | 空 → 演示模式 |
| `LLM_BASE_URL` | 兼容端点 | `https://api.openai.com/v1` |
| `LLM_MODEL` | 模型名 | `gpt-4o-mini` |
| `LLM_PROTOCOL` | `openai` / `anthropic` | 按 base 里是否含 `/anthropic` 判断 |
| `LLM_THINKING` | `off` 时发送 `thinking:{type:"disabled"}` | `off` |
| `PORT` | 端口 | `8787` |

### 本机实测可用的组合

这台机器上 Claude Code 已经配好了 DeepSeek 的 key（在 `~/.claude/settings.json`），
可以直接读出来用，**不要把它复制到任何文件里**：

```powershell
$raw = Get-Content "$env:USERPROFILE\.claude\settings.json" -Raw
$env:LLM_API_KEY  = [regex]::Match($raw, '"ANTHROPIC_AUTH_TOKEN"\s*:\s*"([^"]+)"').Groups[1].Value
$env:LLM_BASE_URL = 'https://api.deepseek.com/v1'
$env:LLM_MODEL    = 'deepseek-v4-pro'
$env:LLM_PROTOCOL = 'openai'
$env:LLM_THINKING = 'off'
$env:PORT         = '8789'
node server.js
```

可用模型：`deepseek-flash`（快）、`deepseek-v4-pro`（稳）。两个都是推理模型，
**开思考时 reasoning token 会吃掉 `max_tokens`**，短调用容易返回空字符串——
所以默认 `LLM_THINKING=off`，实测响应从 3s+ 降到 1.5s，且输出稳定。

### 验收用的 Anthropic 协议

同一把 key 也能走 DeepSeek 的 Anthropic 兼容端点（`https://api.deepseek.com/anthropic`），
把 `LLM_BASE_URL` 指过去、`LLM_PROTOCOL=anthropic` 即可，代理会调 `/v1/messages`。

## 这套交互的核心主张

| 区域 | 负责 | 为什么 |
| --- | --- | --- |
| 左侧轨道 | 结构（缩略图 / 大纲两种视图） | 一眼看到讲几页、怎么排 |
| 中间画布 | 空间、层级、密度 | 双击改字，所见即所得 |
| 右侧对话 | 意图与批量操作 | "第 3 页改成对比表"这类话画布上没地方说 |

三者共享**焦点**：选中某块文字后，右侧占位变成"针对「第 3 页 · 要点」"，此时说"再短一点"**只改这一条**。

## 已经能跑的

- 演示稿库：多份稿、独立保存（localStorage，安娜侧换 `storage.*`）、打开/删除/改名
- 一句话主题 → 6-8 页（演示模板或真模型 JSON）
- 逐页填充有进度；失败退回模板并告知
- 缩略图 / 大纲两种视图；双击改字；演讲备注
- 对话指令：换对比版式 / 精简 / 加一页 / 删一页 / 改标题 / 焦点局部改写
- 每次改动可撤销；三套主题

## 还没做的

1. **大纲闸门**：先生成可编辑大纲、确认后再逐页填内容（现在是直接出成品页）。
2. 导出 `.pptx`（同一份 slide 模型 → pptxgenjs）。
3. 拖拽重排、版本历史。

## 测试

```bash
node test/dom.test.js          # 22 项：列表/生成/大纲/切页/改版式/撤销/焦点/备注/多文档/删除
node test/standalone.test.js   #  7 项：单文件离线打开、无外链、可生成
node test/llm-e2e.test.js      #  6 项：假上游，验证 /api/complete → JSON → 画布
node test/llm-live.test.js     #  8 项：真模型端到端（需要 8789 上跑着配好 key 的服务器）
```

后两个需要对应的服务器在跑：

```powershell
# 离线 mock
node test/mock-upstream.js                                            # 9999
$env:LLM_API_KEY='dummy'; $env:LLM_BASE_URL='http://127.0.0.1:9999/v1'; $env:PORT=8788; node server.js
node test/llm-e2e.test.js
```
