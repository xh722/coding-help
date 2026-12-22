# 本地重建使用说明

## 安装与验证

在仓库根目录执行：

```bash
npm ci
npm test
npm run check
npm run local:preflight -- --json
```

Linux x64 bundle：

```bash
npm run build:linux
npm run check:linux-bundle
./dist/interviewcoder-local-rebuild-linux-x64/run.sh
```

构建目录只使用当前 checkout 的应用文件和已安装 Electron runtime；清单校验每个文件的 SHA-256。生成的 `dist/` 被 Git 忽略，不会提交二进制产物。代码签名和自动更新仍需发布密钥与受控环境；Windows x64 portable ZIP 和 Inno Setup 安装器已接入 GitHub Release 流程，Release job 会额外校验 9 个发布资产和完整 `SHA256SUMS` 覆盖。

`npm test` 使用 Node 内置测试运行器覆盖认证、存储、IPC、会话状态机、provider、local API 和端到端本地流程。`npm run check` 对仓库中的 JavaScript/CommonJS 文件执行语法检查。

`npm run local:preflight -- --json` 汇总 OCR、音频硬件、ASR 模型和 GPG/TAR 工具状态。报告把每项标为 `ready`、`unavailable` 或 `needs_configuration`，默认只生成诊断结果；增加 `--strict` 才会在仍有未验证能力时返回退出码 2。该命令不联网、不打开录音流、不读取屏幕，也不会输出设备名、模型路径或异常正文。

## Windows 安装包

GitHub Release 同时提供 Windows x64 安装器和 portable ZIP。普通使用者优先下载 `interviewcoder-local-rebuild-windows-x64-setup.exe`，双击后选择安装目录；安装器创建开始菜单和桌面快捷方式，并提供系统卸载入口。安装器包含 Electron runtime、应用代码和 Windows 内置 Tesseract OCR，不需要另装 Node.js 或 Tesseract。当前安装器未签名，Windows SmartScreen 可能需要用户确认；下载后可用 Release 中的 `SHA256SUMS` 校验文件。面向收件人的校验、首次配置和排错步骤见 [`docs/windows-first-run.md`](windows-first-run.md)。

只有需要从源码复现 Windows 安装器时，才在 Windows x64 runner 或本机安装 Node.js 24、Tesseract runtime 和 Inno Setup 6，然后执行：

```powershell
npm ci
npm run build:windows
npm run check:windows-bundle
npm run build:windows-installer
npm run check:windows-installer
```

发布前可以在已准备好的 `dist/release` 目录运行同一套资产门禁：

```bash
node tools/release-assets.cjs dist/release --scope=linux
node tools/release-assets.cjs dist/release --scope=windows
node tools/release-assets.cjs dist/release --write-checksums
node tools/release-assets.cjs dist/release --verify-checksums
```

安装目录只放程序文件；模型 endpoint、API key 和会话数据仍保存在当前 Windows 用户的 Electron `userData` 目录，卸载程序不会把这些用户数据上传到网络。首次启动会自动进入本地模式，不需要先填账号；如主动退出，可点击 `Continue in local mode` 恢复。然后在 `MODEL API / Connect your model profiles` 卡片优先填写 Interview coach 和 Coding answer Profile 的 endpoint、API key 和模型名；只有需要远程语音转写时才填写 Transcription/OCR Profile，协议默认使用 `Auto detect`；每个 Profile 都可单独点击 `Test connection`，Interview Profile 还可用 `Use Interview profile for all` 复用 endpoint、模型名和协议，核心 Profile 填好后点击 `Save model profiles`。连接测试不会写入新的 endpoint、模型名或 API key；如果测试的是已经保存且未变化的 Profile，只会持久化脱敏的连接状态和测试时间，修改配置后旧状态自动失效。API key 留空时，应用只会在主进程内复用对应 Profile 已保存的 key，不会回填到页面。当前文本回答支持 OpenAI Chat、OpenAI Responses 和 Anthropic Messages；远程音频转写仍只支持 OpenAI-compatible Chat 路径。旧版单模型配置会自动映射到三个 Profile，Coding comparison alternates 只归属于 Coding Profile。

屏幕采集支持多显示器。Dashboard 的 `Screen` 下拉框会列出已枚举的屏幕，截图、全屏 OCR、Focused OCR 和拖拽选区都会使用当前选择；屏幕坐标以所选屏幕左上角为原点。重新插拔显示器后点击 `Refresh screens`，不要继续使用已消失的屏幕 ID。

准备本地 `faster-whisper` runtime 时，先使用只读检查：

```bash
npm run asr:setup -- --model /absolute/path/to/model --json
```

只有明确传入 `--install` 才会创建 `.runtime/asr-venv` 并安装 `services/local-asr/requirements.txt`；只有明确传入 `--allow-model-download` 才允许命名模型下载。setup 不会把模型文件写入仓库，成功后提供与该 Python 环境匹配的 loopback 服务启动命令。

桌面 Dashboard 的 `Local capabilities` 卡片还包含 `Speech recognition setup`。它显示当前是 Demo 还是 Loopback ASR，endpoint 是否为本机地址，模型目录是否存在，以及服务命令是否配置；这些信息经过脱敏，只显示可执行文件名和本机 origin。点击 `Refresh diagnostics` 可在修改环境变量后重新检测，点击 `Copy startup command` 可复制通用启动示例。示例中的 `/path/to/model` 必须替换为用户自己的模型目录，面板不会自动下载或保存模型。

需要同时验证本地 OCR 和离线更新链时，使用：

```bash
npm run local:preflight -- --deep --json
```

`--deep` 会运行固定合成图 OCR 和隔离临时目录中的 GPG/TAR 更新安装与回滚回归。基础硬件、模型和工具状态仍位于 `checks`，深度结果位于 `checks.ocr.deep`、`checks.update.deep` 和 `regressions`；只保留固定状态码、字符数、匹配布尔值和签名/归档/回滚布尔值，不输出识别文本、路径、指纹或 stderr。

## 启动

```bash
npm run start
```

启动 Electron 后应用会自动进入本地模式；如已主动退出，点击 `Continue in local mode` 即可恢复。需要手动验证认证流程时仍可使用本地演示账户：

```text
邮箱：local-dev@example.com
密码：local-dev-password
```

该账户只由本地 API 提供，token 仅用于当前本地实例。不要将它当作线上账户，也不要填入真实凭据。

## 离线行为

local API 只监听 `127.0.0.1`，默认使用随机端口。转写和建议由确定性本地 provider 生成，因此登录、会话、暂停/恢复、结束和事件记录无需互联网。若 local API 启动失败，应用会进入离线模式，使用本地认证回退和确定性 provider 继续提供会话功能；原始服务端、账户系统、Recall 云上传和 Windows native agent 都不会被调用。

端到端流程见 [`tests/local-flow.test.cjs`](../tests/local-flow.test.cjs)：它启动本地 API，通过公开 auth/session/provider 接口完成一次完整流程，并核对持久化事件顺序与 `stopped` 快照。真实桌面测试必须从仓库根目录使用 `npm run smoke`；流式 partial/final 还可以使用 `npm run smoke:streaming`，该命令启动本地 fake ASR 并验证 partial 单行替换、final-only 历史。两个命令都需要显示服务；无显示服务时返回“未验证”，不作为通过。

## 安全与范围

本项目不会执行原始安装器，不运行原始 Electron/PE、native DLL 或完整 ASAR，也不提交真实账户 token。原始静态分析材料仅用于界面和接口边界的重建。

## 本地音频

Dashboard 的 `Use microphone` 提供设备选择，在点击 Start 后才申请访问麦克风；Pause 释放设备，Resume 重新采集。`Use system audio` 在点击 Start 后申请 display-capture，立即停止视频轨道，只留下系统回放音频。`Choose WAV file` 支持本地整数 PCM WAV；默认 `Use demo PCM` 是合成静音。四种输入都支持暂停、恢复、停止和重复会话。默认转写只显示演示文本与输入统计；设置 `CODING_HELP_TRANSCRIPTION_URL` 后使用用户自建的 loopback ASR 服务，没有该环境变量时也可以在 Dashboard 保存模型 API 以启用远程转写。Dashboard 的 `Local capabilities` 卡片可以刷新 OCR、音频、ASR 和离线更新诊断；实时 partial 只更新一行且不写入历史，final 才保存。详细格式、权限、远程音频隐私和错误处理及真实 Electron smoke 命令见 [音频输入指南](audio-input.md)。标准麦克风链路已通过合成设备验证，物理硬件与 Windows/macOS 系统音频权限尚未验收。

在 `Screen` 下拉框选择题目所在显示器后，点击 `Recognize & solve` 或按 `CommandOrControl+Shift+O` 可识别该屏幕全屏内容。若题目只占屏幕一部分，可在 `Focused OCR` 填写所选屏幕的 `X/Y/Width/Height` 后点击 `Recognize region`，也可以点击 `Drag to select` 直接拖拽；坐标以所选显示器左上角为原点，区域必须完全位于该屏幕内。打开 `Auto OCR` 后，应用按 2/3/5/10 秒检查所选显示器，只在归一化题目文字发生变化时发送一次 Coding 请求；空结果、OCR 失败和相同文字不会触发模型，新的变化会取消旧的 Coding 生成。Auto OCR 默认关闭，停止、退出登录或退出应用会停止 watcher。PNG、OCR 文本和变化指纹仅在内存中使用，Dashboard 只显示文字，不显示截图、不写入历史。识别文字会自动进入可编辑框，修正后点击 `Analyze edited text`。Linux/Ubuntu 需要 `tesseract-ocr`、`tesseract-ocr-chi-sim` 和 `tesseract-ocr-eng`；未安装时会显示静态不可用状态。代码答案可使用 `Copy code` 复制，也可以使用 `Copy full answer` 复制题意、思路、复杂度、代码、边界和追问；模型失败时可直接点击 `Retry`，多模型对比结果可点击 `Use this answer` 替换主答案。完整边界见 [音频输入指南](audio-input.md) 和 [屏幕 OCR 与系统音频验证报告](../reports/screen-ocr-system-audio-verification-2026-11-15.md)。
