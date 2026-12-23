# InterviewCoder Local Rebuild

[![CI](https://github.com/xh722/coding-help/actions/workflows/test.yml/badge.svg)](https://github.com/xh722/coding-help/actions/workflows/test.yml)
[![Latest release](https://img.shields.io/github/v/release/xh722/coding-help?display_name=tag)](https://github.com/xh722/coding-help/releases/latest)

一个可直接下载使用的桌面端面试辅助工具：本机完成屏幕 OCR、语音采集和会话 UI，模型答案通过你自己提供的模型 API 生成。

[下载安装](#下载安装) · [快速开始](#快速开始) · [屏幕 Coding API](docs/coding-assistant.md) · [面试教练 API](docs/interview-assistant.md)

这个仓库包含两部分内容：

1. 对用户提供的 `interviewcoder-setup.exe` 做的授权离线静态逆向材料。
2. 基于静态证据重建的本地 Electron 应用，项目名为 `InterviewCoder Local Rebuild`。

本地重建版本的目标是复刻桌面交互、会话状态和 IPC 边界。它使用本地 API 与确定性 provider，不调用原软件的云端服务，也不运行原始安装包或 Windows native agent。

## 当前完成度

| 功能 | 状态 | 说明 |
|---|---|---|
| Electron Dashboard | 已完成 | 登录、会话控制、历史会话列表、转写列表、建议列表、错误提示、版本显示 |
| Overlay 悬浮面板 | 已完成 | Local Mode 隐私指示器、转写、建议、录制/暂停/停止状态 |
| 桌面隐私与快捷控制 | 已完成，Windows/macOS 需真实平台验收 | 共享隐身、Boss Key、托盘、关闭到托盘、Overlay 鼠标穿透、全屏 OCR/Overlay 快捷键；Linux 明确提示窗口级共享隐身限制 |
| 隐私状态中心 | 已完成 | 展示共享隐身是否真正应用、本地数据计数和模型数据流；支持二次确认后一键清理会话、知识库、求职、模型/API key 和登录凭据，保留隐身/托盘偏好 |
| 本地登录 | 已完成 | 首次启动自动进入本地模式，仍支持手动演示账户、刷新、退出和过期 token |
| 本地 API | 已完成 | loopback 绑定、登录、刷新、用户、会话历史、事件、结构化错误；会话/事件可持久化恢复 |
| 模型接入向导 | 已完成 | Dashboard 支持自动识别或显式选择 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages；连接测试、脱敏错误、本地保存和流式回答均可用；测试结果只在已保存且未变化的 Profile 上持久化，API key 不进入公共返回 |
| 本地知识库 | 已完成 | 可导入 Markdown/TXT/JSON/可选中文本 PDF 简历、面经和项目资料；本地切片检索、上下文开关、删除和持久化均可用，只向模型发送命中的有界片段；Coding 答案和面试建议显示脱敏来源文件名与匹配分 |
| 会话状态机 | 已完成 | idle、active、paused、stopped；支持停止后再次开始，音频错误会停止并提示；生命周期事件写入历史记录 |
| 转写 provider | 已完成（演示 + loopback + 远程模型 API） | 默认只显示 PCM 统计；配置 `CODING_HELP_TRANSCRIPTION_URL` 后使用本地 loopback ASR；OpenAI Chat 模型可推导 `/audio/transcriptions` 并按 5 秒窗口、500ms 重叠串行发送 multipart WAV；Anthropic Messages 和 OpenAI Responses 本轮不宣称远程音频能力；partial 只做临时 UI 更新，final 才写入历史 |
| 平台中立音频 provider | 已完成 | 可在 Dashboard 选择本地 PCM WAV，完整帧分块、暂停/恢复、输入统计和错误清理 |
| 本地建议 provider | 已完成 | 根据最后一条转写生成本地建议，不访问网络 |
| 屏幕枚举 | 已完成 | 通过 Electron `screen` 枚举显示器，Dashboard 可选择目标屏幕，`desktopCapturer` 获取屏幕图像 |
| 截图 IPC | 已完成 | 获取 PNG data URL 并在 Dashboard 中显示最新截图预览 |
| 屏幕 OCR 与 Coding 闭环 | 已完成，本机 Tesseract 已验证 | `CommandOrControl+Shift+O` 或 Dashboard 按钮识别选定屏幕；`Focused OCR` 支持按坐标裁剪区域，识别结果可编辑后重新分析；`Auto OCR` 默认关闭，按 2/3/5/10 秒检测并只在归一化题目文本变化时请求模型；旧请求会取消；截图和 OCR 文本只在内存中处理，不显示、不写历史；答案支持复制代码、复制完整回答、失败原因展示和一键重试；真实屏幕内容准确率仍需单独验收 |
| 拖拽选区 OCR | 已完成 | 可在任意已枚举屏幕上拖拽选择题目区域，释放后只在主进程内存裁剪并识别；支持 Escape 取消、边界校验和 picker renderer 权限隔离 |
| 多模型并行 Coding 对比 | 已完成 | 主模型之外可配置最多 3 个备用模型，识别后并行请求并在 Dashboard 展示答案对比；API key 仅本地保存，不进入对比事件或会话备份 |
| 面试复盘 | 已完成，本地规则版 | 基于已保存会话生成总体评分和按问题复盘卡片，展示题型、最终回答信号、教练/Coding/来源/错误计数、薄弱点和下一步；历史只保留脱敏元数据，不把 transcript、代码、截图或模型原文返回到复盘结果 |
| 能力分析 Dashboard | 已完成，本地规则版 | 聚合多次练习的清晰度、结构、技术深度、稳定性、题型覆盖和短板趋势；Dashboard 展示最近练习的分数条、日期和题量；只返回脱敏统计，不返回原始回答 |
| 简历优化 | 已完成，本地规则版 | 内存分析指标、行动动词、结构和目标岗位关键词，输出可解释的改写计划；原文不保存、不写入历史 |
| 求职看板与 Offer 管理 | 已完成，本地存储版 | 记录申请公司、岗位、阶段、状态、下一步行动和日期；Offer 支持关联申请、薪酬、地点、接受/拒绝状态、截止倒计时和逾期提示；支持本地编辑、删除，不依赖云端账户 |
| 标准麦克风采集 | 已实现，硬件待验 | 设备选择、自动响应设备变更、点击开始申请权限、AudioWorklet PCM、暂停释放/恢复重连；已通过真实 Electron 合成设备验证 |
| 系统音频采集 | 已实现，平台硬件待验 | Dashboard 选择后，Start 触发 `getDisplayMedia({video:true,audio:true})`；立即停止视频轨道，只把单声道 PCM 送入现有 ASR；Windows/Linux/macOS 权限和真实回放仍待验 |
| 系统音频能力探测 | 已完成 | 只读检查 Electron/平台路径和桌面源；实际采集另有独立 display-capture 权限和音频生命周期 |
| 本地能力诊断 | 已完成 | `npm run local:preflight -- --json` 汇总 OCR、音频硬件、ASR 模型和 GPG/TAR 工具状态；增加 `--deep` 可真实运行 OCR 合成图与离线更新回归；结果按 ready、unavailable、needs_configuration 分级，不读取网络或输出敏感路径 |
| Dashboard 能力诊断 | 已完成 | 启动后显示 OCR、音频、ASR 和离线更新状态；ASR 设置区同时显示 Demo/Loopback 模式、回环地址、模型目录和服务命令状态，并提供通用启动命令复制按钮；可手动刷新，不输出自定义路径 |
| 真实云端 AI/账户/订阅 | 未完成 | 原版服务端逻辑不在安装包中，无法从客户端完整恢复 |
| 原版自动更新链 | 未完成 | 只保留静态逆向证据，未接入原版更新源 |
| Linux x64 桌面 bundle / Debian 包 | 已完成，签名待做 | 可复现复制 Electron runtime + 本地应用，生成 SHA-256 manifest，并可生成 Debian x64 包；不包含原版安装器或 native 文件 |
| Windows x64 portable ZIP | 已完成发布链路，签名待做 | GitHub Windows runner 生成真实 Windows Electron runtime 和内置 Tesseract OCR，解压后通过 `run.cmd` 启动；不包含原版安装器或 native agent |
| Windows x64 安装器 | 已接入发布链路，签名待做 | GitHub Windows runner 使用 Inno Setup 生成带开始菜单/桌面快捷方式和卸载入口的安装包，并在安装后运行 Electron smoke；当前安装包未签名，可能触发 SmartScreen 提示 |
| 离线签名更新与回滚 | 已完成本地链路，本机 GPG/TAR 已验证，生产密钥待配 | 本地 GPG detached signature、归档哈希、tar 路径检查、原子 `current/previous` 指针和失败清理；`npm run update:verify -- --json` 使用临时密钥验证签名、安装和回滚；不连接原版更新服务器 |
| 官方 Release 更新检查 | 已完成，手动触发 | Dashboard 的 `RELEASES` 卡片只访问本项目 GitHub Release API，按当前平台匹配安装包并打开官方 HTTPS 下载链接；不后台轮询、不静默安装、不执行任意 URL |
| 本地会话备份导入/导出 | 已完成 | Dashboard 导出和导入版本化 JSON；递归清理认证凭据，冲突整批拒绝，不上传网络 |
| SBOM 与发布清单 | 已完成本地生成，生产签名待配 | `npm run sbom` 生成 CycloneDX 1.5；Linux/Windows 发布 job 会验证平台资产、安装器清单和完整 `SHA256SUMS` 覆盖；代码签名仍需发布密钥 |
| Windows 动态行为对照 | 待做 | 需要授权的 Windows 虚拟机和隔离网络环境 |

因此，当前版本适合本地运行、理解架构和继续替换 provider，不能声称已经完全复刻原软件。

## 下载安装

每次推送与 `package.json` 精确匹配的 `v*` tag 后，GitHub Actions 会自动构建并发布对应版本。发布 job 会先校验平台资产集合，再在 Release job 合并校验安装器、bundle manifest、SBOM 和三个可下载二进制，最后生成覆盖全部 9 个发布资产的 `SHA256SUMS`。普通使用者不需要安装 Node.js、npm 或 Python，只需要下载对应平台的文件：

| 平台 | 下载 | 使用方式 |
|---|---|---|
| Windows 10/11 x64（推荐） | [下载 Windows 安装器](https://github.com/xh722/coding-help/releases/latest/download/interviewcoder-local-rebuild-windows-x64-setup.exe) | 双击安装，开始菜单/桌面启动，系统“已安装的应用”中卸载 |
| Windows 10/11 x64（免安装） | [下载 Windows portable ZIP](https://github.com/xh722/coding-help/releases/latest/download/interviewcoder-local-rebuild-windows-x64.zip) | 解压后双击 `run.cmd` |
| Debian/Ubuntu x64 | [下载 Linux `.deb`](https://github.com/xh722/coding-help/releases/latest/download/interviewcoder-local-rebuild-linux-x64.deb) | `sudo apt install ./interviewcoder-local-rebuild-linux-x64.deb` |
| 所有平台 | [查看 GitHub Releases](https://github.com/xh722/coding-help/releases) | 可查看版本、校验和与 SBOM |

Windows 首次安装、SHA-256 校验、SmartScreen、模型配置和排错步骤见 [Windows 首次运行与排错](docs/windows-first-run.md)。

首次启动后，只需在 `MODEL API / Connect your model profiles` 中分别填写：

1. 模型 API endpoint。
2. API key（服务商不要求时可留空）。
3. 模型名。

页面把模型拆成 `Interview coach`、`Coding answer` 和 `Transcription/OCR` 三个 Profile；它们可以使用不同 endpoint、API key、模型名和协议。旧版只有一套模型配置时，会自动迁移为三套相同的 Profile；Coding 的最多 3 个 comparison alternates 仍只作用于 Coding Profile。

如果要开启并行答案对比，展开 `Optional: compare up to 3 models in parallel`，添加备用 endpoint、模型名和协议；备用 API key 留空时会沿用已保存的同序号 key。`DESKTOP PRIVACY` 卡片可开关共享隐身、关闭到托盘和 Overlay 鼠标穿透；Windows/macOS 会调用窗口内容保护，Linux 会明确显示平台限制，此时可使用 Boss Key 和托盘隐藏窗口。开启鼠标穿透后 Overlay 继续置顶显示，但不会拦截面试页面的点击；可用 `Ctrl/Cmd+Shift+T` 临时隐藏或恢复 Overlay。

紧邻桌面隐私卡片的 `PRIVACY CENTER` 会显示当前共享隐身是否已经应用到所有桌面窗口、本地保存的会话/知识库/求职数据数量，以及是否配置了远程模型。配置远程模型并不意味着所有数据持续上传，只有使用模型能力时才会发送该功能所需的输入。`Clear local data` 会二次确认并删除会话历史、知识库、求职看板、模型设置/API key、登录凭据和内存 token；共享隐身与关闭到托盘偏好会保留，清理后页面会自动刷新。

Dashboard 顶部的 `RELEASES` 卡片可以手动检查官方 GitHub Release。检查只在点击按钮后发生，不上传模型 API key、会话、截图或音频；发现新版本时，Windows 打开官方安装器下载，Linux 打开官方 Debian 包下载。下载和安装仍由用户确认，应用不会后台下载、静默替换或执行任意链接。

每个 Profile 都可以先点击 `Save model profiles` 保存 endpoint、API key 和模型名，再单独点击 `Test connection` 验证；首次配置也可以直接点击 `Save and test Interview + Coding`，应用会先安全保存当前表单，再顺序验证两个核心 Profile，Transcription 仍是可选项。修改后页面会阻止对未保存配置进行测试。测试不会保存新的配置，但对已保存且未变化的 Profile 会保留脱敏的成功/失败状态和测试时间。协议默认自动识别，也可以在下拉框中选择 OpenAI Chat、OpenAI Responses 或 Anthropic Messages。Interview 和 Coding Profile 配置完成后即可使用面试教练和 `Recognize & solve` 屏幕 Coding 答案；只有 Transcription Profile 的 OpenAI Chat 路径会启用当前远程语音转写。API key 只保存在当前用户的本地 Electron 配置中，不会写入会话备份或 README 所示的发布包。

在 `LOCAL KNOWLEDGE / Reference documents` 卡片中导入自己的 Markdown、TXT、JSON 或可选中文本 PDF 文件。PDF 在本机由内置解析器提取文字，不依赖 Linux-only 的 `pdftotext`；扫描版/图片版 PDF 需要先做 OCR。应用只读取主动选择的文件，在本机按字符窗口切片并做关键词检索；打开 `Use matching context in model answers` 后，面试建议和屏幕 Coding 答案请求才会附带匹配片段。原始文件路径、未选择文件、截图、音频和 API key 不会进入模型请求，知识库文件只保存在本机用户数据目录。

`Interview coach` 卡片还提供手动练习入口：直接粘贴一道面试题并点击 `Get coaching`，即可在不启动音频的情况下获得本地规则或模型 API 建议；生成过程可以随时停止，取消、provider 失败和远程模型回退都会显示明确状态，不会让界面停留在“生成中”。

会话结束后，在 `HISTORY / Saved sessions` 选择记录并点击 `Generate review` 可以生成总体评分和逐题复盘卡片；卡片只显示结构化状态、计数、薄弱点和练习建议，不回显原始题目、回答、代码、截图或模型响应。`CAREER BOARD` 可直接记录投递和 Offer，适合把练习、面试结果和求职进度放在同一套本地工作区内。

Windows 安装器默认按当前用户安装到 `%LOCALAPPDATA%\Programs`，不要求管理员权限；portable 包当前未做代码签名，首次运行时若 Windows SmartScreen 提示未知发布者，请确认下载来源为本项目 GitHub Releases 后再允许运行。macOS 暂无正式发布包。

## 证据等级

项目报告和路线图使用以下三档状态，分别表示证据强度，而不是简单的成功/失败：

| 状态 | 含义 | 可得出的结论 |
|---|---|---|
| 对应评测器 | 已有直接测试、协议或真实运行证据对应目标评测器 | 可以标记该边界已验证 |
| 部分匹配 | 只覆盖部分行为，或证据来自静态分析、合成设备、单样本或受限环境 | 只能标记部分验证，不能宣称完整通过 |
| 未找到直接匹配 | 没有直接证据，只有推测或待授权环境验证 | 保持未验证，不把推测当作实现 |

当前映射为：Electron smoke、麦克风权限和本地 ASR HTTP 协议属于“对应评测器”；ASR 识别质量和屏幕 OCR 真实内容属于“部分匹配”；物理音频设备、平台系统音频和 Windows 原版动态行为属于“未找到直接匹配”。

## 快速开始

需要 Node.js 24 或更高版本，以及本机桌面显示服务。进入仓库根目录执行：

```bash
npm ci
npm test
npm run check
npm run start
```

生成可复现的 Linux x64 bundle：

```bash
npm run build:linux
npm run check:linux-bundle
./dist/interviewcoder-local-rebuild-linux-x64/run.sh
```

bundle 只包含当前仓库的 `apps/`、`packages/`、`services/` 和已安装 Electron runtime。`bundle-manifest.json` 记录每个文件的大小和 SHA-256；`check:linux-bundle` 会校验清单、启动器权限和原版安装器/native 文件排除。CI 传入 `CODING_HELP_EXPECTED_REVISION` 时还会校验 bundle 来源提交 SHA。发布包当前没有代码签名或自动更新；Windows portable 包和安装器通过 GitHub Release 提供，macOS 暂无正式包。发布资产目录可用 `node tools/release-assets.cjs dist/release --scope=linux`、`--scope=windows` 或 `--verify-checksums` 做同样的本地复核。

在 Windows runner 上可以生成 portable bundle：

```powershell
npm ci
npm run build:windows
npm run check:windows-bundle
npm run build:windows-installer
npm run check:windows-installer
```

Windows bundle 使用当前平台 Electron runtime，并在 `resources/tesseract` 内携带 `tesseract.exe`、`eng` 和 `chi_sim` 语言数据；解压后通过 `run.cmd` 启动，不需要另外安装 Tesseract。Windows 安装器由 Windows runner 上的 Inno Setup 从同一个 bundle 生成，安装后创建快捷方式和卸载入口，并在 CI 中验证安装目录启动与卸载。不会把原版安装器或 native agent 放进发布包。正式下载包由 GitHub Release workflow 在 Windows runner 上生成，不能在 Linux 上伪造 Windows `.exe`。安装器当前未配置代码签名，Windows 可能显示 SmartScreen 警告；应从仓库 Release 页面下载并核对 `SHA256SUMS`。

发布审计还可以生成本地 CycloneDX SBOM：

```bash
npm run sbom
```

`npm run build:linux` 会把 SBOM 放入 bundle 根目录；`check:linux-bundle` 和 `check:deb` 会验证产品、版本和来源提交。SBOM 不等同于代码签名，生产签名仍需受控密钥。

在 Debian/Ubuntu x64 环境可以生成可安装包：

```bash
npm run build:linux
npm run check:linux-bundle
npm run build:deb
npm run check:deb
sudo apt install ./dist/interviewcoder-local-rebuild_<version>_amd64.deb
```

Debian 包把完整 bundle 安装到 `/opt/interviewcoder-local-rebuild`，并提供 `/usr/bin/interviewcoder-local-rebuild` 和桌面入口。包检查器会解包并重新验证内部 manifest；当前包没有代码签名、自动更新或卸载后数据迁移逻辑。

安装后不需要安装 Node.js，也不需要运行命令或设置环境变量；Debian 安装器会通过包依赖自动准备屏幕 OCR 所需的 Tesseract、英文和简体中文语言包。首次打开 Dashboard 会自动进入本地模式，不要求用户先填写演示账号；如果自动登录被主动退出，可以点击 `Continue in local mode` 恢复。然后在 `MODEL API / Connect your model profiles` 卡片优先填写 Interview 和 Coding API endpoint、API key 和模型名；只有需要远程语音转写时才填写 Transcription Profile，协议保持 `Auto detect` 或按服务商选择，分别点击 `Test connection`，确认成功后再点击 `Save model profiles`。Interview Profile 还提供 `Use Interview profile for all`，可一键复用 endpoint、模型名和协议到其他 Profile，但不会覆盖各自 API key。配置保存在当前操作系统用户的 Electron `userData` 目录，API key 不会回填到页面、不进入会话备份，也不放进模型请求体；OpenAI 使用 `Authorization: Bearer ...`，Anthropic 使用专用 `x-api-key` 请求头。

如需手动验证认证流程，仍可使用内置本地演示账户：

```text
邮箱：local-dev@example.com
密码：local-dev-password
```

应用启动时会创建 Dashboard 和 Overlay 窗口。Dashboard 中可以：

1. 应用首次打开会自动进入本地工作区；主动退出后可点击 `Continue in local mode` 恢复，也可以使用手动登录。
2. 填写会话标题、语言和备注。
3. 点击 `Start` 创建会话。
4. 观察 transcript partial/final 事件和本地 suggestion；实时 partial 会更新同一行，停止后只保留 final。
5. 点击 `Pause`、`Resume` 和 `Stop` 验证状态转换。
6. 打开 Overlay，观察 Local Mode 指示器和会话状态。
7. 使用 `Take screenshot` 测试显示器枚举和截图 IPC；该路径会显示在 Dashboard 的 Latest screenshot 区域。
8. 在 `Screen` 下拉框选择题目所在显示器，使用 `Recognize & solve` 或按 `CommandOrControl+Shift+O` 识别该屏幕；如果题目只占一部分屏幕，在 `Focused OCR` 填写该显示器坐标 `X/Y/Width/Height` 后点击 `Recognize region`，或点击 `Drag to select` 直接拖拽选区。截图只在内存中传给本地 OCR，界面显示识别文字，不显示截图，也不会进入会话历史。
9. 在 `Recognized text` 中修正 OCR 结果，点击 `Analyze edited text` 重新请求 Coding 模型；答案出现后可点击 `Copy code` 复制代码、`Copy full answer` 复制结构化完整回答，失败时点击 `Retry`，多模型对比中点击 `Use this answer` 直接采用某个模型结果。
10. 选择 `Use system audio` 后点击 `Start`，系统会请求显示/系统音频权限；应用立即停止视频轨道，只采集回放音频并送入当前转写 provider。Linux 需要 PipeWire/桌面选择器，Windows/macOS 需要对应系统权限。
11. 在 Saved sessions 中点击 `Export backup` 导出全部本地会话；点击 `Import backup` 可从 JSON 恢复，冲突 ID 会整批拒绝；单个会话仍可用 `Export JSON` 导出。
12. 在 `MODEL API` 卡片保存后，点击 `Recognize & solve` 或 `Analyze edited text` 会把题目文字发送到已配置 endpoint，返回题意、思路、代码、复杂度、边界条件和追问。

默认使用三秒演示 PCM；也可以点击 `Choose WAV file` 读取本地文件、`Use microphone` 选择麦克风，或 `Use system audio` 采集系统回放。选择和刷新设备不会录音；系统设备变化会自动刷新列表，已拔出的设备会回退到 Default microphone 并提示。点击 `Start` 后才申请麦克风或 display-capture 权限。`Pause` 释放音轨，`Resume` 重新采集；停止、刷新和退出登录均结束采集。默认转写是演示输出；配置本机 ASR loopback 服务后才会执行实际识别。Dashboard 的 `Local capabilities` 卡片可以刷新 OCR、音频、ASR 和离线更新诊断；partial 只在界面暂存，final 才进入历史。详细用法、权限排错、格式限制和隐私说明见 [音频输入指南](docs/audio-input.md)。

面试教练会在每条 final transcript 后识别常见题型：自我介绍、动机题、行为题、项目题、技术题和开放题，并给出回答框架、回答重点和追问提醒。未识别的普通内容继续使用原有本地 fallback。若需要接入外部模型 API，可配置通用 HTTP provider：

```bash
export CODING_HELP_ASSISTANT_URL=https://your-model.example/v1/interview-assistant
export CODING_HELP_ASSISTANT_API_KEY=your-api-key
export CODING_HELP_ASSISTANT_MODEL=your-model-name
npm start
```

配置后，音频仍只在本机采集和转写；面试教练只把 transcript、题型、回答框架和语言等文本上下文发送到指定 API。Dashboard 底部隐私提示会从 `local mode` 切换为 `transcript sent to configured model API`。请求体和响应格式见 [面试教练 API](docs/interview-assistant.md)。

屏幕 Coding 助手支持一次主动触发的 `Recognize & solve`，也支持 `Focused OCR` 区域识别和编辑后 `Analyze edited text`。打开 `Auto OCR` 后，应用会按选择的间隔检查目标显示器，只对归一化后的新题目文本调用模型；同一题目重复 OCR 不会重复消耗 API，检测期间产生的新题目会取消旧的 Coding 生成。Auto OCR 默认关闭，停止、退出登录和退出应用都会清理 watcher；截图、OCR 文本和变化指纹不写入历史。选择目标显示器后，本机 OCR 识别该屏幕文字，可把 OCR 文本发送到 Coding 模型 API，返回题意、解法、代码、复杂度、边界条件和追问。推荐安装后直接在 Dashboard 的 `MODEL API` 卡片配置；环境变量仍保留给 CI、headless 或高级用户。配置方式、请求/响应契约和隐私边界见 [屏幕 Coding 题助手](docs/coding-assistant.md)：

```bash
export CODING_HELP_CODING_URL=https://your-model.example/v1/coding-assistant
export CODING_HELP_CODING_API_KEY=your-api-key
export CODING_HELP_CODING_MODEL=your-coding-model
npm start
```

`Local capabilities` 下的 `Speech recognition setup` 会把 ASR 配置分成三部分：endpoint 是否为本机回环地址、`WHISPER_MODEL` 对应目录是否可用、服务命令是否已配置。面板只显示状态、服务可执行文件名和 `http://127.0.0.1:端口` 级别的地址，不显示模型路径、完整 argv、查询参数或响应内容。`Copy startup command` 复制的是通用示例，仍需按本机模型目录修改后再运行；复制按钮不可用时可直接展开命令文本手动复制。

会话备份格式、隐私清理、导入冲突和恢复边界见 [本地会话备份](docs/session-backup.md)。

需要应用自动管理本地 ASR 子进程时，同时设置 `CODING_HELP_ASR_COMMAND` 为 JSON argv 数组：

```bash
export CODING_HELP_TRANSCRIPTION_URL=http://127.0.0.1:43123/transcribe
export CODING_HELP_ASR_COMMAND='["python3","services/local-asr/faster_whisper_server.py"]'
# 可选：语音分段吞字时关闭仓库服务的 VAD 过滤
export CODING_HELP_ASR_NO_VAD_FILTER=1
npm start
```

应用只接受 loopback `/healthz` 通过后开始会话，失败时不会进入 active；退出时会清理子进程。完整配置见 [音频输入指南](docs/audio-input.md)。

需要在本机准备 `faster-whisper` 时，可以使用显式授权的 setup 命令。默认运行只检查当前 Python 环境，不创建目录、不安装依赖、不下载模型：

```bash
npm run asr:setup -- --model /absolute/path/to/model --json
```

需要让仓库创建被 `.gitignore` 忽略的 `.runtime/asr-venv` 并安装锁定依赖时，显式增加 `--install`；需要下载命名模型时，再显式增加 `--allow-model-download`：

```bash
npm run asr:setup -- --install --model tiny --allow-model-download
```

`--install` 可能访问 Python 包索引，`--allow-model-download` 可能访问模型源；两个选项都不会由桌面应用自动调用。setup 成功后会输出使用同一 Python 环境启动 `services/local-asr/faster_whisper_server.py` 的 loopback 命令。依赖版本记录在 [ASR runtime requirements](services/local-asr/requirements.txt)；模型文件仍由用户自行授权、管理和删除。

模型和 runtime 准备好后，可以用一条命令启动桌面端真实 ASR。该命令自动配置 loopback 地址、服务 argv 和 `WHISPER_MODEL`，服务仍由现有 supervisor 按需启动，不会自动下载模型：

```bash
npm run start:asr -- --model /absolute/path/to/model
```

默认优先使用 `.runtime/asr-venv` 中的 Python；也可以显式指定 `--python /absolute/path/to/python`。Electron 参数放在单独的 `--` 后面，例如 `npm run start:asr -- --model /absolute/path/to/model -- --disable-gpu`。需要调整服务端 CPU 线程、计算类型或端口时，可传 `--cpu-threads`、`--compute-type` 和 `--port`。

## 测试与验证

测试覆盖如下行为（最新数量见文末验证记录）：

```bash
npm test
```

覆盖范围包括：

- 版本化 JSON 存储和原子写入。
- 全量会话备份 schema、敏感字段清理、认证保护和主进程边界。
- CycloneDX SBOM 生成、依赖关系、bundle 来源提交和发布清单一致性。
- 登录、刷新、退出、过期 token 和错误凭据。
- IPC 命令白名单、payload 校验、来源/窗口校验和错误清洗。
- session 状态机、事件时间线、嵌套 payload 深拷贝和幂等停止。
- loopback API、body 限制、畸形 JSON、会话事件和 refresh token 撤销。
- deterministic transcription、suggestion 和 capture provider。
- Electron Preload bridge、sandbox 安全选项、导航/重定向拦截、Overlay 事件。
- Dashboard/Overlay 的 CSP、脚本来源和 renderer API 边界。
- API 启动失败后的离线 fallback。
- local API、auth、session 和 provider 的端到端组合流程。
- 完整 WAV 帧传输、来源切换、输入错误后重试、重复会话及退出清理。
- 麦克风 PCM 编码、设备/处理器故障、迟到授权、队列过载、过期采集标识、乱序/越界音频块和权限拒绝。
- 麦克风 `devicechange` 自动刷新、设备监听解绑和拔出设备回退。
- Linux x64 bundle 的 runtime 复制、SHA-256 manifest、清单校验和应用资源排除。
- 系统音频能力探测、平台提示、无源/错误结果和 Dashboard-only IPC 限制。
- loopback ASR 参考 fixture 的真实 HTTP/WAV 验证；fixture 固定返回文本，不宣称语音识别。
- 可选 `faster-whisper` loopback 服务骨架；模型和依赖由用户自行安装，缺失时返回 503，不伪造识别结果。`asr:preflight` 默认只读本地模型，传 `--allow-model-download` 才会尝试下载命名模型。`asr:benchmark` 可对最多 32 份带逐字参考的授权 WAV 运行 beam/VAD 矩阵，只输出 CER/WER、延迟和资源指标，不输出原始文本；`asr:stability` 可用合成静音重复检查 loopback 健康、请求延迟和退出清理。
- `asr:doctor` 本地运行时诊断和 WAV 基准：输出依赖版本、模型加载/推理耗时、重复推理的平均/最小/P95、格式、语言、文本长度、CPU 用户/系统耗时和峰值 RSS 内存；提供参考文本时还会计算脱敏的 CER/WER，不写出原始转写内容；`asr:smoke` 可启动本地 faster-whisper 服务并验证 `/healthz`、`/transcribe` 和退出清理；`asr:stability` 可用合成静音重复验证首尾健康检查、HTTP 状态计数、延迟和退出清理；`audio:preflight` 只读检查 ALSA/PulseAudio 和显示环境，不打开录音流。已用一份带逐字参考文本的授权中文 WAV 完成真实模型和 loopback 验证，但样本 CER/WER 偏高，不能宣称识别质量通过。
- 屏幕 OCR 和系统音频的 provider、IPC、权限门控、任意已枚举显示器选择、视频轨道释放、PCM 队列和静态错误码有独立自动化测试；`npm run ocr:preflight -- --json` 只读检查 Tesseract 与 `chi_sim`/`eng` 语言包，`npm run ocr:verify -- --json` 使用固定合成 PNG 运行真实 Tesseract 并只输出脱敏指标，不读取屏幕或联网；本机实际屏幕捕获仍需要 Tesseract、桌面服务、PipeWire 和对应系统权限。
- 离线更新回归探针；`npm run update:verify -- --json` 在隔离临时目录生成一次性 GPG key，使用真实 `gpg`/`tar` 验证两版 manifest、签名、归档哈希、安装和 `current/previous` 回滚，不输出指纹、路径或私钥，也不访问网络。
- 本地能力诊断；`npm run local:preflight -- --json` 一次汇总 OCR、音频、ASR 和更新工具预检。增加 `--deep` 会在同一份脱敏报告中真实运行 OCR 合成图与离线更新回归，并把结果放在 `checks.*.deep` 和 `regressions` 下；默认只生成诊断结果，增加 `--strict` 才会在存在未验证能力或深度回归失败时返回退出码 2。
- loopback ASR 地址校验、PCM WAV 封装、5 秒实时窗口、500ms 音频重叠、中英文文本去重、串行请求、慢模型背压、累计文本上限、超时、停止取消和错误脱敏。
- Dashboard 实时转写渲染使用单独的 timeline 状态，累计 partial 更新同一行，final 替换临时行并限制界面条目数；partial 不写入会话历史，避免长会话重复保存累计文本。`tests/transcript-renderer.test.cjs` 覆盖替换、排序和上限。
- `npm run smoke:streaming` 在有显示服务的环境中启动本地 fake ASR，验证真实 Electron partial 单行更新、final 替换和 final-only 历史；无显示服务时返回未验证，不伪造通过。

`npm run smoke` 使用真实 Electron 运行桌面流程（需要显示服务；无显示器的 Linux 使用 `xvfb-run -a npm run smoke`）。`npm run smoke:streaming` 使用本地 fake ASR 专门验证流式 partial/final 生命周期。命令必须从仓库根目录执行；如果当前终端不在仓库目录，使用 `npm --prefix /path/to/coding-help run smoke`。文件选择器返回合成 WAV；麦克风由 Chromium 合成媒体设备提供，经过真实 AudioWorklet、Preload 和主进程验证。覆盖采集、暂停释放、恢复重连、停止、刷新、退出登录，以及摄像头/Overlay/非采集状态拒绝。不录制物理麦克风，不跳过权限处理。Windows Release 会额外执行真实打包 Electron smoke；Linux 系统音频需要真实桌面回放和 PipeWire，开发环境的 OCR 需要 `tesseract` 及 `chi_sim`/`eng` 数据，Windows 发布包已自带 OCR runtime。

准备本地模型和授权 WAV 后，可运行真实模型的桌面端验收。它会使用文件选择器注入 WAV，启动 supervisor 管理的本地 ASR，检查 `LOCAL ASR · loopback`、非 demo final、历史隐私字段，并确认 Electron 退出后 ASR 子进程清理：

```bash
CODING_HELP_ASR_SMOKE_MODEL=/absolute/path/to/model \
CODING_HELP_ASR_SMOKE_AUDIO=/absolute/path/to/sample.wav \
npm run smoke:asr
```

该 smoke 不下载模型、不访问云端；默认模型为 `.runtime/models/manual-base`，默认授权样本为 `/home/fddm/下载/asr-sample.wav`。Linux 无物理显示器时可在 Xvfb 下执行：`DISPLAY=:99 CODING_HELP_SMOKE_NO_SANDBOX=1 npm run smoke:asr`。

语法检查：

```bash
npm run check
```

该命令对 `apps/`、`packages/`、`services/` 和 `tests/` 中的 JavaScript/CommonJS 文件执行 `node --check`。

## 目录结构

```text
apps/desktop/
  main/index.cjs       Electron 主进程、窗口、IPC、API 生命周期
  main/media-permissions.cjs Dashboard 麦克风权限策略
  preload/index.cjs    sandbox 安全 bridge，只暴露 localRebuild
  renderer/
    index.html         Dashboard 页面
    app.js             登录、会话、事件渲染
    transcript-renderer.js partial/final 时间线和实时行替换
    microphone.js      浏览器采集、设备列表和资源释放
    system-audio.js    getDisplayMedia 系统音频采集、视频轨道释放和资源清理
    pcm-worklet.js     音频下混、PCM 编码和分块
    overlay.html       Overlay 页面
    overlay.js         Overlay 状态和事件渲染
    styles.css         本地 UI 样式

packages/core/
  auth.cjs              本地认证状态和 token 生命周期
  storage.cjs           版本化 JSON 存储
  session.cjs           会话状态机和事件记录
  ipc.cjs               IPC 白名单、schema 和错误清洗
  backup.cjs            版本化会话备份、敏感字段清理和 schema 校验
  update.cjs            离线 manifest、GPG 签名、归档校验、原子切换和回滚

packages/providers/
  audio.cjs             PCM / WAV 输入和资源清理
  microphone.cjs        麦克风采集标识、IPC 数据校验及生命周期
  system-audio.cjs      系统音频能力探测、display-media PCM 生命周期及固定错误码
  screen-ocr.cjs        有界 PNG OCR provider，固定调用本地 Tesseract
  transcription.cjs     演示转写及 PCM 输入统计
  transcription-http.cjs 可选 loopback ASR WAV 适配器
  asr-supervisor.cjs  本地 ASR 子进程、健康检查、重试和退出清理
  interview-assistant-http.cjs 通用 HTTP 面试教练适配器
  coding-assistant.cjs 本地 Coding 题识别和结果归一化
  coding-assistant-http.cjs 通用 HTTP Coding 模型适配器
  suggestions.cjs       本地建议 provider
  capture.cjs           显示器/截图接口和注入式实现

services/local-api/
  server.cjs            127.0.0.1 本地 API

tests/
  *.test.cjs            Node 内置测试和 Electron 合约测试

tools/
  electron-asr-smoke.cjs       真实本地 base ASR 的 Electron 端到端验收
  electron-streaming-smoke.cjs  本地 fake ASR 的 Electron 流式回归

docs/
  local-rebuild-usage.md                       快速使用说明
  interview-assistant.md                       面试教练规则和模型 API 契约
  coding-assistant.md                          屏幕 Coding 题识别、模型 API 和隐私边界
  sbom.md                                      SBOM 生成与发布校验
  superpowers/specs/...-design.md              完整设计和安全边界
  superpowers/plans/2026-11-10-audio-capture-provider.md 音频实施计划
```

## 安全边界

本地重建版本遵循以下约束：

- Electron 使用 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`。
- Preload 只暴露 `window.localRebuild.invoke/onEvent/removeEventListener`。
- renderer 不接触 `require`、`ipcRenderer`、Node `process` 或任意命令执行接口。
- WAV 文件路径只来自系统选择器；仅受信任桌面窗口的主 frame 可调用 IPC。
- 麦克风仅允许 Dashboard 主 frame 在采集请求期间访问；摄像头、混合音视频、Overlay 和其他页面请求均拒绝。每次采集使用独立标识和有界 PCM 消息，不保存原始声音或设备 ID。
- 系统音频仅允许 Dashboard 主 frame 在待采集状态下申请 `display-capture`；`getDisplayMedia` 的视频轨道立即停止，只有有界单声道 PCM 进入 ASR，不保存桌面图像、原始音频或采集标识。
- 屏幕 OCR 只使用用户选定显示器的内存 PNG，固定无 shell 调用本地 Tesseract，结果通过临时事件返回；PNG 不显示、不写入截图预览或历史，OCR 文本也不持久化。
- 本地 API 只监听 `127.0.0.1`、`localhost` 或 `::1`。
- 认证失败、token 过期和 API 不可用会分别处理；HTTP 401 不会被误判成离线。
- Dashboard 和 Overlay 使用本地 CSP，事件内容通过 `textContent` 写入页面。
- 导航和重定向被拦截，外部窗口默认拒绝。
- Overlay 明确显示 `LOCAL MODE`，没有实现伪装进程、反检测或绕过用户可见性。
- 不提交原始安装包、完整 ASAR、native DLL/GStreamer 文件或真实账户 token。

## 离线 fallback

Electron 启动时会尝试启动本地 API。如果 API 因端口、权限或其他启动错误不可用，应用会进入离线模式：

- 使用本地确定性认证 fallback。
- 保留 session 状态机。
- 保留本地转写和建议 provider。
- 不访问原版云端服务。
- 离线 fallback 当前仅维持本次会话；local API 不可用时，新历史记录不能保证写入。

认证接口返回 4xx 时仍会向用户报告真实认证错误，不会错误地切换到离线模式。

## 原版静态逆向材料

原始安装包是 NSIS → 7z → Electron ASAR 结构。静态分析确认了：

- Electron 主进程、Preload、renderer bundle。
- `x-desktop-access-token` 和平台 Bearer token 流程。
- `chrome-extension://ipc/*` 本地协议路由。
- Recall Desktop SDK、`agent-windows.exe` 和 `libbot_desktop_rs.dll`。
- 屏幕/窗口/麦克风/系统音频采集路径。
- generic updater 配置和自动更新入口。

报告和证据：

- [`reports/interviewcoder-static-analysis-2026-11-09.md`](reports/interviewcoder-static-analysis-2026-11-09.md)
- [`evidence/artifact-metadata.txt`](evidence/artifact-metadata.txt)
- [`evidence/main-index-snippets.txt`](evidence/main-index-snippets.txt)
- [`evidence/desktop-sdk-snippets.txt`](evidence/desktop-sdk-snippets.txt)
- [`evidence/renderer-auth-snippets.txt`](evidence/renderer-auth-snippets.txt)
- [`evidence/native-strings.txt`](evidence/native-strings.txt)

原始安装包和大型解包文件只保留在本地分析目录，不纳入 Git。

## 下一阶段

本机已用隔离环境加载 `faster-whisper tiny`，并用一份带逐字参考文本的授权中文 WAV 完成真实推理和 loopback `/healthz`、`/transcribe` 验证；该样本 CER `0.5676`、WER `3.0`，识别质量仍未通过，需要更多清晰样本或更大模型。当前仓库不捆绑模型；未配置 loopback 服务时仍不会识别语音。SBOM 已在本机完成，生产代码签名仍待发布环境密钥。

Windows 原版动态验证已按要求记为待办并跳过，不阻塞上述标准能力开发。后续具备授权虚拟机时再进行：

1. 记录原版安装后的进程树、文件、注册表和自动启动项。
2. 捕获 `agent-windows.exe` 的 stdin/stdout JSON 行协议。
3. 观察屏幕、窗口、麦克风和系统音频采集的真实输入输出。
4. 对照平台 API、Recall 上传和实时转写请求。
5. 将已验证的行为逐项替换本地 deterministic provider。
6. 最后再考虑 Electron 打包和安装器生成。

完整设计见 [`docs/superpowers/specs/2026-11-09-interviewcoder-local-rebuild-design.md`](docs/superpowers/specs/2026-11-09-interviewcoder-local-rebuild-design.md)，使用说明见 [`docs/local-rebuild-usage.md`](docs/local-rebuild-usage.md)，本轮 ASR runtime setup 证据见 [ASR runtime setup 验证报告](reports/asr-runtime-setup-verification-2026-12-15.md)。

项目路线图和已跳过的 Windows 动态验证待办见 [`docs/ROADMAP.md`](docs/ROADMAP.md)。

## 最终验证

PCM/WAV 阶段证据见 [音频阶段验证报告](reports/audio-input-verification-2026-11-10.md)；麦克风实现、测试结果和未验证范围见 [麦克风阶段验证报告](reports/microphone-verification-2026-11-10.md)；屏幕 OCR 与系统音频实现见 [屏幕 OCR 与系统音频验证报告](reports/screen-ocr-system-audio-verification-2026-11-15.md)；OCR 合成图与生命周期见 [屏幕 OCR 真实验证报告](reports/screen-ocr-real-verification-2026-11-17.md)；本地能力诊断见 [本地能力诊断报告](reports/local-capability-preflight-verification-2026-11-17.md)；本地深度能力回归见 [本地深度能力回归报告](reports/local-capability-deep-verification-2026-11-18.md)；实时分段转写见 [实时分段 ASR 传输验证报告](reports/streaming-asr-transport-verification-2026-11-24.md)；可选 ASR 适配器见 [本地 ASR 验证报告](reports/local-asr-adapter-verification-2026-11-10.md)；ASR 生命周期见 [ASR supervisor 验证报告](reports/asr-supervisor-verification-2026-11-13.md)；面试教练见 [面试教练 API](docs/interview-assistant.md)；远程模型 API 转写见 [音频输入说明](docs/audio-input.md)；离线更新见 [离线签名更新与回滚](docs/offline-updates.md)；离线更新真实回归见 [本地离线更新真实回归](reports/offline-update-runtime-verification-2026-11-17.md)；会话备份见 [本地会话备份](docs/session-backup.md)；会话备份证据见 [备份验证报告](reports/session-backup-verification-2026-11-15.md)；SBOM 证据见 [SBOM 验证报告](reports/sbom-verification-2026-11-15.md)；bundle 验证见 [Linux bundle 报告](reports/linux-bundle-verification-2026-11-10.md)；系统音频探测见 [系统音频报告](reports/system-audio-capability-verification-2026-11-10.md)；物理设备检查见 [物理音频设备报告](reports/physical-audio-hardware-verification-2026-11-10.md)；本次只读硬件预检见 [音频硬件预检报告](reports/audio-hardware-preflight-verification-2026-11-15.md)；真实语音模型见 [真实语音 ASR 验证报告](reports/asr-real-speech-verification-2026-11-15.md)；beam size 参数见 [ASR beam size 验证报告](reports/asr-beam-size-verification-2026-11-16.md)；多样本参数矩阵见 [ASR benchmark 验证报告](reports/asr-quality-benchmark-verification-2026-11-16.md)；稳定性与生命周期见 [ASR runtime stability 验证报告](reports/asr-runtime-stability-verification-2026-11-17.md)；Windows/更新边界见 [边界验证报告](reports/windows-update-boundary-verification-2026-11-10.md)；faster-whisper 服务见 [ASR 服务报告](reports/faster-whisper-server-verification-2026-11-10.md)；运行时预检见 [ASR runtime 预检报告](reports/asr-runtime-preflight-verification-2026-11-13.md)；运行时依赖和模型下载预检见 [ASR 安装验证报告](reports/asr-runtime-install-verification-2026-11-15.md)；doctor 诊断和基准见 [ASR doctor 验证报告](reports/asr-doctor-verification-2026-11-15.md)；服务启动、健康检查、静音转写和清理见 [ASR runtime smoke 验证报告](reports/asr-runtime-smoke-verification-2026-11-15.md)。当前全量门禁为 394 项 Node 测试、61 项 Python 测试、131 个 JavaScript 文件语法检查、Linux bundle 清单校验和 Debian 包解包校验；历史验证报告保留各自运行时的测试计数，真实 Electron smoke、远程服务商接口、物理系统音频和生产 GPG 密钥仅在相应运行环境中验收。提交作者邮箱为 `19856850715@163.com`。
