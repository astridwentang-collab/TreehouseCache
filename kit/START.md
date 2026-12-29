# TreehouseCache 0.3.0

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

## 0.3 · 分支和重启

`breakpoints` 模式在常驻段后留两个历史位置。最新位置停在第一张仍有效的历史图片之前。另一个位置优先标记当前分支能完整复用的上次位置。没有合适旧位置时，选已知共同历史或倒数第二组文字问答。没有足够历史时，空位给导航和摘要。当前提问用隐式末尾。每次用户请求只发送当前分支。

### 让程序重启后接着用

默认只在内存里工作。Node.js 22.13+ 可选择内置 SQLite。把下列函数放在接入代码中。传入一个已存在的私有目录中的数据库路径，以及应用已核权的会话状态。首次使用时可省略 initialState。

```js
import { createChat, openCheckpointStore } from './TreehouseCache.mjs'

export async function openConversation({
  databasePath, gatewayId, userId, conversationId, model,
  resident, initialState, send, verify, countTokens
}) {
  const store = await openCheckpointStore(databasePath)
  const scope = JSON.stringify([gatewayId, userId, conversationId])
  const chat = createChat({
    model, resident, initialState, send, verify, countTokens,
    format: 'breakpoints', plan: '20-mixed',
    checkpointStore: store, scope
  })
  return { chat, close: () => store.close() }
}
```

1. 为每个分支创建独立的 chat。同一授权会话的分支使用相同 scope 和数据库，模型自动分区。把实例、网关账户、用户和会话的稳定标识纳入 scope，禁止跨用户共用。仅需进程内共享时使用 `createCheckpointStore()`。
2. 每轮用 `await chat.ask(text)`。已知分叉点时可以传入 `{forkAfter: n}`，n 是本轮移窗前 history 开头起共有的完整问答数。可选 `version` 给这轮回答指定稳定的版本标识。程序也会从前缀指纹识别已见分叉。第一次切换时，此前没写入的共同位置仍可能未命中。
3. 应用按自己的权限和存储规则管理原话。退出时关闭 store，重启后用同一 scope 和该分支最新的已授权 `initialState` 重建实例。保持历史顺序、固定时间、版本、摘要、工具和指令一致。数据库只含指纹、数值及图片标志，无法还原聊天。终端示例默认不保存会话。
4. 短档从请求时间算 30 分钟，每个范围最多 64 笔。过期后仅留常驻估价所需数据，最长 12 小时。打开或读写时清理。切换分支不会额外请求模型。调用 `await chat.reset()` 会清除此实例的对话和此模型在该 scope 下**所有分支**的提示记录。其他实例的对话仍由应用清理。

`result.cache` 返回 `stable`、`guard`、`matched`，分别表示最新可标位置、保护位置、本机匹配位置，单位都是完整问答。0 表示没有相应位置。实际读取量查看 `result.usage`。`available: false` 表示本次未能读取或保存断点。数据库无法打开时，接入方可改用内存。

`result.comparison` 在回报可计价时列出四行。首行按当轮真实策略的用量计价，另外三行估算同一轮的费用。工具续传并入，摘要调用单列在 usage。标准请求、去标记重试、缺少读写拆分等情况下返回 null。模拟用本轮输出、相同工具增量和已有摘要，按分词长度估算另一种窗口。替代方案不会额外请求模型，不预测服务商路由或不同摘要的内容。参考价为每百万 tokens 输入 5、读取 0.5、短写 6.25、长写 12.5、输出 30 美元。可通过 `rates: {input, read, short, long, output}` 全部覆盖。

低层 `prepareTurn` 也可传入 `checkpointStore`、`scope`、`forkAfter`。成功完成整轮、复验授权并保存会话后，再调用 `turn.confirm(usedPolicy)`。仅允许实际发出的 short 或 mixed。失败、取消或去标记重试时跳过。高层 createChat 自动处理这些步骤。

## English quick start

Use Node.js 22+. Run `node start.mjs` offline. The two 61-turn runs use a local function and require no API key. To use a trusted Responses-compatible endpoint, replace HOST and MODEL in the command above. Live mode sends your messages to that endpoint and may incur charges. Enter the key at the hidden prompt. Use auto for standard requests and mixed or short only on gateways supporting the custom cache fields. The optional --summary adds at most one summary request per turn. --step8 selects an eight-pair step.

For integration, copy TreehouseCache.mjs with the license, use the JavaScript example above and reuse one chat instance per authorized branch. Use a model-specific countTokens function for token budgets. The portable fallback counts UTF-8 bytes. Keep snapshots private. The client is non-streaming. Its default store is in memory. It cannot guarantee a provider hit.

## Branches, restart and cost comparison

The `openConversation` example above uses the optional built-in SQLite adapter on Node 22.13+. Choose a private file. Give each authorized branch its own chat instance. Share the file and scope only between branches of one conversation, user and gateway account on one deployment. Models are partitioned automatically. For shared memory only, pass a single `createCheckpointStore()` instead.

- Restore the authorized branch through `initialState` after reopening. Keep original clocks, versions and ordering. Your app owns that private state. The checkpoint file only stores digests, counts, timestamps and media flags. It cannot reconstruct messages. Close the store on shutdown. `await chat.reset()` also erases the shared hints for that model and scope.
- Short hints expire 30 minutes from the request. The resident cost estimate can survive for 12 hours. Up to 64 records are kept per scope. Opening or using the store prunes stale records. A failed open throws. If a later read or write fails, inspect `result.cache.available`.
- Pass `{forkAfter: n}` to ask when you know the number of shared complete pairs before trimming. The optional `version` on ask identifies the new answer. The second history mark covers a verified former endpoint, a common branch point, or the penultimate stable pair. Images bound both positions. `cache.matched` counts locally matched pairs. Only provider receipts measure actual hits.
- With complete marked usage, `result.comparison` lists the receipt-based plan first and three estimates. It includes tool continuations. Summary calls stay in `usage`. Standard requests, unmarked retries or missing counts can yield null. The projections keep this turn’s output, tool additions and available summary. They cannot predict routing or the contents of another summary. Override all five USD-per-million prices through `rates: {input, read, short, long, output}`.
- With low-level `prepareTurn`, supply the same store and scope, then call `turn.confirm(usedPolicy)` once after the entire authorized turn succeeds with short or mixed markers. Skip confirmation on fallback, failure and cancellation. The high-level client handles this automatically.

PolyForm Noncommercial 1.0.0 · https://polyformproject.org/licenses/noncommercial/1.0.0
