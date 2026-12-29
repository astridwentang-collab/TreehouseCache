# Treehouse Cache

[简体中文](README.zh-CN.md) · [Model and data formats](#numeric-traces) · [Privacy](SECURITY.md) · [License](LICENSE)

Which costs less in a long chat, sliding the window by 8 turns or by 20? The answer depends on how often the reusable prefix actually survives.

Download this repository and open **index.html** in a modern browser. The interface is in Chinese. It works offline, with no installation, keys, database, runtime dependencies or tracking. This repository is independent of the chat application.

## One trace, four estimates

Keep a base of 40 complete exchanges. Compare 8 vs 20 exchanges per roll under a single 30-minute lifetime or a 12-hour resident segment with 30 minutes for the other cacheable segments. The reference plan and any plan with receipts are labeled. The table always compares simulations on the same data.

Try the built-in short trace. Move the reuse slider from 100% to 0%. This example has 96 generated exchanges and no recorded conversation.

| Modeled reuse | 8 / 30m | 8 / mixed | 20 / 30m | 20 / mixed |
| --- | ---: | ---: | ---: | ---: |
| 100% | $1.9990 | $1.9462 | $1.7979 | **$1.7451** |
| 0% | **$8.9918** | $11.8718 | $9.4087 | $12.2887 |

All numbers are model outputs under the example rates. They are neither prices from a provider nor a savings guarantee. Select a strategy, then select a bar or use the turn slider to inspect the modeled costs. Use the GitHub diagnostic panel for a copyable, single-turn summary. A custom trace is never included in that summary.

## Run locally

Node.js 22 or later is needed only for development, the optional probe, and library use. No install step.

```sh
node --test test/cache.test.js test/probe.test.js
node scripts/build.mjs
node scripts/build.mjs --check
node cli/probe.mjs
```

The last command is a dry run. The page includes only the calculation module, UI, styles and inline drawings. The browser does not load the terminal adapter. To embed the engine in another noncommercial project, import the module directly.

```js
import { compare, sample, inspectReceipt } from './src/cache.js'

const trace = sample('short')
console.table(compare(trace, { reuse: 0.85 }).map(({plan, usd, hit}) => ({plan, usd, hit})))
const info = inspectReceipt({input: 900, output: 80, cached: 650, written: 50}, 'mixed')
// info.hit is available. info.estimated is null because the write split is unknown.
```

## Numeric traces

Export an example in the simulator for a complete file. JSON files have a 2 MB browser limit. Unknown fields are rejected. Never import complete provider responses, private logs, prompts, URLs, credentials, filenames or identifiers. All token sizes should already include any desired message overhead.

```json
{
  "v": 1,
  "resident": 4800,
  "guide": 900,
  "summary": 550,
  "imageLife": 2,
  "turns": [
    {"wait": 0, "q": 60, "a": 190},
    {"wait": 90, "q": 85, "a": 210, "image": 800},
    {"wait": 60, "q": 70, "a": 240, "tools": [{"out": 28, "add": 410, "wait": 3}]}
  ]
}
```

| Field | Meaning |
| --- | --- |
| resident, guide, summary | Stable prefix including fixed tool definitions, short-lived navigation, assumed summary size after the first summary update. Zero summary disables adaptive batching. |
| imageLife | Number of subsequent exchanges with a prior image in the request, 0–60. |
| turns | 1–2,000 ordered exchanges. Maximum 5,000 actual calls. |
| wait, q, a | Relative seconds since the prior call, user input tokens and final response tokens. The first wait is ignored. |
| extra, image | Optional transient input and current image tokens. Neither becomes ordinary historical text. |
| tools | Up to 20 continuations. Each out counts intermediate output. add includes the entire next input increment, including replayed calls and results. wait is relative seconds. |
| residentChanged, toolsChanged, guideChanged, summaryChanged | Optional booleans. Mark content revisions even if lengths stay the same. Segment sizes are fixed within a trace. |
| reset | Optional boolean. Begin with an empty history and no cache, e.g. when switching branches. |
| observed | Optional object with plan and receipts, one per call in order including tool calls. Plan must be 8-short, 8-mixed, 20-short or 20-mixed. Receipts cannot change the simulation. |
| settings | Optional reproducible view. Contains base and focus plan IDs, one-based round, integer reuse percentage, and rates for input, read, short, long, output per million tokens. Explicit compare options override saved settings. |

The program accepts nonnegative integer counts up to 10 million per numeric field. The UI discards the association with recorded receipts when a context size changes. Exported full trace files contain all provided numeric history, optional receipts and settings. Review before sharing.

## What is modeled

- Each request starts with the resident segment, followed by navigation and an optional summary, complete exchanges and a dynamic suffix. The last stable checkpoint stops before the first still-present historical image. A continuation can reuse the prior call's input within the short lifetime.
- The engine keeps only the preceding request for comparison. Both lifetimes are sliding and expire at exactly 1,800 and 43,200 seconds. Earlier cache entries, provider routing, minimum prefix sizes and hidden serialization are outside the model.
- At 48 or 60 prior exchanges, the next question can evict up to 8 or 20 whole pairs. Adaptive batches fit 12,000 raw tokens. Beyond 32,000 raw tokens, a separate trim aims for 24,000, protecting eight pairs when possible and always keeping at least four if present. Oversize residuals are flagged. Media counts are separate. A hard trim does not manufacture a summary.
- Reuse is the expected fraction of a structurally eligible previous prefix that hits. Remaining eligible tokens are modeled as writes. The UI reports estimated reads divided by total input. Intermediate values may have fractional expected token counts.
- The reference rates for ordinary input, read, short write, long write and output are 5, 0.5, 6.25, 12.5 and 30 USD per million tokens. Cost is the sum of the five disjoint token categories multiplied by those rates, divided by one million. Customize the rates. Summary generation, storage fees, retries, taxes and downstream calls outside the trace are excluded.

## Receipts and optional live probe

A separate report can be imported in either tab. Missing values are unknown. If a gateway reports no write quantity, the read ratio can still be useful. The local cost estimate requires enough information to balance the counts. A declared short-only plan can use an undivided total when both tier counts are absent. In mixed or auto mode, a positive unsplit write amount is never priced. A billed amount is shown only when explicitly reported in USD.

```json
{"v":1,"mode":"mixed","receipts":[
  {"input":2900,"output":20,"cached":1000,"written":1700,"short":200,"long":1500}
]}
```

Mode is auto, short or mixed. Required fields are input and output. Optional fields are cached, written, short, long and usd. The wire adapter reads usage input/output counts, input token details for cached and written tokens, optional ttl_30m_tokens and ttl_12h_tokens under cache_write_tokens_details, and billing.amount when billing.currency is USD. A report cannot reconstruct missing chat history.

The following opt-in command **can cost money**. Use an HTTPS Responses-compatible endpoint you trust. Replace HOST and MODEL locally. The host will receive your key and two generated requests. No key is accepted via the command line or browser.

```sh
node cli/probe.mjs --endpoint https://HOST/v1/responses --model MODEL --mode auto --live --save
```

Confirm the exact host in an interactive terminal before entering the key at the hidden prompt. Two sequential calls share a fixed generated prefix, change the final number, and request at most 64 output tokens each. There is no retry or redirect. The command stops on an error and suppresses response bodies. The optional --save flag reserves probe.local.json without overwriting it. Failure may leave an empty file. Without --save, only the numerical report goes to standard output.

Auto omits custom cache fields. Short and mixed explicitly opt into gateway-specific implicit 30m caching and an explicit prefix marker, with a 12h override in mixed mode. Unsupported endpoints may reject these fields. Two calls can probe prefix reuse only. They cannot establish long-window savings, provider TTL behavior or the cause of a miss.

## Contributing

Reproduce problems first with a built-in trace. Include the UI diagnostic summary, version, expectation and result in the [issue template](.github/ISSUE_TEMPLATE/diagnostic.md). For a regression test use made-up token counts. Keep provider credentials, real traces and raw responses out of issues and pull requests. No paid test is required.

[PolyForm Noncommercial 1.0.0](LICENSE) · [Source and scope](NOTICE.md)
