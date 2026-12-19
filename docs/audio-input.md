# 本地麦克风 / 系统音频 / PCM / WAV 输入

标准麦克风、系统回放、音频文件和 PCM 数据已接入桌面会话；默认转写器是演示实现，**不会识别语音**。如配置 loopback ASR 服务或 Dashboard 中的远程模型 API，应用会在会话进行时按有界窗口发送 PCM WAV，显示 partial，并在停止时输出合并后的 final。Dashboard 会用同一行更新累计 partial，final 到达时替换临时行；partial 不写入会话历史，避免长会话重复保存累计文本。系统音频的真实平台权限、回放样本和 Windows 原版 agent 对照仍需在授权硬件/虚拟机验收。

## 可选本地 ASR

仓库不捆绑模型，也不会自动连接公网服务。启动桌面应用前设置环境变量：

```bash
CODING_HELP_TRANSCRIPTION_URL=http://127.0.0.1:43123/transcribe npm start
```

只接受 `http`/`https` 的 `localhost`、`127.0.0.1` 或 `[::1]`，不接受 URL 用户名、密码或公网域名。应用在会话结束时以 `audio/wav` POST 单个 PCM WAV，包含标准 RIFF/PCM 头；服务应返回 JSON：

```json
{"text":"recognized text"}
```

实时转写默认使用 5 秒音频窗口和 500ms 前向重叠，窗口严格串行提交，避免同时占用多个本地模型推理任务。每个成功窗口会产生累计 partial；停止时等待已排队窗口并输出一次 final。partial 只广播给 Dashboard/Overlay，不进入会话历史；final、suggestion 和生命周期事件才会持久化。重叠文本按英文字符或中文字符前后缀去重。最多保留 3 个待处理窗口；模型持续慢于输入时会取消请求并返回固定 `TRANSCRIPTION_BACKPRESSURE`，不会无限堆积 PCM。

返回文本会去除首尾空格并限制单次及整场累计长度；空响应、非 JSON、HTTP 错误、网络错误和超时都会产生固定错误提示。请求不会跟随重定向，响应体有 256 KiB 上限；原始响应、服务地址中的凭据和音频内容不会写入历史。暂停期间不接收新 PCM，已完成窗口的最新结果在恢复后显示；停止会取消不再需要的请求，旧会话的迟到响应不会写入新会话。状态栏会显示 `LOCAL ASR · loopback` 或 `REMOTE ASR · model API`；未配置或配置无效时显示 `DEMO · no speech recognition`。

该适配器只定义本地服务协议，不代表仓库已包含 Whisper/Vosk 等识别模型。模型服务的安装、模型文件、语言设置和准确率由用户自行负责。

## 远程模型 API 转写

如果不想安装 Python、Whisper 或本地模型，首次启动后在 Dashboard 的 **MODEL API / Connect your model profiles** 的 `Transcription / OCR` 区块填写 endpoint、API key 和模型名即可。应用优先使用显式配置的 `CODING_HELP_TRANSCRIPTION_URL` loopback 服务；没有该环境变量时，保存的 Transcription Profile 会启用远程转写。

远程 provider 支持 OpenAI-compatible 音频转写接口：

- `https://api.example/v1/chat/completions` 自动推导为 `https://api.example/v1/audio/transcriptions`。
- `https://api.example/v1` 自动推导为 `https://api.example/v1/audio/transcriptions`。
- 已经是 `/audio/transcriptions` 或其他自定义路径时保持原路径。
- 请求使用 `multipart/form-data`，字段为 `file`、`model`（如果填写）和 `response_format=json`，API key 使用 Bearer header。
- 仍使用 5 秒窗口、500ms 重叠、最多 3 个排队窗口、30 秒请求超时和有界响应；错误只显示固定错误码，不显示远程响应正文。

启用后，麦克风或系统音频会离开本机并发送到填写的 endpoint；WAV 分段、API key、设备路径和完整响应不会写入会话历史。具体服务商是否支持音频模型、字段名和模型名，需要使用对方文档进行一次真实接口验收。

仓库提供一个协议 fixture 方便验收链路：

```bash
npm run asr:fixture
CODING_HELP_TRANSCRIPTION_URL=http://127.0.0.1:43123/transcribe npm start
```

fixture 只校验 PCM WAV 并返回固定文本，**不是语音识别模型**；它用于确认 loopback、WAV、超时和错误处理。实际识别需要替换成用户部署的 Whisper/Vosk 等服务。

如果用户已安装 `faster-whisper` 并拥有本地模型目录，可以运行仓库提供的可选服务：

```bash
python3 -m pip install -r services/local-asr/requirements.txt
WHISPER_MODEL=/path/to/model npm run asr:faster-whisper
CODING_HELP_TRANSCRIPTION_URL=http://127.0.0.1:43123/transcribe npm start
```

runtime 和模型准备好后，也可以直接由仓库启动器配置桌面端真实 ASR；它不会下载模型，默认优先使用 `.runtime/asr-venv`：

```bash
npm run start:asr -- --model /absolute/path/to/model
```

启动器会自动设置 `CODING_HELP_TRANSCRIPTION_URL`、`CODING_HELP_ASR_COMMAND` 和 `WHISPER_MODEL`，并把服务交给桌面端 supervisor 按需启动。要传 Electron 参数时，将参数放在独立的 `--` 后：

```bash
npm run start:asr -- --model /absolute/path/to/model -- --disable-gpu
```

启动服务前可以先运行本地模型预检：

```bash
WHISPER_MODEL=/path/to/model npm run asr:preflight
```

预检只使用本地文件；依赖、模型目录或模型加载失败会返回 `NOT VERIFIED` 和退出码 2，不会被当成通过。

如果模型尚未落盘，也可以显式检查一个命名模型。该模式会允许 `faster-whisper` 访问模型仓库，默认仍不会联网：

```bash
WHISPER_MODEL=tiny npm run asr:preflight -- --allow-model-download
```

只有同时传入 `--allow-model-download` 时才会尝试下载命名模型；已有本地模型目录即使带上该开关仍使用 `local_files_only=True`。网络失败、模型缺失或依赖不完整统一返回退出码 2，并输出 `NOT VERIFIED`。模型下载缓存由 `huggingface-hub` 管理，建议在验证时设置 `HF_HOME` 到用户明确选择的目录。

需要记录加载和推理耗时时，可以运行本地诊断命令：

```bash
source /path/to/venv/bin/activate
WHISPER_MODEL=/path/to/model npm run asr:doctor
WHISPER_MODEL=/path/to/model npm run asr:doctor -- --audio /path/to/sample.wav --json
WHISPER_MODEL=/path/to/model npm run asr:doctor -- --audio /path/to/sample.wav --repeat 3 --json
WHISPER_MODEL=/path/to/model npm run asr:doctor -- --audio /path/to/sample.wav --expected-file /path/to/reference.txt --json
WHISPER_MODEL=/path/to/model npm run asr:doctor -- --audio /path/to/sample.wav --beam-size 8 --json
WHISPER_MODEL=/path/to/model npm run asr:smoke -- --json
WHISPER_MODEL=/path/to/model npm run asr:smoke -- --audio /path/to/sample.wav --beam-size 8 --no-vad-filter --json
```

诊断报告只输出 provider、依赖版本、模型来源、加载耗时、音频格式、语言、推理耗时、转写字符数，以及进程 CPU 用户/系统耗时和峰值 RSS 内存，不输出原始转写文本或音频内容；`--audio` 仍只接受整数 PCM WAV。`--repeat N` 会重复音频推理并在 JSON 中报告平均、最小、P95 和运行次数，默认只运行一次。`--beam-size` 接受 1–10 的整数，默认是 5；它只调整 faster-whisper 的搜索宽度，不改变 VAD 默认开启状态。传入 `--expected-text` 或 UTF-8 的 `--expected-file` 后，报告还会给出首轮推理的 CER/WER 和参考/假设文本计数；工具会统一大小写和空白，但不会打印参考文本或模型转写。命名模型下载需要同时传 `--allow-model-download`，默认保持离线。资源指标在当前平台可用时报告，否则标记为不可用。

需要比较多份授权样本时，为每份音频准备一个对应的逐字参考文本，再写一个只包含路径的 manifest：

```json
{
  "samples": [
    {"audio": "/path/to/clear.wav", "reference": "/path/to/clear.txt"},
    {"audio": "/path/to/noisy.wav", "reference": "/path/to/noisy.txt"}
  ]
}
```

运行有界矩阵：

```bash
WHISPER_MODEL=/path/to/model npm run asr:benchmark -- --manifest /path/to/samples.json --beam-sizes 1,5,10 --vad both --repeat 2 --json
```

`asr:benchmark` 最多接受 32 份样本、每份参考文本最多 20,000 个字符；默认比较 beam `1/5/10` 和 VAD 开/关。报告只包含样本序号、格式、语言、CER/WER、延迟、CPU/RSS 等指标，不输出音频路径、参考文本或模型转写。单样本或少量样本只能用于参数趋势，不能直接证明中文识别质量通过。

如果暂时没有新的人工录音，可以先验证本地服务的重复请求和退出清理：

```bash
WHISPER_MODEL=/path/to/model npm run asr:stability -- --iterations 5 --json
WHISPER_MODEL=/path/to/model npm run asr:stability -- --audio /path/to/sample.wav --iterations 10 --beam-size 5 --json
```

`asr:stability` 默认发送合成的 1 秒静音 WAV，先检查 `/healthz`，再重复发送有界次数的 `/transcribe`，最后再次检查健康状态并清理服务进程。报告只包含成功/失败计数、HTTP 状态计数、语言、音频格式、平均/最小/P95 延迟、当前探测进程资源和清理状态，不包含转写文本、音频路径、模型路径或异常正文。该命令验证服务生命周期和稳定性，不验证语音识别准确率；真实麦克风、系统音频和平台权限仍需硬件验收。

一份授权中文 WAV 已完成真实 `faster-whisper tiny` 和 loopback 验证，结果见 [真实语音 ASR 验证报告](../reports/asr-real-speech-verification-2026-11-15.md)。该样本 CER/WER 偏高，因此报告只证明模型调用链和服务协议可用，不代表中文识别质量已经通过。

需要同时验证服务生命周期和 loopback HTTP 协议时，运行 `asr:smoke`。它会在本机启动仓库内的 `faster_whisper_server.py`，轮询 `/healthz`，发送指定或生成的 1 秒静音 WAV 到 `/transcribe`，最后清理服务进程。默认仍只使用本地模型；命名模型只有显式传 `--allow-model-download` 才允许下载。报告会脱敏为状态、语言、格式和文本字符数，不输出原始转写文本、模型路径或服务异常。

如果希望桌面应用负责服务生命周期，可以额外提供命令的 JSON argv 数组。应用只会调用数组中的第一个元素和参数，不经过 shell；启动前会轮询 loopback `/healthz`，失败时最多重试，退出应用时发送 `SIGTERM` 并在超时后清理子进程：

```bash
export CODING_HELP_TRANSCRIPTION_URL=http://127.0.0.1:43123/transcribe
export CODING_HELP_ASR_COMMAND='["python3","services/local-asr/faster_whisper_server.py"]'
export WHISPER_MODEL=/path/to/model
# 可选：语音分段吞字时关闭仓库服务的 VAD 过滤
export CODING_HELP_ASR_NO_VAD_FILTER=1
npm start
```

配置 supervisor 后，点击 **Start** 前必须先通过健康检查；服务无法启动时会保持 idle 并显示固定的本地服务不可用错误，不会伪造转写结果。`audio.get-status` 会额外返回 `asrService` 的 `state`、进程号和尝试次数，但不会返回命令、模型路径、响应正文或异常文本。未设置 `CODING_HELP_ASR_COMMAND` 时仍使用原来的外部 loopback 服务或演示模式。

`CODING_HELP_ASR_NO_VAD_FILTER=1` 只会在命令参数包含当前仓库的 `services/local-asr/faster_whisper_server.py` 时追加 `--no-vad-filter`；自定义外部命令保持原样，避免应用擅自改写第三方服务参数。

桌面 supervisor 需要在 JSON argv 中显式传入 beam size，例如 `CODING_HELP_ASR_COMMAND='["python3","services/local-asr/faster_whisper_server.py","--beam-size","8"]'`；应用不会替外部命令追加该参数。

服务默认使用 CPU `int8`、4 个 CPU 线程、beam size 5 和 VAD 过滤，只监听 loopback；也可设置 `WHISPER_DEVICE`、`WHISPER_COMPUTE_TYPE`。启动服务或 `asr:smoke` 时可传 `--beam-size 1..10` 做本机参数对比。对语音样本如果发现分段边界吞字，可显式给服务传 `--no-vad-filter`，默认行为保持不变。服务严格校验 PCM WAV 和 `Content-Length`，限制并发与推理资源。模型路径缺失、依赖未安装或模型加载失败时服务仍可启动用于 `/healthz` 诊断，但返回 503，不会返回固定文本或伪造识别。需要允许下载命名模型时显式传 `--allow-model-download`，仓库不会替用户下载模型。

## 使用麦克风

1. 登录后点击 **Use microphone**，从 **Microphone device** 中选择设备；通常可保留 **Default microphone**。**Refresh devices** 仅枚举设备，不开始录音。系统报告耳机、USB 麦克风等变化时列表会自动刷新；如果当前设备被拔出，界面会清除选择并提示回退到 Default microphone。尚未授权时系统可能不提供设备名称。
2. 点击 **Start** 才申请麦克风访问。界面先显示 **Requesting microphone access**，准备完成后显示 **Microphone active** 和接收统计。系统提示授权时，允许该本地应用使用麦克风。
3. **Pause** 关闭音轨和 AudioContext；**Resume** 重新申请并建立采集，不补录暂停期间的声音。运行或暂停时，输入源和设备选择被锁定。
4. **Stop**、**Sign out**、关闭 Dashboard、刷新页面或退出应用都会结束采集。设备断开、处理器失败或处理速度不足会终止会话并提示错误。
5. 拒绝权限、设备被占用或找不到设备时，检查系统设置，必要时停止后刷新设备列表，重新开始。等待权限或初始化超过 30 秒会自动取消；取消之后才到达的授权结果也会立即关闭音轨。

麦克风模式只采集用户选择的麦克风，不采集系统回放、摄像头或屏幕声音。Dashboard 的 **Check system audio** 仍是只读探测，不申请 display 权限；选择 **Use system audio** 后，点击 **Start** 才会请求 `getDisplayMedia({ video: true, audio: true })`。视频轨道会立即停止，音频轨道经 AudioWorklet 下混为单声道 PCM，再通过主进程送入同一个转写 provider。系统音频不回放到扬声器，不上传或保存原始 PCM；历史中只保存生命周期、格式和统计，不包含设备 ID、采集标识或桌面图像。

实现通过 Chromium 的标准 `getUserMedia` 获取音频，AudioWorklet 下混为单声道 16-bit little-endian PCM。请求 16kHz，界面记录实际协商采样率；每块约 20ms。IPC 每包不超过 16384 字节，队列最多 4 个等待块及 1 个在途块，过载直接停止并提示，不静默丢块。

权限仅允许正在申请/运行采集的 Dashboard 主 frame 访问 audio；摄像头、混合 audio/video、Overlay、其他 URL 和子 frame 均拒绝。主进程同时安装 [Electron permission check/request handlers](https://www.electronjs.org/docs/latest/api/session)，并核对采集标识、顺序、PCM 类型和长度。浏览器处理流程参见 [AudioWorkletProcessor.process](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorkletProcessor/process)。

Electron 的桌面音频路径依赖平台：Windows 可使用 display-media loopback，Linux 依赖 PipeWire 和用户选择器，macOS 14.2+ 需要 System Audio Recording 权限；官方文档还说明 macOS 权限缺失时可能得到没有样本的 ended 音轨。因此本项目把探测结果标为 `potential`，只有真实 `getDisplayMedia` 音轨完成 handshake 后才进入 `active`。参考 [Electron desktopCapturer](https://www.electronjs.org/docs/latest/api/desktop-capturer)。

本阶段使用 Linux + Chromium 合成麦克风验证链路，**没有实测物理麦克风，也没有验证 Windows/macOS 系统权限和设备兼容性**。

授权设备上的只读检查可以运行：

```bash
npm run audio:preflight -- --json
```

该命令只检查 `/dev/snd`、ALSA `arecord -l`、PulseAudio source 列表和显示环境，不打开录音流、不读取设备名称、不保存音频；没有硬件时返回退出码 2 和固定的 `NOT VERIFIED` 状态。

## 在桌面端使用

1. `npm ci` 后执行 `npm start`，使用 `local-dev@example.com` / `local-dev-password` 登录。
2. 点击 **Choose WAV file**，在系统文件选择器中选择本地 PCM WAV。取消选择会保留之前的输入。
3. 点击 **Start**。界面显示文件名、采样率、声道数、位深、接收块数和字节数。选择文件本身不会开始采集。
4. **Pause / Resume** 控制音频流和演示转写器；运行中不能切换音频源。
5. 输入到达文件末尾时停止送入 PCM；演示结果显示已接收的字节数。点击 **Stop** 结束会话、保存 final 和生命周期历史，并释放音频源。
6. 停止后可以选择另一个文件、启动新会话。**Use demo PCM** 使用三秒合成静音数据，不访问麦克风。

本模块只读取和分块送入音频，不提供扬声器播放。音频生命周期和演示结果进入会话历史；原始 PCM、文件完整路径和音频内容不写入历史或 renderer 事件。原文件不会被修改。

## 系统音频与屏幕 OCR

选择 **Use system audio** 后再点击 **Start**，Dashboard 主 frame 才会请求 `display-capture`。renderer 调用 `getDisplayMedia` 时必须同时声明 `video: true` 和 `audio` 约束；拿到流后立即停止所有视频轨道，只保留音频轨道。音频经过同一个 `pcm-worklet.js` 下混为单声道 16-bit little-endian PCM，进入与麦克风相同的转写 provider。Pause、Stop、刷新 Dashboard、退出登录、音频轨道 `ended`、权限拒绝和队列过载都会释放流、AudioContext 和采集标识。

主进程只接受 Dashboard 主 frame 发来的 `audio.system-ready`、`audio.system-chunk` 和 `audio.system-failed`，每包最多 16384 字节，按采集标识和 sequence 严格校验。`display-capture` 权限只在系统音频 provider 处于 `requesting` 或 `active` 时允许；Overlay、摄像头、其他页面和无待处理采集均拒绝。Linux 需要 PipeWire 和桌面选择器；Windows/macOS 的系统音频权限和真实回放输入需要在对应设备验收。

在 Dashboard 的 `Screen` 下拉框选定显示器后，按 `CommandOrControl+Shift+O` 或点击 **Recognize & solve** 会捕获该显示器的完整 PNG，并在内存中调用本地 `tesseract`：

```text
tesseract stdin stdout --psm 6 -l chi_sim+eng
```

该调用固定使用 argv、`shell: false` 和 stdin/stdout pipe。PNG 有 8 MiB 上限，OCR 超时为 3 秒，文本默认最多 32768 个字符；超限、非零退出、缺少可执行文件和超时只返回静态错误码。PNG 不写磁盘、不更新截图预览、不进入会话历史；Dashboard 只显示识别文字和状态。Linux Debian/Ubuntu 可按需安装：

```bash
sudo apt-get install -y tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-eng
```

没有 Tesseract 时快捷键仍可触发，但界面会显示本地 OCR 不可用；不会自动下载 OCR 程序或语言包。

安装后可以运行只读预检确认可执行文件和语言包：

```bash
npm run ocr:preflight -- --json
```

预检只执行 `tesseract --version` 和 `tesseract --list-langs`，不读取屏幕、不启动 OCR、不访问网络；完整可用时返回退出码 0，缺少程序或语言包时返回退出码 2 和固定错误码。

可以用固定合成 PNG 做真实 Tesseract 回归，不需要显示器或额外人工样本：

```bash
npm run ocr:verify -- --json
# 也可以验证一个本地 PNG；输出仍不会包含识别文字或路径
npm run ocr:verify -- --png /path/to/screenshot.png --language chi_sim+eng --json
```

默认自测只验证真实 Tesseract 能识别内嵌的 `LOCAL OCR TEST` 合成图，并报告是否命中、字符数和耗时；它不代表真实桌面内容准确率。主进程同一时间只允许一个 OCR 请求，超时或失败后会清除占用状态，下一次请求可以重新捕获。

## 支持范围

| 属性 | 支持范围 |
| --- | --- |
| 容器 | little-endian RIFF/WAVE |
| 编码 | integer PCM，format tag 1 |
| 位深 | 8-bit unsigned、16/24/32-bit signed little-endian |
| 文件大小 | 最多 64 MiB，含文件头 |
| 分块数量 | 最多 65536 块；默认 16kHz、20ms 分块约 21 分 50 秒，超长文件需先切分 |
| 采样率 / 声道 | 1–384000 Hz / 1–32，格式字段须一致 |
| 分块 | 默认 20ms，始终按完整采样帧切分，尾块按实际长度处理 |
| 文件格式不支持 | MP3、AAC、float WAV、WAVE_FORMAT_EXTENSIBLE |

错误文件、截断数据、不一致的 RIFF 长度 / byteRate / blockAlign、无读取权限、超限输入都会返回错误，不会启动原始 Windows 程序。`audio.error` 对外使用固定错误信息，不泄漏本机路径。

8-bit PCM 使用无符号样本；此处遵循 [Microsoft waveform PCM 数据格式](https://learn.microsoft.com/en-us/windows/win32/multimedia/devices-and-data-types)。文件选择由主进程的 [Electron dialog](https://www.electronjs.org/docs/latest/api/dialog) 完成，renderer 不能传入任意文件路径。

## Provider 合约

`createAudioCaptureProvider()` 提供 `start({ onEvent, onChunk })`、`pause()`、`resume()`、`stop()`、`getState()`。一个实例用于一次流；桌面端每次会话创建新输入实例。

- `onChunk(Buffer, metadata)` 仅在主进程内调用；metadata 包含 `sampleRate`、`channels`、`bitsPerSample`、`format`、`sequence`、`sampleOffset`、`durationMs`、`timestamp`。
- `onEvent()` 只传 `audio.started/paused/resumed/stopped/error` 元数据；自然完成、停止和消费回调异常都会清理定时器及内部缓冲引用。
- `createLocalTranscriptionProvider({ mode: 'audio' })` 接受 `pushAudio()`，统计 `{ bytes, chunks }`。它持续接收直到 `finishAudio()`，不会被旧演示的 20ms 定时器提前关闭。
- `createLocalHttpTranscriptionProvider({ endpoint, fetchImpl, requestTimeoutMs })` 只接受 loopback 服务；`finishAudio()` 封装 WAV 并等待 JSON 文本。默认桌面配置仍使用上面的演示 provider。
- `getAudioStats()` 不返回原始音频；`stop()` 清空统计。旧 `mode: 'demo'` 定时演示仍用于独立合约测试。
- `createMicrophoneProvider()` 和 `createSystemAudioProvider()` 由主进程管理独立采集标识，提供相同生命周期接口及 `ready/push/fail/permissionExpected`。暂停和恢复会使用不同标识，过期音频块无法进入新采集；系统音频的 `system-audio.start/stop` 控制只发送给受信任 Dashboard。
- renderer 的 `createMicrophoneCapture()` 管理 MediaStream、AudioContext、Worklet、有界发送队列和 `devicechange` 监听；异步步骤取消、迟到授权、设备 `ended` 和 Worklet `processorerror` 均有清理路径，页面卸载时会解绑监听。
- renderer 的 `createSystemAudioCapture()` 管理 `getDisplayMedia` 返回的音频轨道，立即停止视频轨道，复用 PCM Worklet 和有界发送队列；音频轨道 `ended`、权限异常、过载和页面卸载都会清理资源。
- 其他音频实现可通过 `createAppDependencies({ audio })` 注入；系统音频默认 provider 已接入，平台真实回放仍需硬件验收。

## 验证

```bash
npm test
npm run check
npm run smoke
```

没有显示服务的 Linux CI 可以运行 `xvfb-run -a npm run smoke`。smoke 启动真实 Electron、主进程、sandboxed Preload 和 renderer，在临时用户目录中完成登录、WAV 输入、暂停/恢复、完整 64000 字节传输、历史保存和第二次会话。OS 文件选择对话框返回值使用测试 fixture。

同一测试用 Chromium `--use-fake-device-for-media-stream` 供应合成音频，通过真实 `getUserMedia`、AudioWorklet、Preload 和主进程验证数据流及轨道释放；覆盖暂停/恢复、停止、刷新、退出登录和权限拒绝。它不使用绕过权限的 `--use-fake-ui-for-media-stream`，不录制物理麦克风。

没有 DISPLAY 时 smoke 返回退出码 2（未验证），不会假报成功。受限 Linux CI 只有显式设置 `CODING_HELP_SMOKE_NO_SANDBOX=1` 才给该测试进程传 Chromium `--no-sandbox`；普通 `npm start` 不使用此开关。本次本地 Xvfb 验证未启用它。
