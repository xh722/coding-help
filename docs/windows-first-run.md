# Windows 首次运行与排错

本文面向只拿到安装包、没有 Node.js/npm/Python 环境的使用者。当前正式发布物面向 Windows 10/11 x64；安装器和 portable ZIP 都包含 Electron runtime、应用代码和 OCR 所需的 Tesseract 资源。

## 1. 下载与校验

优先从 [GitHub Releases](https://github.com/xh722/coding-help/releases/latest) 下载：

- `interviewcoder-local-rebuild-windows-x64-setup.exe`：推荐，带开始菜单、桌面快捷方式和卸载入口。
- `interviewcoder-local-rebuild-windows-x64.zip`：免安装版本，适合不希望写入安装目录或需要随身携带的场景。
- `SHA256SUMS`：发布资产的完整 SHA-256 清单。

在 PowerShell 中验证安装器。把安装器和 `SHA256SUMS` 放到同一个目录后运行：

```powershell
$package = (Resolve-Path .\interviewcoder-local-rebuild-windows-x64-setup.exe).Path
$name = Split-Path $package -Leaf
$expected = (Get-Content .\SHA256SUMS | Where-Object { $_ -match "  $([regex]::Escape($name))$" } | ForEach-Object { ($_ -split '\s+')[0] })
$actual = (Get-FileHash $package -Algorithm SHA256).Hash.ToLowerInvariant()
if (-not $expected -or $actual -ne $expected.ToLowerInvariant()) { throw "SHA-256 mismatch for $name" }
Write-Host "Verified $name"
```

如果校验失败，不要运行文件；重新从 Release 页面下载，并确认没有把不同版本的安装器和 `SHA256SUMS` 混在一起。

## 2. 安装与 SmartScreen

1. 双击安装器，保持默认安装目录或选择自己的目录。
2. 安装器是未配置代码签名的开源构建物，Windows 可能显示“Windows 已保护你的电脑”。只有在文件来自本仓库 Release 且 SHA-256 校验通过时，才点击“更多信息”再选择“仍要运行”。
3. 安装完成后从开始菜单或桌面快捷方式启动 `InterviewCoder Local Rebuild`。
4. 若组织策略不允许运行未签名程序，改用 portable ZIP，解压到有写入权限的目录后双击 `run.cmd`。不要只复制 `electron.exe`；portable 目录中的 `resources`、`run.cmd` 和 OCR 文件必须保持完整。

安装目录只放程序文件。模型 API key、会话、知识库和求职数据保存在当前 Windows 用户的 Electron `userData` 目录，卸载不会自动上传这些数据；卸载前如需保留数据，请先在应用内导出会话备份。

## 3. 首次配置

1. 首次打开会自动进入本地工作区，不要求注册账户；如果曾主动退出，点击 `Continue in local mode`。
2. 在 `MODEL API / Connect your model profiles` 中先配置两个核心 Profile：
   - `Interview coach`：面试问答和追问。
   - `Coding answer`：屏幕 OCR 识别后的代码题分析。
3. 每个 Profile 填写 endpoint、模型名和可选 API key。API key 留空时会沿用该 Profile 已保存的 key，不会回填到页面。
4. 先点击 `Save model profiles` 保存配置，再点击对应的 `Test connection`。修改后的 Profile 必须重新保存后才能测试；对已保存且未变化的 Profile，测试成功/失败状态会在重启后保留，修改 endpoint、模型名、协议或 API key 后状态会自动失效。页面会明确显示 `Not configured`、`Incomplete`、`Unsaved changes`、成功或失败状态。
5. `Transcription / OCR` Profile 只在需要远程语音转写时配置；屏幕 OCR 本身使用本地 Tesseract，不需要远程转写 Profile。

支持 `Auto detect`、OpenAI Chat Completions、OpenAI Responses 和 Anthropic Messages。不同 Profile 可以使用不同服务商；应用只在执行对应模型功能时发送该功能所需的输入。

## 4. 屏幕 Coding 题

1. 确保题目所在显示器已出现在 Dashboard 的 `Screen` 下拉框中。
2. 点击 `Recognize & solve`，或按 `Ctrl+Shift+O`。
3. 题目只占屏幕一部分时，使用 `Focused OCR` 填写区域，或点击 `Drag to select` 拖拽选区。
4. OCR 结果进入可编辑框；识别不完整时先修改文本，再点击 `Analyze edited text`。
5. `Auto OCR` 默认关闭。开启后只在归一化题目文本发生变化时请求一次 Coding 模型，重复画面不会重复消耗 API。

截图、OCR 文本和变化指纹只在内存中处理，不写入会话历史。真实屏幕上的识别准确率取决于字体、缩放、对比度和题目布局；关键答案应先检查题意、复杂度和边界条件。

## 5. 隐私与快捷键

- `Shared stealth`：请求系统窗口内容保护；Windows 支持时会显示“已应用”，不支持时会明确提示。
- `Boss Key`：立即隐藏 Dashboard 和 Overlay；可从托盘恢复。
- `Ctrl+Shift+T`：临时隐藏或恢复 Overlay。
- Overlay 鼠标穿透开启后，面试页面仍可点击；需要操作 Overlay 时先关闭穿透。
- `Clear local data` 会删除会话、知识库、求职数据、模型设置/API key 和登录凭据，但保留隐身与托盘偏好。

## 6. 常见问题

### 点击安装器没有反应

确认文件校验通过后，右键安装器选择“以普通用户身份运行”。如果被企业策略拦截，使用 portable ZIP；仍被拦截时需要联系设备管理员，应用本身不能绕过 Windows 执行策略。

### 应用打开但模型回答失败

回到 `MODEL API`，确认 endpoint 是 `http://` 或 `https://` URL、模型名非空、协议选择正确，并逐个点击 `Test connection`。`Connection failed` 的具体提示只显示脱敏错误，不会把 API key 回显到页面。

### OCR 显示不可用或识别为空

确认使用的是 Release 安装器/portable ZIP，而不是只复制了 `electron.exe`。发布包必须包含 `resources\tesseract\tesseract.exe`、`chi_sim.traineddata` 和 `eng.traineddata`。重新选择正确的 `Screen`，提高题目对比度，或改用 `Focused OCR` / `Drag to select`。

### 看不到 Overlay 或快捷键无效

先在 Dashboard 中确认 Overlay 已启动，并检查其他软件是否占用了 `Ctrl+Shift+O` 或 `Ctrl+Shift+T`。打开托盘菜单恢复 Dashboard/Overlay；多显示器热插拔后点击 `Refresh screens`，不要继续使用已消失的屏幕 ID。

### 需要提交问题信息

请先在 `DIAGNOSTICS / Local capabilities` 点击 `Copy safe report`，再提供应用版本、Windows 版本、安装器或 portable ZIP、复现步骤和是否通过 `SHA256SUMS` 校验。该报告只包含状态码、能力摘要和脱敏配置；不要提交 API key、会话备份、屏幕截图、音频或包含真实凭据的日志。
