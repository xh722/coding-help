# 项目路线图

## 证据等级约定

- **对应评测器**：有直接测试、协议或真实运行证据对应目标评测器，可以标记该边界已验证。
- **部分匹配**：只覆盖部分行为，或证据来自静态分析、合成设备、单样本或受限环境，只能标记部分验证。
- **未找到直接匹配**：没有直接证据，仍需授权设备、平台或目标样本验证，不把推测标记为完成。

## 待办

## 模型能力路线

- [x] **多协议模型 provider**：统一连接测试和文本回答请求，支持 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages；保留旧自定义 JSON endpoint 兼容路径。
- [x] **流式模型回答**：在不把 partial 写入会话历史的前提下，为面试教练和屏幕 Coding 答案增加增量显示、取消和超时清理；三种模型协议支持 SSE，旧 JSON endpoint 自动回退。
- [x] **手动面试题教练**：Dashboard 可直接粘贴面试问题，不启动音频也能调用本地规则或模型 API，支持知识库上下文、流式显示、取消、硬失败提示和远程失败后的本地回退提示。
- [x] **本地知识库检索**：Dashboard 可导入 Markdown/TXT/JSON/可选中文本 PDF 面经和项目资料；本地切片、关键词检索、上下文裁剪、启用开关、删除和持久化已完成。PDF 使用内置跨平台文本抽取器，扫描版 PDF 与向量检索仍待后续独立验收。未选择的文件、原始路径、截图和 API key 不进入模型请求。
- [x] **v0.7.0 第一阶段 OCR 面试闭环**：支持所选显示器的区域 OCR、坐标边界校验、OCR 文本编辑后重新分析，以及结构化代码答案一键复制；区域截图只在主进程内存中裁剪，不进入历史。
- [x] **v0.8.0 桌面隐私壳**：Windows/macOS 调用窗口内容保护，Dashboard 支持共享隐身和关闭到托盘，托盘提供 Boss Key、Dashboard/Overlay 显示控制，Linux 对不可靠的平台能力明确降级；全屏 OCR、Boss Key 和 Overlay 快捷键已注册并可回收。
- [x] **v0.8.0 拖拽选区 OCR**：透明置顶 picker 只返回当前所选显示器坐标，主进程完成边界校验和内存裁剪；picker 命令限制在 picker renderer，Dashboard 命令限制在 Dashboard renderer。
- [x] **v0.8.0 多模型并行 Coding 对比**：主模型之外支持最多 3 个备用模型，答案并行请求、结构化比较展示，API key 脱敏且不写入会话历史。
- [x] **v0.8.0 面试复盘与能力分析**：本地生成单次复盘和多次练习能力趋势，输出问题分类、评分、短板和下一步练习；不返回原始 transcript。
- [x] **v0.8.0 简历优化与求职管理**：本地规则版简历分析、目标岗位关键词和改写计划，加上持久化求职申请/Offer 看板；原文不保存，不把规则结果包装成模型或招聘保证。
- [x] **v0.8.1 求职看板工作流**：申请和 Offer 支持本地编辑、状态流转、下一步日期、申请关联、备注与岗位链接；Offer 提供截止日期倒计时、临近和逾期提示；删除操作要求确认。
- [x] **v0.8.2 知识库来源可追溯**：模型提示继续只接收有界命中片段，Dashboard 额外展示去重后的标题、脱敏文件名和匹配分；来源元数据不包含原文、原始路径或 API key。
- [x] **v0.8.3 能力趋势可视化**：Dashboard 展示最近 12 次已保存练习的本地总体分数、日期和题量，使用无依赖趋势条，不返回 transcript 原文。
- [x] **v0.8.4 隐私状态中心与本地清理**：Dashboard 展示共享隐身实际状态、本地会话/知识库/求职/模型数据计数和远程数据流提示；一键清理会话历史、知识库、求职数据、模型/API key、登录凭据并撤销内存 token，保留隐身与托盘偏好；清理结果不回显 API key。
- [x] **v0.8.5 按问题历史复盘**：以题目检测或最终转写建立问题边界，Dashboard 展示逐题题型、回答/教练/Coding/来源/错误状态、短板和下一步；题目文本、回答文本、代码、截图、来源原文和模型响应不进入复盘结果；运行时 Coding 事件只持久化脱敏计数与状态元数据。
- [x] **v0.9.0 功能分离模型 Profile**：面试教练、Coding 答案和远程转写分别配置 endpoint、API key、模型名和协议；旧 flat 配置、旧环境变量和 Coding comparison alternates 自动兼容迁移；公共 IPC/UI 只返回脱敏状态。
- [x] **v0.9.1 Overlay 交互隐私控制**：Overlay 支持持久化鼠标穿透模式，主进程通过 `setIgnoreMouseEvents` 统一控制；Dashboard 会显示应用状态，快捷键仍可隐藏/恢复窗口。
- [x] **v0.9.4 安装后即用、多显示器 OCR 与共享隐身稳定性**：首次打开自动进入本地工作区，保留手动登录入口；Interview Profile 可一键复用到其他 Profile；截图、全屏 OCR、Focused OCR 和拖拽选区支持选择任意已枚举显示器；显示器热插拔自动刷新，区域选择器在目标显示器变化时安全失效，截图按目标显示器尺寸请求缩略图；共享隐身开关会同步已打开的临时选区窗口。
- [x] **v0.9.11 Linux Electron smoke 自动本地登录兼容**：tag 必须与 `package.json` 版本精确匹配；Linux、Windows job 分别校验自己的发布资产集合；Release job 合并后校验 9 个发布资产、SBOM、bundle/installer manifest 和完整 `SHA256SUMS` 覆盖；主进程把 `screen` 监听延迟到 `app.ready` 后，release tag 校验隔离 runner 环境，Linux/Windows packaged Electron smoke 允许慢启动、自动本地登录和失败诊断；Windows Release staging 会把版本化构建清单规范化为实际上传的安装器文件名。
- [x] **v0.9.12 官方 Release 更新检查**：Dashboard 手动访问项目 GitHub Release API，按当前 Linux/Windows x64 平台匹配安装包，严格校验 HTTPS 下载 URL 后交给系统浏览器；不保存网络配置、不发送模型数据、不后台轮询、不静默安装。
- [x] **v0.9.14 自动 OCR 变化检测**：Dashboard 可手动开启 2/3/5/10 秒屏幕检查；主进程只对归一化文本变化触发 Coding 请求，重复题目不重复消耗模型 API，新题目会取消旧生成；watcher 默认关闭，停止、退出登录和退出应用都会清理，截图、OCR 文本和变化指纹不写入历史。
- [x] **v0.9.13 Coding 答案恢复与交互完善**：模型失败保留脱敏错误码和可读原因；Dashboard 支持使用原题一键重试、复制完整结构化回答，并可把多模型对比中的可用结果直接设为主答案；不把题目、代码或模型原文写入会话历史。
- [x] **v0.9.17 交付体验收敛**：模型 Profile 明确区分未配置、配置不完整、未保存和连接成功/失败；未保存修改会阻止连接测试，已保存且未变化的 Profile 会持久化脱敏连接状态并在配置变化后自动失效；Windows 首次运行、SmartScreen、校验和与排错文档进入仓库和 portable 包；诊断卡片可复制不含密钥、题目、截图、音频和原始路径的安全报告；更新卡片支持 Windows 安装器和 portable 下载。

## 后续执行清单（按顺序）

- [x] **1. 设备热插拔与选择器可靠性**：监听浏览器 `devicechange`、刷新设备名称、处理拔出中的设备并保持权限边界；合成设备和单元测试已完成。
- [x] **2. 桌面打包与可复现发布检查**：加入 Electron runtime bundle、SHA-256 资源清单、启动检查和 Linux CI 构建产物验证；不发布原版安装器或 native 文件。
- [x] **3. 系统音频能力探测**：探测当前平台是否提供回放采集，明确潜在路径、拒绝原因和 UI 状态；没有平台实现时保持安全的不可用结果。实际采集仍待平台验收。
- [x] **3a. 系统音频采集接入**：Dashboard 选择系统音频后由 `getDisplayMedia` 建立音频流，立即停止视频轨道，复用 PCM Worklet/ASR，接入暂停、恢复、停止、错误和 `display-capture` 权限门控；真实平台回放样本仍待验收。
- [x] **3b. 屏幕 OCR**：快捷键 `CommandOrControl+Shift+O` 和 Dashboard 按钮捕获选定显示器的全屏 PNG，在内存中调用固定 Tesseract argv；Tesseract 与中英文语言包已通过本机合成图验证，真实屏幕捕获和 Electron smoke 仍待有显示服务的环境验收。
- [x] **3c. 本地 ASR 稳定性验收工具**：`asr:stability` 使用合成静音重复检查 loopback 健康、请求延迟、状态计数、最终健康状态和退出清理；它不替代真实语音质量、物理设备或平台权限验收。
- [x] **3d. OCR 合成图回归与结果生命周期**：`ocr:verify` 使用固定合成 PNG 运行真实 Tesseract，只输出字符数/耗时/匹配状态；主进程拒绝并发 OCR，失败后允许下一次重试。
- [ ] **4. 具体本地 ASR 模型服务**：在用户授权并部署 Whisper/Vosk 等模型服务后，接入已完成的 loopback 协议并验证语言、延迟和错误恢复；`faster-whisper tiny/base` 已完成真实模型、loopback 和桌面 supervisor 验证，`start:asr` 已可一条命令配置桌面端，但识别质量仍需更多带逐字参考的样本验收。
- [x] **4c. 本地 ASR runtime setup**：`asr:setup` 默认只检查当前 Python 环境；显式传入 `--install` 才创建 `.runtime/asr-venv` 并安装锁定的 `faster-whisper` 依赖，显式传入 `--allow-model-download` 才允许命名模型下载；成功后输出 loopback 启动命令，但不把模型或服务打进仓库。
- [x] **4a. 实时分段 ASR 传输**：loopback provider 按 5 秒窗口、500ms 音频重叠串行请求，录音中输出累计 partial、停止时输出去重 final；待处理窗口、累计文本、超时和停止取消均有硬上限。实际模型部署和识别质量仍属于 4 的待办。
- [x] **4b. 流式转写 UI 与历史边界**：partial 在 Dashboard 中更新单一实时行，final 到达时替换临时行；partial 不写入会话历史，避免累计文本造成长会话膨胀；`smoke:streaming` 提供有 fake ASR 的 Electron 回归入口。
- [x] **4d. 远程模型 API 转写**：Dashboard 保存的模型 API 可自动推导 OpenAI-compatible `/audio/transcriptions` endpoint，使用有界 multipart WAV 分段、Bearer key、超时、排队上限、去重和固定错误；具体服务商的真实音频接口兼容性仍需逐家验收。
- [ ] **5. 真实硬件验收**：在授权 Linux/Windows/macOS 设备验证权限、设备切换、拔插、暂停恢复和长时间运行。
- [ ] **6. Windows 动态行为对照**：使用授权 Windows 虚拟机运行原版 preflight，记录 agent、采集和网络边界；当前环境跳过。
- [x] **7. 离线更新适配器**：本地 manifest、GPG detached signature、归档哈希、tar 路径检查、原子 current/previous 切换和 rollback 已完成；原版更新服务器兼容仍待动态证据。
- [x] **7a. 离线更新真实运行时回归**：`update:verify` 在隔离临时目录生成一次性 GPG key，使用真实 `gpg`/`tar` 验证两版 manifest、签名、归档哈希、安装和 `current/previous` 回滚；不接触生产密钥或网络。
- [x] **7b. 本地能力诊断**：`local:preflight` 汇总 OCR、音频硬件、ASR 模型和更新工具状态，使用固定状态码和脱敏 JSON；`--strict` 可作为本地发布前置门禁。
- [x] **7c. 本地深度能力回归**：`local:preflight --deep` 在同一份脱敏报告中运行 OCR 合成图回归和离线更新安装/回滚回归，区分工具可用与端到端回归状态；ASR 模型和物理音频仍按真实环境单独验收。
- [x] **7d. Dashboard 本地能力诊断**：新增 `capabilities.get` IPC 和 Local capabilities 卡片，显示 OCR、音频、ASR、离线更新状态；ASR 缺失模型时提示 `WHISPER_MODEL` 与 loopback 配置，不输出敏感路径。
- [x] **7e. ASR 配置诊断体验**：Dashboard 增加 Demo/Loopback 模式、回环 endpoint、模型目录和服务命令状态；提供通用启动命令复制按钮，诊断结果只暴露脱敏状态，不保存或下载模型。

- [ ] **Windows 动态验证**：使用授权 Windows x64 虚拟机运行 `tools/windows-dynamic-preflight.ps1`，再观察原版安装器、`interviewcoder.exe`、`agent-windows.exe`、录音/屏幕采集、stdin/stdout 协议和网络边界。
  - 状态：已记录，当前跳过。
  - 阻塞条件：当前工作环境是 Linux，没有 Windows 虚拟机或真实音频设备；本地 Electron 可使用独立 Xvfb 虚拟显示验证。
  - 入口：[Windows 动态验证 Runbook](dynamic-validation/windows-interviewcoder-runbook.md)

- [ ] **物理麦克风与平台验收**：标准浏览器麦克风采集已实现；待在真实 Linux/Windows/macOS 设备验证系统权限、设备切换、拔插和长期运行。合成设备测试不代表硬件验证。
- [ ] **系统音频平台验收与 Windows 原版采集对照**：本地系统回放采集已接入；仍需在 Linux PipeWire、Windows display-media、macOS System Audio Recording 上验证真实样本，并继续跳过未授权的原版 agent 动态对照。
- [ ] **具体本地 ASR 模型**：loopback HTTP 适配器、WAV 封装、超时和返回校验已完成；待选择、授权并在本机部署实际 Whisper/Vosk 等模型服务。仓库不下载或捆绑模型。
- [x] **离线更新链**：`build:update`、`apply-update.cjs` 和 `docs/offline-updates.md` 已完成本地签名、完整性、原子切换、失败清理和回滚；网络下载、自动更新和原版 generic updater 仍未接入。
- [x] **本地会话备份**：`session.export`/`session.import` 和 Dashboard 导入/导出已完成版本化 JSON、敏感字段清理、认证保护、主进程 schema 校验和冲突整批拒绝；跨版本迁移仍未开放。
- [x] **SBOM 与发布清单**：`npm run sbom` 生成 CycloneDX 1.5，Linux/Windows bundle、Debian 和 installer checker 会校验依赖、版本、来源提交和文件哈希；Release job 还会生成覆盖全部发布资产的 `SHA256SUMS`；生产代码签名仍待发布密钥。
- [x] **Linux 可安装桌面包**：生成 Debian x64 包，提供 `/opt` bundle、系统启动器和桌面入口，并在 CI 解包复验 manifest；代码签名和自动更新仍未完成。
- [x] **Windows x64 portable 发布包**：GitHub Windows runner 安装并裁剪 Tesseract runtime，内置 `eng`/`chi_sim` 语言数据，构建后通过 bundle checker、平台资产门禁和真实 Electron smoke；代码签名和自动更新仍未完成。
- [x] **Windows x64 可安装发布包**：从同一个已校验 bundle 生成 Inno Setup 安装器，创建开始菜单/桌面快捷方式和卸载入口；Windows CI 会在临时目录真实安装、运行 packaged Electron smoke、卸载并检查 runtime 清理，再由合并 Release job 校验安装器清单和全量校验和；代码签名和自动更新仍未完成。
- [x] **本地 ASR 生命周期管理**：可选 supervisor 以 loopback `/healthz` 为就绪条件，使用无 shell 的 JSON argv 启动子进程，有限重试、静态错误、SIGTERM/SIGKILL 清理和状态暴露均有自动化测试；实际模型和识别质量仍未验证。

## 后续目标与完成条件

1. **真实本地 ASR**
   - 安装 `services/local-asr/requirements.txt` 中的依赖，并准备用户授权的 Whisper/Vosk 模型目录。
   - 运行 `/healthz` 和 `/transcribe`，用真实语音样本验证语言、空音频、超时、模型错误和重复会话。
   - 记录识别延迟、CPU/内存占用和错误恢复；没有模型或只有固定 fixture 时不能标记完成。

2. **物理音频设备**
   - 在真实 Linux、Windows 或 macOS 设备验证权限申请、设备枚举、拔插、设备切换、暂停/恢复和长时间采集。
   - 保存不含原始音频和设备隐私信息的验收报告；合成设备测试只能作为自动化回归。

3. **系统音频边界**
   - 在具备平台权限的环境验证桌面回放采集的实际样本是否能进入受控 provider。
   - 分别记录 Windows display-media、Linux PipeWire、macOS System Audio Recording 的权限和失败行为。
   - 保持 Dashboard-only 权限边界，未通过实际样本验证前只报告 `potential` 或 `unavailable`。

4. **Windows 原版动态对照**
   - 使用授权 Windows x64 VM，先执行 preflight 的样本 SHA-256 检查，再记录安装器、主进程、`agent-windows.exe` 和 DLL 的进程/文件/注册表边界。
   - 捕获并脱敏 stdin/stdout JSON 行协议、录音/屏幕采集生命周期和网络请求；任何 hash 不匹配都停止动态阶段。

5. **更新链兼容性**
   - 取得授权的 manifest、签名公钥、安装包和失败样本，验证版本选择、签名校验、断点/重试和回滚。
   - 在证据足够前不接入原版 generic updater URL；最终实现必须有离线签名失败和回滚测试。

6. **可安装桌面发布物**
   - 在 Linux bundle 之外生成可安装格式，并验证启动、卸载、资源完整性和最小权限。
   - 之后再处理 Windows/macOS 安装包和代码签名；每种平台都必须有对应 CI 或授权机器上的 smoke 证据。

## 已完成

- [x] Electron Dashboard、Overlay 和安全 Preload bridge。
- [x] 本地认证、refresh/logout、过期 token 和 offline fallback。
- [x] local API、session 状态机、转写/建议/capture provider。
- [x] 平台中立音频 capture provider、PCM 转写输入和会话生命周期接线。
- [x] 截图结果在 Dashboard 中预览。
- [x] 端到端测试、Node 语法检查、GitHub CI 基线。

- [x] Dashboard 选择本地 WAV、显示 PCM 输入状态和统计；连续会话与退出清理。
- [x] 真实 Electron/Xvfb smoke：登录、暂停/恢复、完整文件传输、历史和第二次会话。
- [x] 标准麦克风选择、点击 Start 后申请访问、AudioWorklet PCM 分块、暂停释放/恢复重连、退出和失败清理。
- [x] 麦克风权限及 IPC 约束；合成麦克风真实 Electron 验证，含摄像头/Overlay/非采集状态拒绝。
- [x] 可选 loopback ASR 适配器：仅允许 localhost/127.0.0.1/::1，默认关闭，失败不泄漏响应内容。
- [x] 设备变更监听与选择器回退；Linux x64 runtime bundle、SHA-256 manifest 和 bundle smoke。
- [x] 系统音频只读能力探测；不会申请屏幕/摄像头权限或启动音频流。
- [x] 系统音频实际采集接入：display-media 音频 handshake、视频轨道即时释放、PCM 送入 ASR、Dashboard-only 权限和错误清理。
- [x] 所选显示器屏幕 OCR：快捷键、全屏内存 PNG、Tesseract 有界 provider、结果状态、热插拔刷新和无历史持久化。
- [x] 本地 ASR 协议参考 fixture：真实 loopback HTTP、WAV 校验和固定响应；不冒充实际语音识别模型。
- [x] 可选 `faster-whisper` loopback 服务骨架、模型缺失 503、WAV 校验和 CPU/int8 配置；实际模型部署和准确率验收仍未完成。
- [x] ASR runtime 预检：模型和依赖缺失时返回明确的未验证状态，成功加载本地模型才返回通过；实际语音质量验收仍未完成。
- [x] ASR runtime 预检下载边界：`--allow-model-download` 只对命名模型开启下载，默认路径和已有本地目录保持离线加载；下载失败仍返回退出码 2。
- [x] ASR runtime 实际 smoke：`asr:smoke` 可启动隔离 Python 环境中的 `faster-whisper tiny`，验证 loopback `/healthz`、静音和授权语音 `/transcribe` 以及退出清理；多样本识别质量仍待完成。
- [x] 真实桌面 ASR smoke：`smoke:asr` 使用授权 WAV 和本地 base 模型覆盖文件选择、supervisor 就绪、`LOCAL ASR · loopback`、非 demo final、历史隐私和退出清理；多样本识别质量仍待完成。
- [x] ASR runtime doctor：提供依赖/模型诊断、可选 PCM WAV 重复推理统计、进程 CPU/峰值 RSS 资源指标、参考文本 CER/WER 和 JSON 报告；不输出原始转写文本，已有一例授权语音指标，质量门槛和多样本稳定性仍待完成。
- [x] ASR runtime stability：使用有界合成静音循环验证 loopback 服务重复请求、首尾健康检查、延迟统计、固定错误和退出清理；该证据不代表真实语音准确率或物理音频设备通过。
- [x] Linux bundle 发布门禁：CI 可锁定来源提交 SHA，清单不匹配时拒绝验收；签名、更新下载和回滚仍未实现。
- [x] Debian x64 可安装包：`build:deb`/`check:deb` 验证包元数据、启动器、桌面入口和内部 bundle 清单。
- [x] 物理硬件只读预检：`audio:preflight` 检查 `/dev/snd`、ALSA、PulseAudio 和显示环境，不打开录音流；当前容器无可用设备，物理验收仍阻塞。
- [x] Windows preflight 静态安全加强：默认核对授权样本 SHA-256，hash 不匹配时拒绝进入动态阶段；实际 Windows 运行仍阻塞。
