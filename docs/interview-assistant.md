# 面试教练

面试教练接在 `transcript.final` 事件之后，不改变录音、ASR、会话历史和 Overlay 的生命周期。

Dashboard 也支持在 `Interview coach` 卡片中手动粘贴问题。该入口不启动音频，复用同一套本地规则、知识库上下文和模型 provider，并支持流式建议与取消。

## 本地规则

没有配置模型 API 时，`packages/providers/suggestions.cjs` 使用本地规则识别：

- 自我介绍：现在 → 过去 → 未来。
- 动机题：当前动机 → 岗位匹配 → 经历证明。
- 行为题：情境 → 任务 → 行动 → 结果（STAR）。
- 项目题：背景 → 职责 → 关键决策 → 结果。
- 技术题：澄清约束 → 给出方案 → 说明取舍 → 验证边界。
- 开放题：复述问题 → 给出结论 → 补充依据 → 举例验证。

本地规则不访问网络，也不保存原始音频。

## HTTP provider

设置以下环境变量后，主进程会使用 `packages/providers/interview-assistant-http.cjs`；Dashboard 中也可以在 `Interview coach` Profile 单独填写同样的配置：

```bash
export CODING_HELP_ASSISTANT_URL=https://your-model.example/v1/interview-assistant
export CODING_HELP_ASSISTANT_API_KEY=your-api-key
export CODING_HELP_ASSISTANT_MODEL=your-model-name
```

新的拆分变量优先用于 Interview Profile：

```bash
export CODING_HELP_INTERVIEW_URL=https://your-model.example/v1
export CODING_HELP_INTERVIEW_API_KEY=your-api-key
export CODING_HELP_INTERVIEW_MODEL=your-model-name
```

请求使用 `POST`、`application/json`，如果设置了 API key，会发送标准 `Authorization: Bearer ...`：

```json
{
  "type": "interview-assistant",
  "transcript": "How would you design a high-concurrency service?",
  "category": "technical",
  "framework": ["澄清约束", "给出方案", "说明取舍", "验证边界"],
  "language": "en",
  "model": "your-model-name",
  "knowledgeContext": "[project-notes.md]\n曾负责高并发服务的限流设计。"
}
```

响应可以直接返回对象，也可以放在 `output` 字段中。最小响应格式如下：

```json
{
  "text": "先澄清吞吐、延迟和一致性约束，再说明方案与取舍。",
  "followUps": ["瓶颈和故障时怎么处理？"]
}
```

也兼容常见模型返回的 `suggestion`、`output_text` 或 `choices[0].message.content` 文本字段。API 超时、网络失败或返回空文本时自动回退到本地规则，并在 Dashboard/Overlay 标记“Model unavailable; local coaching used.”；主动点击 `Stop` 会显示“Coaching stopped.”，provider 硬失败会显示“Coaching suggestion unavailable.”，不阻塞录音和会话停止。

## 隐私边界

- 面试教练 provider 只接收文本；如果用户另外启用远程转写，原始音频会由独立的远程转写 provider 发送到其配置 endpoint。
- 配置远程 provider 后，只发送 transcript 和结构化题型上下文。
- 本地知识库启用时，只附带当前转写命中的有界片段；没有命中或关闭开关时不发送 `knowledgeContext`。
- 知识库导入文件的绝对路径、未选择文件、完整原文和 API key 不进入请求体。
- 原始音频、设备标识、截图和 API key 不放入请求体。
- Dashboard 会明确显示 transcript 将发送到配置的模型 API。
- `transcript.partial` 不请求模型，只有 `transcript.final` 触发一次建议。
