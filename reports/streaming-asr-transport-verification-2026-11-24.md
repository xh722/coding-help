# 实时分段 ASR 传输验证 — 2026-11-24

## 行为

配置 loopback ASR 后，转写 provider 不再等到会话停止才提交整段音频。默认行为如下：

- 每 5 秒生成一个整数 PCM WAV 窗口；
- 后续窗口携带前一窗口最后 500ms PCM，降低边界吞字概率；
- 请求严格串行，最多保留 3 个待处理窗口；
- 会话 active 时输出累计 `transcript.partial`；
- 停止时等待已排队窗口，并输出一次合并后的 `transcript.final`；
- 英文和中文重叠前后缀均会去重；
- 慢模型、单次响应、累计文本、PCM、超时和停止取消均有固定上限或错误码。

## 聚焦验证

```bash
node --test tests/transcription-http.test.cjs tests/desktop-transcription-http.test.cjs
```

结果：23 项通过。测试覆盖真实 loopback HTTP、WAV 格式、窗口触发、PCM 重叠内容、英文/中文文本去重、请求串行、慢模型背压、配置边界、累计文本上限、暂停恢复、停止取消、超时、重定向拒绝和桌面主进程集成。

## 边界

该实现完成的是实时音频传输和结果合并，不代表语音识别质量已经通过。本机当前仍缺少持久部署的 `faster-whisper` 依赖与模型；真实麦克风、平台系统音频和多样本中文准确率仍需分别验收。
