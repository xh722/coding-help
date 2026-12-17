# 手动面试题教练设计

## 目标

- 让用户不启动音频也能直接粘贴面试问题并获得建议。
- 复用本地规则、模型协议、知识库上下文和已有的流式事件，不新增第二套回答链路。

## 事件与 IPC

- `interview.suggest` 只接收有界的文本和可选语言，主进程广播 `suggestion.started`、`suggestion.delta`、`suggestion`。
- `suggestion.cancel` 取消当前面试建议；取消后不发布伪造的最终建议。
- 手动问题不读取屏幕截图或原始音频；知识库只按当前问题检索。

## UI

- Dashboard 的 `Interview coach` 卡片增加问题输入、生成和停止按钮。
- 自动转写建议与手动建议共用建议列表，但手动请求显示独立状态提示。
