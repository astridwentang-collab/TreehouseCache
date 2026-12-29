# Privacy and reporting · 隐私与反馈

The client keeps conversation state in memory. The optional SQLite checkpoint file contains pseudonymous digests, timestamps, counts and media flags. Keep it out of shared directories and version control. Scope by deployment, gateway account, user and conversation. Check access before restoring a private snapshot. Never publish the database or its sidecar files. Live mode sends real messages, selected history, images, tools and optional summaries to the chosen service. Check that service's privacy terms. Review your gateway URL. Never put the API key in the endpoint or on the command line. Use one instance per authorized user, model and branch. Validate all tool arguments and capabilities before executing tools. Keep snapshot() output and request bodies private. A failed turn cannot undo network charges or external actions.

客户端在内存中保存会话。可选断点数据库含指纹、时间、计量和图片标记。请按部署、网关账户、用户和会话隔离，恢复前复核权限，不要公开数据库、配套文件和会话快照。真实聊天会把本轮输入和选中的历史、图片、工具与可选摘要发送到你指定的服务。不同用户、模型和分支应独立管理实例，工具必须由宿主验证权限与参数。请勿分享 snapshot() 输出或原始请求。

Open index.html locally for offline use. The page does not load remote resources, persist imported records, read environment variables, or accept API keys. Exports are explicit browser downloads. Relative timing and token counts can still reveal patterns. Prefer a built-in trace and one-turn diagnostic summary. Inspect even that summary before posting.

The optional terminal probe is a separate program. It only contacts the chosen HTTPS endpoint after --live and interactive confirmation. Use a trusted computer and terminal. Review the entire destination, including its path. Neither the path nor the model name should contain secrets. A browser page or support message should never ask for your key. Avoid terminal recording and do not attach screenshots containing account or endpoint data.

Do not post credentials, prompts, raw bodies, private URLs, local paths, account identifiers or exact real usage histories. For a sensitive issue, contact the maintainer privately or use the repository's private vulnerability reporting option if available. Remove any credentials before sending a report. If a credential was exposed, revoke it with its issuer.

本地网页只处理数字，导出前请检查内容。精确时间间隔和用量也可能暴露习惯。反馈优先使用内置样本和单轮排查摘要。请勿在公开问题中附带真实记录、接口地址、密钥、完整响应、私有路径、账号或聊天截图。终端试验只向你核准的目标发出请求，输入密钥前请完整核对目标地址。敏感问题请私下联系维护者。
