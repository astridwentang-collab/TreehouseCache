# Source and scope · 来源与范围

TreehouseCache implements the project's own rolling-window, stable-prefix, checkpoint and tool-continuation policies as an independent client. The portable module combines the window selector, receipt arithmetic, reuse policy, request builder and chat adapter in src/. A separate numeric simulator shares the same window selector. The optional offline page includes only that selector, the numeric engine, UI code and inline drawings.

The distribution excludes the private host application, personal content, model configuration, conversation logs, credentials, databases, tokenizers and upstream source packages. It includes no Everwick source files. Examples, tests and interface assets are original to this project. The CLI uses Node built-ins. Packaging uses the Python standard library, which is unnecessary for running the client.

TreehouseCache 将本项目的分批窗口、稳定前缀、分档断点和工具续传策略独立实现为对话客户端。单文件模块由自有的窗口、计量、断点、组装与会话代码生成，离线实验室仅共用窗口选择逻辑。发布物不包含私人宿主应用、个人材料、服务配置、聊天记录、密钥、数据库、分词器、Everwick 或其他上游项目源码。

Required Notice: Copyright 2026 astridwentang-collab

[PolyForm Noncommercial 1.0.0](LICENSE)
