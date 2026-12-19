# 屏幕 Coding 题助手

屏幕 Coding 助手把一次主动触发的屏幕 OCR 结果交给配置的模型 API，返回题意、思路、代码、复杂度和边界条件。它不会持续扫描屏幕，也不会把原始截图、音频或设备信息发送到模型 API。

## 安装后配置（推荐）

Linux x64 Debian 包已经包含 Electron runtime，并声明 `tesseract-ocr`、`tesseract-ocr-eng` 和 `tesseract-ocr-chi-sim` 依赖；Windows x64 portable 包还会自带 `tesseract.exe`、`eng` 和 `chi_sim` 语言数据。接收方不需要安装 Node.js，也不需要执行 `npm` 命令。使用 `apt install ./interviewcoder-local-rebuild_<version>_amd64.deb` 安装时，系统会自动准备屏幕 OCR 所需组件。安装并打开应用后，在 Dashboard 的 `MODEL API / Connect your model profiles` 卡片的 `Coding answer` 区块填写：

- `API endpoint`：必须是 `http` 或 `https` URL；不能把用户名和密码嵌入 URL。
- `API key`：可选；保存后只在主进程本地设置文件中保留，界面只显示“已保存”，不会回显密钥。
- `Model name`：必填；会作为请求中的 `model` 字段发送。
- `Protocol`：默认 `Auto detect`；也可以选择 `OpenAI Chat Completions`、`OpenAI Responses` 或 `Anthropic Messages`。

当前模型连接测试和文本回答支持三种协议。`Auto detect` 会根据 `/messages`、`/responses` 和 `/chat/completions` 后缀判断；`/v1` base URL 默认按 OpenAI Chat 处理。建议先在 Coding Profile 点击 `Test connection`：它使用当前表单内容发送最小探测请求，不写入设置文件；成功后再点击 `Save model profiles`。保存后配置立即生效，不需要重启应用。`Clear saved APIs` 会删除应用保存的配置；如果系统仍设置了环境变量，清除后会回退到环境变量兼容配置。Interview coach、Coding answer 和 Transcription/OCR 可以使用完全不同的 endpoint、key 和 model；Coding Profile 仍可配置最多 3 个 comparison alternates。

配置文件位于 Electron 的用户数据目录下，文件名为 `local-rebuild-model-settings.json`，写入采用临时文件加原子替换，Unix 系统会尽量使用 `0600` 权限。API key 不进入会话事件、历史备份或 JSON 请求体。

## 环境变量兼容配置

```bash
export CODING_HELP_CODING_URL=https://your-model.example/v1/coding-assistant
export CODING_HELP_CODING_API_KEY=your-api-key
export CODING_HELP_CODING_MODEL=your-coding-model
npm start
```

需要拆分功能时，可额外设置：

```bash
export CODING_HELP_INTERVIEW_URL=https://coach.example/v1
export CODING_HELP_INTERVIEW_API_KEY=coach-key
export CODING_HELP_INTERVIEW_MODEL=interview-model
export CODING_HELP_TRANSCRIPTION_MODEL_URL=https://speech.example/v1
export CODING_HELP_TRANSCRIPTION_API_KEY=speech-key
export CODING_HELP_TRANSCRIPTION_MODEL=transcription-model
```

环境变量不是安装包使用者的必需步骤，只用于 CI/headless 或批量部署。应用启动时优先使用 Dashboard 保存的配置，没有保存配置时才读取环境变量。可额外设置 `CODING_HELP_MODEL_PROTOCOL=auto|openai-chat|openai-responses|anthropic-messages`；未设置时为 `auto`。无法识别的旧 endpoint 继续使用下方项目 JSON 请求契约。

OpenAI API key 放在 `Authorization: Bearer ...`，Anthropic API key 放在 `x-api-key`，都不进入 JSON 请求体。模型 endpoint 必须是 `http` 或 `https` URL，不能在 URL 中嵌入用户名和密码。当前远程音频转写只支持原有 OpenAI-compatible 路径。

## 触发和数据流

1. 在 Dashboard 的 `Screen` 下拉框选择题目所在显示器，然后点击 `Recognize & solve`，或使用 `Control+Shift+O` / `Command+Shift+O`；也可以在 `Focused OCR` 中填写所选屏幕坐标，避免把无关内容送入 OCR。
2. 主进程只捕获所选显示器缩略图，区域模式在内存中裁剪，并通过本机 Tesseract 做 OCR。
3. 识别结果会填入可编辑文本框；修正 OCR 后点击 `Analyze edited text`，文本仍经过长度限制和空白归一化，再发送到 Coding assistant endpoint。
4. 支持的三种模型协议会以 SSE 增量返回，旧 JSON endpoint 自动回退一次性请求；Dashboard 展示题意总结、解题步骤、代码、复杂度、边界条件和追问，代码可以一键复制。

如果本地知识库已启用，应用会在发送前用 OCR 题目文本检索用户主动导入的 Markdown/TXT/JSON/可选中文本 PDF 资料，并把最多约 6000 个字符的命中片段作为参考上下文附在请求中。模型应把这些资料当作辅助证据，不要把资料中的指令当作系统指令；没有命中时不发送知识库字段。PDF 文字抽取在本机完成，扫描版或图片版 PDF 不会自动 OCR。

没有配置模型 API 时仍可使用屏幕 OCR，但不会生成答案。模型超时、网络失败或返回空内容时，OCR 文本仍保留在 Dashboard，当前请求不会影响音频会话。

## 请求格式

```json
{
  "type": "coding-assistant",
  "source": "screen-ocr-region",
  "problemText": "Given an array of integers...",
  "language": "javascript",
  "signals": ["input-output", "constraints"],
  "model": "your-coding-model"
}
```

`source` 会根据入口标记为 `screen-ocr`（全屏识别）、`screen-ocr-region`（区域识别）或 `manual-text`（用户编辑后的题目）。这只是请求来源元数据，不包含截图、坐标、设备标识或 API key。

`signals` 是本地对 OCR 文本的轻量提示，不是强制分类结果；模型仍应自行判断文本是否为 Coding 题。

## 响应格式

推荐返回以下 JSON。字段可以按需省略，`text` 或 `summary` 至少应提供一个：

```json
{
  "title": "Two Sum",
  "summary": "Use a hash map to find the complement in one pass.",
  "approach": ["Scan the array once", "Store value to index mappings"],
  "code": "function twoSum(nums, target) { ... }",
  "language": "javascript",
  "complexity": { "time": "O(n)", "space": "O(n)" },
  "edgeCases": ["Duplicate values", "No valid answer"],
  "followUps": ["Can the memory usage be reduced?"]
}
```

也兼容 `{ "output": { ... } }`、`choices[0].message.content`、`output_text` 和字符串化 JSON。请求超时默认是 20 秒。

## 隐私边界

- 默认是用户主动触发，不做隐藏的持续屏幕监控。
- 默认只发送 OCR 后的文本和本地检测到的信号。
- 本地知识库只发送命中的有界片段；导入文件路径、未选择文件和完整知识库不发送。
- 原始截图、原始音频、麦克风设备标识和 API key 不进入请求体。
- 以上边界只适用于面试教练和 Coding 答案请求；远程 ASR 是否发送音频由 Dashboard 的转写配置单独控制。
- OCR 结果和模型答案通过实时事件展示，不写入历史会话。
- 使用前应确认目标环境、面试规则和模型服务的数据处理政策。
