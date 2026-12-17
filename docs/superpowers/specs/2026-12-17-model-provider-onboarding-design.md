# Model Provider Onboarding Design

## Goal

让安装后的用户只填写 Endpoint、API Key 和 Model，就能在不保存配置的情况下测试模型连接，并在保存后立即驱动已有的 Coding、面试教练和远程转写能力。

## Scope

本阶段只实现 OpenAI-compatible Chat Completions 的连接测试基础层，不下载模型，不接入离线推理，不改变现有会话和音频数据边界。

## User Flow

1. 用户打开 `Connect your model` 卡片。
2. 输入 Endpoint、API Key 和 Model。
3. 点击 `Test connection`。
4. 客户端发送最小 JSON 请求，不保存配置，不显示响应正文。
5. UI 显示成功、鉴权失败、Endpoint 不存在、限流、超时或服务不可用等固定状态。
6. 用户点击 `Save model API` 后，配置原子写入本机用户目录，已有 Provider 立即重建。

## Provider Contract

`packages/providers/model-provider.cjs` 提供：

- `createModelProvider({ endpoint, apiKey, model, fetchImpl, timeoutMs })`。
- `provider.kind` 固定为 `openai-compatible`。
- `provider.capabilities` 声明 `chat`、`vision`、`audio` 和 `streaming`，当前只保证 `chat`。
- `provider.testConnection()` 返回不含 API Key、响应正文和完整敏感 URL 的固定结果。
- Endpoint 仅允许 HTTP/HTTPS，禁止 URL 内嵌用户名、密码和不安全重定向。

## Error Contract

固定错误码：

- `MODEL_CONNECTION_OK`
- `MODEL_ENDPOINT_INVALID`
- `MODEL_REQUIRED`
- `MODEL_AUTH_FAILED`
- `MODEL_ENDPOINT_NOT_FOUND`
- `MODEL_RATE_LIMITED`
- `MODEL_TIMEOUT`
- `MODEL_PROVIDER_UNAVAILABLE`
- `MODEL_RESPONSE_INVALID`

错误消息只描述可行动作，不回显服务商响应正文、Authorization、API Key 或本地路径。

## Security Constraints

- Test connection 不写入设置文件。
- API Key 只进入请求头，不进入事件、历史、备份或渲染层回显。
- 请求体使用固定最小提示词和 `max_tokens: 1`，不发送屏幕截图和历史会话。
- 请求使用 `redirect: error` 和有界超时。
- 保存后的配置继续使用现有原子写入和 `0600` 权限策略。

## Acceptance Criteria

- 单元测试覆盖 Endpoint 解析、成功、鉴权失败、404、429、超时、非 JSON 响应和密钥脱敏。
- IPC 测试证明 `settings.test-model` 不写配置，`settings.save-model` 仍然原子保存。
- Dashboard 同时提供测试和保存按钮，测试状态可读且可重试。
- 现有 Coding、音频、OCR、历史和 Electron smoke 测试保持通过。
