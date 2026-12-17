# 模型流式回答设计

## 目标

- 为 OpenAI Chat Completions、OpenAI Responses 和 Anthropic Messages 提供统一的增量文本接口。
- Coding 答案和面试教练都能在 Dashboard 中显示生成进度。
- partial 只发送给当前窗口，不写入会话历史；最终结构化结果才作为一次结果事件发布。
- 旧的自定义 JSON endpoint 不被破坏；无法使用流式协议时回退一次性请求。

## 接口

`createModelProvider` 新增 `provider.stream({ messages, system, maxTokens, temperature, signal, onDelta })`，返回与 `complete` 一致的脱敏结果。Provider 负责解析 SSE；非 SSE JSON 响应作为一次 delta 兼容处理。

Coding HTTP provider 暴露 `analyzeStream`，面试 HTTP provider 暴露 `suggestStream`。两者都把模型原始文本片段传给 `onDelta`，最终再解析既有 JSON 响应契约。

## 事件

- `coding-answer.started` / `coding-answer.delta` / `coding-answer.result` / `coding-answer.failed`
- `suggestion.started` / `suggestion.delta` / `suggestion`

增量事件不调用持久化入口。Coding 支持 `coding.cancel`，主进程使用 `AbortController` 取消当前请求；会话停止也会取消正在进行的模型请求。

## 安全与边界

- API key、完整 HTTP 响应、endpoint 和异常堆栈不进入增量事件。
- 单次流式文本有硬上限，超限按固定响应错误处理。
- 请求仍使用 `redirect: error` 和现有超时；Abort 后不发布伪造的最终建议。
- SSE 事件只提取文本 delta，不把工具调用、图片或音频当作已支持能力。
