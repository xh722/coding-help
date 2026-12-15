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
npm test                                               -> 201 passed
npm run check                                          -> 78 JavaScript files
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

## 未验证边界

当前环境已经验证了隔离 Python runtime、本地模型离线加载、真实授权 WAV 推理、loopback HTTP 和重复生命周期；本报告不把这等同于识别质量通过。此前带逐字参考文本的质量结果仍记录在 `reports/asr-real-speech-verification-2026-11-15.md` 和 `reports/asr-quality-benchmark-verification-2026-11-16.md`，其中 tiny 模型 CER/WER 未达到项目验收目标。物理设备采集、Windows 动态对照和生产签名仍未被本地验证替代。
