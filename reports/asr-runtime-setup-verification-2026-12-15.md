# ASR runtime setup 验证 — 2026-12-15

## 本轮实现

- 新增 `npm run asr:setup`，默认只检查当前 Python 环境。
- 只有显式传入 `--install` 才创建 `.runtime/asr-venv` 并安装锁定的 `faster-whisper==1.2.1`。
- 只有显式传入 `--allow-model-download` 才允许命名模型下载；下载缓存目录贯通预检和服务启动命令。
- 服务仍只绑定 `127.0.0.1`；本地模型路径即使带下载开关也保持 `local_files_only`。
- 安装失败、预检失败和子进程 stderr 均映射为固定状态，不回显路径或原始错误正文。

## 验证证据

```text
python3 -m unittest discover -s tests -p '*_test.py'  -> 61 passed
npm test                                               -> 206 passed
npm run check                                          -> 80 JavaScript files
repo docs freshness                                    -> 72 docs, 0 broken refs
git diff --check                                       -> passed
Linux bundle                                           -> 113 files, SHA-256 manifest matches
Debian package                                         -> 0.1.0 amd64, package contents verified
```

本轮在本机显式安装了 `faster-whisper==1.2.1`，并使用本地 `faster-whisper-tiny` snapshot 完成离线加载：

```text
npm run asr:setup -- --model <local-snapshot> --json
code: ASR_SETUP_READY

python3 tools/asr_runtime_preflight.py --model <local-snapshot> --download-root .runtime/models --json
code: ASR_READY
```

真实运行时证据（输出已脱敏，不包含转写原文或模型正文）：

```text
asr:doctor --audio asr-sample.wav --repeat 2
model source: local, faster-whisper: 1.2.1, load: 167.20 ms
audio: 14,250.69 ms, language: zh, transcript chars: 34
inference avg/min/p95: 601.17/592.64/609.70 ms, peak RSS: 331.11 MB

asr:smoke --audio asr-sample.wav
/healthz: 200, /transcribe: 200, language: zh, transcript chars: 36

asr:smoke (generated silence)
/healthz: 200, /transcribe: 200, language: en, transcript chars: 0

asr:stability --iterations 5
health: initial/final 200/200, transcribe: 5/5, failures: 0
latency mean/min/p95: 193.83/181.10/229.13 ms, peak RSS: 341.62 MB
cleanup exit code: 0, terminated: true
```

无模型环境的行为也经过实际 CLI 检查：

```text
npm run asr:setup -- --model /tmp/coding-help-missing-model --json
exit code: 2
code: ASR_MODEL_MISSING
```

## Base 模型与桌面启动器

本轮又使用用户授权的 `faster-whisper-base` 本地目录完成验证；模型文件保存在被 `.gitignore` 忽略的 `.runtime/models/manual-base`，没有进入仓库：

```text
base preflight: ASR_READY
base doctor: language zh, transcript chars 38
base doctor: load 239.95 ms, inference avg/min/p95 983.92/942.64/1025.20 ms, peak RSS 363.10 MB
base loopback smoke: /healthz 200, /transcribe 200, language zh, transcript chars 38
base stability: 5/5 transcriptions, failures 0, cleanup exit code 0
```

新增 `npm run start:asr -- --model /absolute/path/to/model` 启动器，自动选择 `.runtime/asr-venv`、配置 loopback URL 和 JSON argv。应用级 supervisor 已真实启动 base 服务并返回 `ready`，通过同一 HTTP 路径完成授权 WAV 转写，随后正常停止并清理子进程。模型质量仍需更多带参考文本的样本才能标记路线图第 4 项完成。

新增真实桌面端验收命令 `npm run smoke:asr`，其覆盖文件选择器注入授权 WAV、Electron 主进程 supervisor、真实 base loopback 转写、Dashboard 的 `LOCAL ASR · loopback` 标签、非 demo final、历史事件脱敏和退出清理。该命令默认读取 `.runtime/models/manual-base` 与 `/home/fddm/下载/asr-sample.wav`，也支持通过 `CODING_HELP_ASR_SMOKE_MODEL`、`CODING_HELP_ASR_SMOKE_AUDIO` 和 `CODING_HELP_ASR_SMOKE_PYTHON` 覆盖路径；它不下载模型、不访问云端。

## 未验证边界

当前环境已经验证了隔离 Python runtime、本地模型离线加载、真实授权 WAV 推理、loopback HTTP、桌面 supervisor 和重复生命周期；本报告不把这等同于识别质量通过。此前带逐字参考文本的质量结果仍记录在 `reports/asr-real-speech-verification-2026-11-15.md` 和 `reports/asr-quality-benchmark-verification-2026-11-16.md`，其中 tiny 模型 CER/WER 未达到项目验收目标。物理设备采集、Windows 动态对照和生产签名仍未被本地验证替代。

## 2026-12-16 面试教练增量验收

- Node：215/215 通过。
- Python：61/61 通过。
- JavaScript：84 个文件通过语法检查。
- Electron smoke：基础桌面、流式转写、真实 base ASR 三条均通过。
- 新增面试教练规则：自我介绍、动机题、行为题、项目题、技术题、开放题。
- 新增通用 HTTP 模型适配器：只发送 final transcript 和结构化题型上下文，API 失败回退本地规则，不阻塞停止和退出清理。
