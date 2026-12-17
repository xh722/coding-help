# 多协议模型层 v2 设计

## 背景

当前应用已经支持 OpenAI-compatible Chat Completions 的连接测试，但面试教练、Coding 助手和连接测试仍然分别维护 HTTP 细节。参考项目把模型协议、健康检查和回答解析放在独立边界中；本轮只借鉴这个架构思路，独立实现协议适配，不复制参考仓库代码或资源。

## 目标

- 用一个模型 provider 同时承载连接测试和文本回答请求。
- 支持 `OpenAI Chat Completions`、`OpenAI Responses`、`Anthropic Messages` 三种协议。
- 保持现有 `/v1` 和 `/chat/completions` 配置兼容。
- 让用户仍只需要填写 endpoint、API key 和 model；协议默认自动识别，也允许显式选择。
- 保证 API key、响应正文和供应商错误不会进入 IPC 错误、会话事件、历史备份或渲染层。

## 非目标

- 本轮不实现工具调用、图片输入、音频输入协议适配或知识库检索；流式输出由后续独立设计实现。
- 本轮不删除现有自定义 JSON endpoint 兼容路径；无法识别协议的旧 endpoint 继续由现有 legacy provider 处理，但连接测试会明确提示协议不支持。
- 不复制参考项目的代码、提示词、素材或页面文案。

## 协议识别与 URL

设置字段 `protocol` 允许：

- `auto`：`/messages` 推断为 Anthropic，`/responses` 推断为 OpenAI Responses，其他 `/v1` 或 `/chat/completions` 推断为 OpenAI Chat。
- `openai-chat`：`/v1` 追加 `/chat/completions`，直接 `/chat/completions` 保持不变。
- `openai-responses`：`/v1` 追加 `/responses`，直接 `/responses` 保持不变。
- `anthropic-messages`：`/v1` 追加 `/messages`，直接 `/messages` 保持不变。

显式协议遇到不匹配的自定义路径时返回 `MODEL_ENDPOINT_INVALID`，不猜测或发送请求。所有请求只允许 HTTP/HTTPS、拒绝 URL 内嵌凭据，并设置 `redirect: error` 和有界超时。

## 请求契约

模型 provider 暴露：

```js
createModelProvider({ endpoint, apiKey, model, protocol, fetchImpl, timeoutMs })
```

实例提供：

- `kind`：固定为 `model-provider`。
- `protocol`：解析后的协议名。
- `capabilities`：当前声明 `chat: true`，`streaming: true`，`vision: false`，`audio: false`。
- `testConnection()`：发送最小探测请求，返回稳定、脱敏的状态码。
- `complete({ messages, system, maxTokens, temperature, signal })`：发送一次文本回答请求，只返回 `{ ok, text, protocol, model }` 或固定错误。

OpenAI Chat 使用 `messages`、`max_tokens`；OpenAI Responses 使用 `input`、`max_output_tokens`；Anthropic 使用 `messages`、`max_tokens`、`anthropic-version` 和 `x-api-key`。解析器只提取文本，不返回完整供应商响应。

## 设置与 IPC

- 设置文件继续原子写入，旧文件缺少 `protocol` 时默认 `auto`。
- `publicModelSettings` 返回 `protocol`，不返回 API key。
- `settings.test-model` 和 `settings.save-model` 接受可选 `protocol`。
- 空 API key 只允许在主进程内复用已保存的 key；渲染层永远不回填。

## 迁移策略

- `createHttpInterviewAssistant` 和 `createHttpCodingAssistant` 优先使用可识别的模型 provider。
- 无法识别的旧 endpoint 继续沿用原有 JSON 请求契约，避免破坏现有环境变量用户。
- 远程音频转写本轮只保持 OpenAI-compatible 旧路径；Anthropic 和 Responses 的音频能力明确不宣称支持。

## 验收标准

- 三种协议分别覆盖 URL 解析、请求头、请求体、成功响应和错误脱敏测试。
- 旧的 OpenAI-compatible provider、legacy endpoint、保存/清除设置和所有现有测试保持通过。
- Dashboard 能选择协议，连接测试显示解析后的协议，不显示密钥或响应正文。
- 文档说明协议限制、自动识别规则和后续流式能力路线。
