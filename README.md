# TreehouseCache

**[Download the code package · 下载即用代码包 ↓](https://github.com/astridwentang-collab/TreehouseCache/raw/refs/heads/main/download/TreehouseCache-v0.3.0.zip)** &nbsp; [中文接入指南](README.zh-CN.md) · [Single-file module](kit/TreehouseCache.mjs) · [License](LICENSE)

A drop-in JavaScript client for long conversations. It builds the actual model requests, rolls history in whole exchanges, places tiered cache checkpoints and carries the same prefix through tool calls. One portable ES module, no dependencies.

把缓存策略直接接进你的聊天应用。下载后解压，运行 `node start.mjs`。接入已有服务只需引入 `TreehouseCache.mjs`，同一会话连续调用 `chat.ask()`。

**v0.3.0** protects a shared history checkpoint on branch switches. Keep short checkpoints and four-plan estimates across restarts with [optional SQLite storage](kit/START.md#branches-restart-and-cost-comparison). Requires a host-supplied authorized history on resume. The default stays in memory.

**新版** 支持分支共用断点、重启恢复和逐轮四价对比。[查看接入示例](kit/START.md)。

## Run it

Download the four-file ZIP above. Open the extracted directory with Node.js 22 or later. No package installation, account or web server is required for the offline example.

```sh
node start.mjs
```

Run a live terminal chat with your own HTTPS endpoint and model. **This sends your conversation to your provider and may cost money.** The key is requested privately in the terminal. The example below uses gateway-specific markers and enables a separate working summary. Use auto in place of mixed if your gateway accepts only standard requests.

```sh
node start.mjs --live https://HOST/v1/responses MODEL mixed --summary
```

## Add it to an existing chat app

Copy [TreehouseCache.mjs](kit/TreehouseCache.mjs) and [LICENSE](LICENSE) into the project. Supply an existing non-streaming Responses client. Keep one instance per user, branch and model.

```js
import { createChat } from './TreehouseCache.mjs'

const chat = createChat({
  model: process.env.MODEL,
  resident: ['Answer clearly in the language of the user.'],
  plan: '20-mixed',
  format: 'breakpoints',
  summarize: true,
  send: body => client.responses.create(body)
})

const first = await chat.ask('Suggest two names for a garden.')
const next = await chat.ask('Which one is shorter?')
console.log(next.answer, next.window, next.usage, next.comparison)
```

No existing SDK? Use the built-in [responsesTransport example](kit/START.md). The client updates its state after a complete response. The default wire format is standard. Explicit breakpoints require a compatible gateway. Providers decide what is stored, read and billed.

## What changes on the wire

| Segment in request order | Strategy |
| --- | --- |
| Tool definitions and stable instructions | Keep definitions in a fixed order. Mark the final resident text as 12h in mixed mode. Tool results never belong here. |
| Optional navigation and working summary | Use a spare short boundary when fewer than two history positions are available. |
| Complete exchanges | Append user, assistant and fixed historical clock as a unit. Mark the newest stable clock and carry an earlier matching checkpoint. Protect a shared branch point or the penultimate pair when a slot is free. Both marks stop before active historical media. |
| Current time, retrieval and user question | Append dynamically. Avoid rewriting a clock table before the stable history. |
| Function call and result | Append each continuation to the frozen input with the same tool definitions. |

**Why batch the window?** A sliding 40-pair window changes its first pair on every new turn after it fills. Keeping the oldest pair fixed until a batch is ready allows the history to grow by appending. Under the default 20-pair step the 60th request still sees 59 prior pairs. The 61st normally sees 40, after moving 20. With step 8 the first roll occurs on request 49.

| plan | Base + step | Resident | Other cacheable segments |
| --- | --- | --- | --- |
| 20-mixed | 40 + 20 | 12h | 30m |
| 20-short | 40 + 20 | 30m | 30m |
| 8-mixed | 40 + 8 | 12h | 30m |
| 8-short | 40 + 8 | 30m | 30m |

- A summary batch fits at most 12,000 text tokens, preserving whole pairs. Without summary writing, full batches leave the working window. With a prior summary but no active writer, normal movement pauses. A separate 32,000 → 24,000 raw-text limit can trim more pairs. Inspect window.capped. These additional removals have no automatic summary. Four remaining pairs over budget stop the request.
- Set `countTokens: text => tokenizer.encode(text).length` for your model. The built-in fallback counts UTF-8 bytes, which can roll earlier. Raw text includes a 10-unit allowance per pair. Image and tool sizes, clocks, resident instructions and generated summaries require separate provider capacity checks.
- `summarize: true` opts into an extra call when a batch is ready. A callback may return a complete updated summary or null to defer. Thrown errors abort the turn. A failed request does not advance local history.
- The marker extension uses prompt_cache_options and prompt_cache_breakpoint. With retryWithoutMarkers explicitly enabled, 400 or 422 can trigger one unmarked retry. On success, the next request uses short markers before abandoning markers entirely on a further incompatibility. A retry can be billed.
- Authorize context before providing it. An optional verify callback rechecks access. Keep snapshots private. Validate function names, arguments and permissions in handleTool. In-memory rollback cannot undo network charges or tool side effects.

## Source map

| File | What to reuse |
| --- | --- |
| [src/chat.js](src/chat.js) | Session state, dispatch, automatic summary, tool loop, usage and HTTPS adapter |
| [src/reuse.js](src/reuse.js) | Verified prefix selection, optional local storage and four-plan estimates per turn |
| [src/window.js](src/window.js) | Pure window selection shared with the simulator |
| [src/strategy.js](src/strategy.js) | Build a body without sending via prepareTurn, use request(suffix) for continuations, call complete only on success |
| [kit/start.mjs](kit/start.mjs) | Offline and live command-line examples |
| [test/strategy.test.js](test/strategy.test.js) | Reproducible request-level tests |

## Verify and contribute

```sh
node --test test/strategy.test.js test/cache.test.js test/probe.test.js
node scripts/kit.mjs --check
node scripts/build.mjs --check
python scripts/package.py --check
```

The last command needs Python 3.10+ only for maintaining the ZIP. Omit --check to rebuild the corresponding artifacts. [Report a bug](https://github.com/astridwentang-collab/TreehouseCache/issues/new?template=diagnostic.md) with the plan, turn and expected boundaries. Do not share actual requests, secrets or snapshots.

With full marker receipts, comparison lists the current plan first at the configured rates, then three estimates. It includes tool continuations and excludes separate summary calls. The other plans use the same observed output and summary. No comparison requests are sent.

Optional [offline lab and receipt diagnostics](docs/lab.md) compare estimates on one trace. Neither the lab nor the probe is needed by the client.

[Privacy](SECURITY.md) · [Provenance](NOTICE.md) · [PolyForm Noncommercial 1.0.0](LICENSE)
