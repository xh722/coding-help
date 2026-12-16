# 屏幕 Coding 题助手

屏幕 Coding 助手把一次主动触发的屏幕 OCR 结果交给配置的模型 API，返回题意、思路、代码、复杂度和边界条件。它不会持续扫描屏幕，也不会把原始截图、音频或设备信息发送到模型 API。

## 配置

```bash
export CODING_HELP_CODING_URL=https://your-model.example/v1/coding-assistant
export CODING_HELP_CODING_API_KEY=your-api-key
export CODING_HELP_CODING_MODEL=your-coding-model
npm start
```

API key 只放在 `Authorization: Bearer ...` 请求头，不进入 JSON 请求体。模型 endpoint 必须是 `http` 或 `https` URL，不能在 URL 中嵌入用户名和密码。

## 触发和数据流

1. 在 Dashboard 点击 `Recognize & solve`，或使用 `Control+Shift+O` / `Command+Shift+O`。
2. 主进程只捕获主显示器缩略图，并在本机通过 Tesseract 做 OCR。
3. 识别出的文本会先做长度和空白归一化，再发送到 Coding assistant endpoint。
4. Dashboard 展示题意总结、解题步骤、代码、复杂度、边界条件和追问；Overlay 只展示摘要。

没有配置模型 API 时仍可使用屏幕 OCR，但不会生成答案。模型超时、网络失败或返回空内容时，OCR 文本仍保留在 Dashboard，当前请求不会影响音频会话。

## 请求格式

```json
{
  "type": "coding-assistant",
  "source": "screen-ocr",
  "problemText": "Given an array of integers...",
  "language": "javascript",
  "signals": ["input-output", "constraints"],
  "model": "your-coding-model"
}
```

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
- 原始截图、原始音频、麦克风设备标识和 API key 不进入请求体。
- OCR 结果和模型答案通过实时事件展示，不写入历史会话。
- 使用前应确认目标环境、面试规则和模型服务的数据处理政策。
