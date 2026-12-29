# TreehouseCache 0.2.0

这是独立的对话缓存代码包。需要 Node.js 22 或更新版本。无第三方依赖，无安装步骤，无网页服务。请保留 LICENSE。English instructions follow.

## 一分钟运行

解压后在含有 start.mjs 的目录打开终端。

```sh
node start.mjs
```

这会在本地用一个替代模型的函数跑两组 61 轮对话，显示真实请求组装经过的保留轮数、移出轮数和断点位置。第 49 轮滚 8，第 61 轮滚 20。该示例不发请求，不能用来验证供应商命中。

## 直接聊天

用你信任的、支持非流式 Responses 请求的 HTTPS 服务地址和模型名替换 HOST、MODEL。只把密钥输入终端的隐藏提示处。

```sh
node start.mjs --live https://HOST/v1/responses MODEL mixed --summary
```

逐轮调用你选择的接口，可能计费。此命令启用 40 滚 20，固定部分 12 小时、其余 30 分钟的断点请求，以及按批滚动的摘要。需要支持 prompt_cache_options 和 prompt_cache_breakpoint 的网关。接口不支持时改用 auto。命令行不会自动重试。输入 /reset 清空会话，/exit 退出。

| 参数 | 效果 |
|---|---|
| auto | 保留滚窗和稳定顺序，不发送网关专用标记。 |
| short | 仅请求 30 分钟缓存。 |
| mixed | 请求常驻段 12 小时，其他短档 30 分钟。 |
| --step8 | 每批最多移出 8 轮，默认最多 20 轮。 |
| --summary | 需要移窗时可额外发一次摘要请求。省略时直接移出整批。 |

## 接入现有项目

只复制 TreehouseCache.mjs 并保留许可。用已有的客户端传入 send，或使用随包的 responsesTransport。每个用户、对话分支和模型单独创建实例，后续提问沿用同一个实例。

```js
import { createChat, responsesTransport } from './TreehouseCache.mjs'

const chat = createChat({
  model: process.env.MODEL,
  resident: ['Answer in the language of the user.'],
  guide: 'Use references when they are relevant.',
  plan: '20-mixed',
  format: 'breakpoints',
  summarize: true,
  send: responsesTransport({
    endpoint: process.env.RESPONSES_URL,
    apiKey: process.env.MODEL_KEY
  })
})

const first = await chat.ask('Suggest two names for a garden.')
const next = await chat.ask('Which one is shorter?')
console.log(next.answer, next.window, next.usage)
```

已有客户端可使用 `send: body => client.responses.create(body)`。送入 send 的是已排好顺序的完整非流式请求体。format 默认 standard，只有 breakpoints 显式发送断点。直接聊天和这段接入示例都需要你自己的服务，使用量可能计费。

可选参数和边界

- `countTokens: text => tokenizer.encode(text).length` 接入对应模型的分词器。未提供时以 UTF-8 字节数估算正文大小，可能提前滚动。每对问答另加 10 个单位的原话封装开销。
- `summarize: true` 通过同一 send 请求摘要。传入 `async ({ previous, pairs }) => ...` 可以自己实现，返回完整新摘要。返回 null 则暂缓移窗，抛错则本轮不提交。12,000 上限只统计这一批原问和回答。原文超过 32,000 时可以额外移出，见 window.capped，未自动摘要。
- 附图可通过 `chat.ask(text,{ imageUrls, memory })` 带入。两个字段均为字符串数组，memory 仅在当轮使用，图片默认保留至随后两轮。不要把敏感内容传给未经授权的服务。
- 可传入固定的 tools 定义和 `handleTool({name, arguments: args, call_id})`。由你验证名称、参数和权限。只实现函数工具，不执行任意命令。工具续传按额外请求计，默认最多 4 次。不要自动重放有副作用的工具。
- 可传入 `verify: async () => true` 的实际权限检查逻辑，在请求和工具执行前重新确认。默认不做宿主权限判断。retryWithoutMarkers 默认关闭。启用后，仅针对带标记请求的 400 或 422 允许一次去标记重试，可能产生费用。
- `chat.snapshot()` 包含原文、摘要及有效的图片引用，请当作私密数据保管。用 initialState 恢复时先核对权限和分支。只在最终回复成功后推进，未自动保存到磁盘。失败不回滚服务端费用和已执行的外部工具。
- 只需构建请求时可使用 `prepareTurn`。低层 API 和回执诊断见项目 README。程序不会启动独立缓存服务器，实际命中与费用以供应商回执为准。

## English quick start

Use Node.js 22+. Run `node start.mjs` offline. The two 61-turn runs use a local function and require no API key. To use a trusted Responses-compatible endpoint, replace HOST and MODEL in the command above. Live mode sends your messages to that endpoint and may incur charges. Enter the key at the hidden prompt. Use auto for standard requests and mixed or short only on gateways supporting the custom cache fields. The optional --summary adds at most one summary request per turn. --step8 selects an eight-pair step.

For integration, copy TreehouseCache.mjs with the license, use the JavaScript example above and reuse one chat instance per authorized branch. Use a model-specific countTokens function for token budgets. The portable fallback counts UTF-8 bytes. Keep snapshots private. The client is non-streaming and in-memory. It cannot guarantee a provider hit.

PolyForm Noncommercial 1.0.0 · https://polyformproject.org/licenses/noncommercial/1.0.0
