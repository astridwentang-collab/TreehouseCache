# TreehouseCache · 长对话缓存策略代码包

**[下载 TreehouseCache-v0.3.0.zip ↓](https://github.com/astridwentang-collab/TreehouseCache/raw/refs/heads/main/download/TreehouseCache-v0.3.0.zip)**　[单文件源码](kit/TreehouseCache.mjs) · [完整接入说明](kit/START.md) · [English](README.md)

把对话交给 `chat.ask()`，由代码管理最近原话、分批滚动、分档断点、图片保留和工具续传。你可以直接在终端聊天，也可以把一个 JS 文件接进现有项目。无需安装依赖。

**v0.3.0 更新**　切分支时保护共同历史，可选 SQLite 恢复 30 分钟短档断点和估价记录。接入方负责恢复获准的聊天原文。[分支和重启示例](kit/START.md)。默认仅用内存。

## 下载后直接用

解压后在文件夹内打开终端，需要 Node.js 22 或以上版本。

```sh
node start.mjs
```

这会离线跑两组 61 轮示例，展示请求里保留了哪些轮次、断点落在哪里。想直接聊天，用可信的 Responses 兼容接口地址和模型名替换下方 HOST、MODEL。密钥在终端隐藏输入。

```sh
node start.mjs --live https://HOST/v1/responses MODEL mixed --summary
```

**真实聊天会把内容发送给你选择的服务，可能计费。** 上面的命令启用 40 滚 20、常驻 12h、其余 30m 和增量摘要。网关不支持分档字段时用 auto，仍会保留窗口和请求顺序。去掉 --summary 可以关闭额外摘要调用，追加 --step8 可切换到滚 8。

## 已有聊天项目只需接入一个模块

复制 TreehouseCache.mjs 并保留 LICENSE。下面的 client 是你已有的非流式 Responses 客户端。没有 SDK 时，直接使用[随包的 HTTPS 适配器](kit/START.md)。

```js
import { createChat } from './TreehouseCache.mjs'

const chat = createChat({
  model: process.env.MODEL,
  resident: ['请用用户所用的语言回答。'],
  plan: '20-mixed',
  format: 'breakpoints',
  summarize: true,
  send: body => client.responses.create(body)
})

await chat.ask('给花园想两个名字。')
const result = await chat.ask('哪个更短？')
console.log(result.answer, result.window, result.usage, result.comparison)
```

同一分支复用实例。每个用户、分支、模型单独创建实例。只有最终回复完成后才更新本地状态。默认只存内存，snapshot() 含原文，请勿贴进 Issue。

## 策略为什么这样设计

固定滑窗满 40 轮以后，每轮都要删掉最前面的一组问答，后面的历史即使没变，也可能无法复用之前的前缀。分批滚动允许窗口先增长，积累够一批才移动起点。代价是平均上下文变长，命中很差时可能更贵。

| 策略编号 | 基础窗口 | 每次最多移出 | 常驻段 | 其他可缓存段 |
| --- | ---: | ---: | --- | --- |
| 20-mixed | 40 | 20 | 12h | 30m |
| 20-short | 40 | 20 | 30m | 30m |
| 8-mixed | 40 | 8 | 12h | 30m |
| 8-short | 40 | 8 | 30m | 30m |

**断点怎么放**

1. 固定工具定义和常驻指令保持稳定。分档模式只给最后一条常驻文本标记 12 小时。工具结果不放在这里。
2. 最新历史和较早的共用位置各留一处。优先复用上轮的有效位置，有空位时保护最近分叉或倒数第二轮。不足两处历史时，可为导航与摘要保留短断点。
3. 每组历史按原问、回答、固定时间排列。遇到仍在传输的历史图片，断点停在其前一组完整问答的时间末尾。图片默认随原问再带两轮。
4. 当前时间、当轮检索结果和用户输入放在末尾。工具调用及结果继续追加，保留原有请求前缀。

**什么时候滚动**

通常在第 49 或 61 次请求前首次滚动。摘要开启时每批只处理能放进 12,000 tokens 的完整问答，未放下的原话留在窗口。原话另有 32,000 → 24,000 的容量限制，被额外移出的轮数记录在 window.capped 中，不自动视为已摘要。四轮仍放不下会停止。

接入模型分词器可设置 `countTokens: text => tokenizer.encode(text).length`。默认使用 UTF-8 字节估算，可能提前滚动。每对问答另加 10 个单位的封装开销。图片、工具、常驻和摘要还要单独考虑总上下文容量。

**真实接口行为**

- 默认 standard 保持兼容。breakpoints 才会发送 prompt_cache_options 和 prompt_cache_breakpoint，实际缓存命中、有效期和账单以服务商为准。
- summarize 可传自定义函数。返回完整新摘要，或返回 null 暂缓移窗。异常中止该轮。设为 true 时每轮最多额外请求一次摘要。
- 只有显式启用 retryWithoutMarkers，带断点的请求遇到 400 或 422 才会去掉标记重试一次。重试可能产生费用。
- 工具由宿主提供定义和 handleTool 回调。请校验参数、权限和副作用。通过 verify 复验当前授权。失败时本地状态不会推进，已产生的费用和工具操作无法自动撤回。

## 代码在哪里

- [分支断点、重启恢复、四价估算](src/reuse.js)
- [会话封装、摘要与工具循环](src/chat.js)
- [滚动窗口与容量限制](src/window.js)
- [请求顺序、断点和兼容处理](src/strategy.js)
- [直接运行的终端示例](kit/start.mjs)
- [请求级回归测试](test/strategy.test.js)

断点模式下回报完整时，result.comparison 首行按当轮实际方案用量计价，其余三行由本机估算。工具续传合并，摘要费另列。程序不会额外调用模型。想用一串数字离线回放，可看[可选的实验室](docs/lab.zh-CN.md)。代码包运行不依赖网页。

[反馈问题](https://github.com/astridwentang-collab/TreehouseCache/issues/new?template=diagnostic.md) · [隐私说明](SECURITY.md) · [非商业许可](LICENSE)
