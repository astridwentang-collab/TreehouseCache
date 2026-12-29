// Treehouse Cache. All lengths refer to whole, pre-counted segments.
// No database, tokenizer, host application, billing SDK or network dependency.
export const prices = Object.freeze({ input: 5, read: 0.5, short: 6.25, long: 12.5, output: 30 })
export const plans = Object.freeze(['8-short', '8-mixed', '20-short', '20-mixed'])
const fields = Object.keys(prices)
const count = n => Number.isSafeInteger(n) && n >= 0 && n <= 10000000
const amount = n => Number.isFinite(n) && n >= 0 && n <= 1000000
const check = (ok, tag) => { if (!ok) throw new Error('Invalid ' + tag) }
function shape(obj, allowed, tag) {
  check(obj && Object.getPrototypeOf(obj) === Object.prototype &&
    Object.keys(obj).every(k => allowed.includes(k)), tag)
}
function list(a, min, max, tag) {
  check(Array.isArray(a) && a.length >= min && a.length <= max, tag)
  for (let i = 0; i < a.length; i++) check(Object.hasOwn(a, i), tag)
}
function priceCheck(rates) {
  shape(rates, fields, 'prices')
  check(fields.every(k => amount(rates[k])), 'prices')
}
function cost(parts, rates) {
  return fields.reduce((n,k) => n + parts[k] * rates[k], 0) / 1e6
}

// Accept only numeric receipts. Absence, explicit zero and incompatible
// breakdowns must remain distinguishable through import and export.
const columns = ['input','output','cached','written','short','long','usd']
function validateReceipt(row) {
  shape(row, columns, 'receipt fields')
  check(columns.every(k => row[k] === undefined || row[k] === null ||
    (k === 'usd' ? amount(row[k]) : count(row[k]))), 'receipt values')
  check(count(row.input) && count(row.output), 'receipt totals')
  const split = row.short != null && row.long != null
  const total = row.written ?? (split ? row.short + row.long : 0)
  check((row.cached ?? 0) + total <= row.input &&
    (row.short ?? 0) + (row.long ?? 0) <= (row.written ?? row.input - (row.cached ?? 0)) &&
    (!split || row.short + row.long === total), 'receipt balance')
}

export function inspectReceipt(row, policy = 'auto', rates = prices) {
  validateReceipt(row)
  priceCheck(rates)
  check(['auto','short','mixed'].includes(policy), 'policy')
  const {input,output,cached,usd} = row
  let {short,long,written} = row
  if (short != null && long != null) written ??= short + long
  if (written === 0) short = long = 0
  if (policy === 'short' && written != null && short == null && long == null) {
    short = written
    long = 0
  }
  const reason = cached == null ? 'noRead' : written == null ? 'noWrite' :
    short == null || long == null ? 'noSplit' : policy === 'short' && long > 0 ? 'wrongTier' : null
  const estimated = reason ? null : cost({input:input - cached - written,output,read:cached,short,long}, rates)
  return {hit:input && cached != null ? cached / input : null, estimated, billed:usd ?? null,
    reason, written:written ?? null, short:short ?? null, long:long ?? null}
}

// Reduce wire data to seven numeric properties before returning it to any caller.
export function extractReceipt(body) {
  const u = body?.usage
  const d = u?.input_tokens_details ?? u?.prompt_tokens_details
  const w = d?.cache_write_tokens_details
  const bill = body?.billing
  const row = {input:u?.input_tokens ?? u?.prompt_tokens, output:u?.output_tokens ?? u?.completion_tokens,
    cached:d?.cached_tokens ?? null, written:d?.cache_write_tokens ?? null,
    short:w?.ttl_30m_tokens ?? null, long:w?.ttl_12h_tokens ?? null,
    usd:bill?.currency === 'USD' && amount(bill.amount) ? bill.amount : null}
  validateReceipt(row)
  return row
}

export function validateReport(report) {
  shape(report, ['v','mode','receipts'], 'report fields')
  check(report.v === 1 && ['auto','short','mixed'].includes(report.mode), 'report mode')
  list(report.receipts, 1, 5000, 'receipts')
  for (const row of report.receipts) validateReceipt(row)
  return report
}

// One branch in chronological order. wait is relative to the preceding call.
// Sizes include framing. Tool calls extend a single turn, never the history.
export function validateTrace(trace) {
  shape(trace, ['v','resident','guide','summary','imageLife','turns','observed','settings'], 'trace fields')
  const {v,resident,guide,summary,imageLife,turns,observed} = trace
  check(v === 1 && count(resident) && count(guide) && count(summary) &&
    Number.isInteger(imageLife) && imageLife >= 0 && imageLife <= 60, 'trace header')
  list(turns, 1, 2000, 'turn count')
  if ('settings' in trace) {
    const s = trace.settings
    shape(s,['base','focus','round','reuse','rates'],'settings')
    check(plans.includes(s.base) && plans.includes(s.focus) && count(s.round) &&
      s.round > 0 && s.round <= turns.length && count(s.reuse) && s.reuse <= 100,'settings')
    priceCheck(s.rates)
  }
  let calls = 0
  for (const [i,t] of turns.entries()) {
    const label = 'turn ' + (i+1)
    shape(t, ['wait','q','a','extra','image','tools','residentChanged','toolsChanged','guideChanged','summaryChanged','reset'], label)
    check([t.q,t.a,t.wait].every(count) && ['extra','image'].every(k => !(k in t) || count(t[k])), label)
    check(['residentChanged','toolsChanged','guideChanged','summaryChanged','reset']
      .every(k => !(k in t) || typeof t[k] === 'boolean'), label)
    if ('tools' in t) {
      list(t.tools, 0, 20, label)
      for (const p of t.tools) {
        shape(p, ['add','out','wait'], label)
        check([p.add,p.out,p.wait].every(count), label)
      }
    }
    calls += 1 + (t.tools?.length ?? 0)
  }
  check(calls <= 5000, 'call count')
  if ('observed' in trace) {
    shape(observed, ['plan','receipts'], 'observation fields')
    check(plans.includes(observed.plan), 'observed plan')
    list(observed.receipts, calls, calls, 'observed call count')
    for (const row of observed.receipts) validateReceipt(row)
  }
  return trace
}

function roll(history, step, adaptive) {
  // Whole pairs. At most one summary batch is attempted per new question.
  let moved = 0, limited = false, capped = 0
  if (history.length >= 40 + step) {
    let left = adaptive ? 12000 : Infinity
    while (moved < step && history[moved].size <= left) left -= history[moved++].size
    limited = moved < step
    history.splice(0,moved)
  }
  let raw = history.reduce((n,p) => n + p.size, 0)
  if (raw > 32000) {
    while (raw > 24000 && history.length > 4 && (history.length > 8 || raw > 32000)) {
      raw -= history.shift().size
      capped++
    }
  }
  return {moved,limited,capped,raw,overflow:raw > 32000}
}

function run(trace, plan, rates, reuse) {
  const step = parseInt(plan,10), mixed = plan.endsWith('mixed')
  const {resident,guide,imageLife} = trace
  const history = [], rows = []
  let hasSummary = false, prior = null, rolls = 0, calls = 0, sumHistory = 0
  const total = {tokens:0,read:0,short:0,long:0,input:0,output:0,usd:0}
  for (const [i,t] of trace.turns.entries()) {
    const why = []
    if (t.reset) { history.length = 0; hasSummary = false; prior = null; why.push('reset') }
    const w = roll(history, step, trace.summary > 0)
    if (w.moved) { rolls++; why.push('roll') }
    if (w.limited) why.push('limited')
    if (w.capped) why.push('cap')
    if (w.overflow) why.push('overflow')
    if (t.summaryChanged || w.moved) hasSummary = true
    const head = resident + guide + (hasSummary ? trace.summary : 0)
    const changed = !!(t.residentChanged || t.toolsChanged)
    const newHead = !!(t.guideChanged || t.summaryChanged || (w.moved && trace.summary))
    if (!prior) why.push('cold')
    if (t.toolsChanged) why.push('tools')
    if (t.residentChanged) why.push('resident')
    if (t.guideChanged) why.push('guide')
    if (t.summaryChanged || (w.moved && trace.summary)) why.push('summary')
    if (prior && t.wait >= 1800) why.push(!changed && resident && t.wait < 43200 && mixed ? 'shortExpired' : 'expired')
    let historyTokens = 0, stable = 0, stopped = false
    for (const p of history) {
      const media = (i - p.index <= imageLife) ? p.image : 0
      if (media) stopped = true
      if (!stopped) stable += p.size
      historyTokens += p.size + media
    }
    if (stopped) why.push('image')
    if (t.image) why.push('newImage')
    if (t.tools?.length) why.push('continuation')
    const first = history[0]?.index ?? i
    const row = {index:i+1,why,rounds:history.length,...w, tokens:0,read:0,short:0,long:0,
      input:0, output:0,usd:0, calls:0, historyTokens, stable, prefix:0}
    sumHistory += history.length
    let tokens = head + historyTokens + t.q + (t.extra ?? 0) + (t.image ?? 0)
    let wait = t.wait
    const passes = t.tools ?? []
    for (let pass = 0; pass <= passes.length; pass++) {
      const next = passes[pass]
      const output = next ? next.out : t.a
      const follow = pass > 0
      if (follow && wait >= 1800 && !why.includes('toolWait')) why.push('toolWait')
      const eligible = follow ? tokens - passes[pass-1].add : head + stable
      const same = prior && (follow || !changed)
      let prefix = same && wait < (mixed ? 43200 : 1800) ? resident : 0
      if (same && wait < 1800 && (follow || !newHead)) {
        // Only a complete previous checkpoint qualifies. Do not give partial
        // credit to a suffix that merely has the same length after a roll.
        prefix = follow ? prior.tokens : head + (prior.first === first && prior.stable <= stable ? prior.stable : 0)
      }
      prefix = Math.min(prefix, eligible)
      const read = prefix * reuse
      const long = mixed ? resident - Math.min(resident,prefix) * reuse : 0
      const short = Math.max(0, eligible - read - long)
      const pieces = {tokens, read, long, short, input:tokens-eligible, output}
      pieces.usd = cost(pieces,rates)
      for (const key of Object.keys(total)) { row[key] += pieces[key]; total[key] += pieces[key] }
      row.prefix += prefix
      row.calls++
      calls++
      prior = {first,stable,tokens}
      if (next) { tokens += next.add; wait = next.wait }
    }
    if (!why.length) why.push('append')
    rows.push(row)
    history.push({index:i,size:t.q + t.a,image:t.image ?? 0})
  }
  return {plan, step, mixed, rows, calls, rolls, meanHistory:sumHistory/rows.length,
    ...total, hit:total.tokens ? total.read/total.tokens : null}
}

export function compare(trace, options={}) {
  validateTrace(trace)
  const {rates=trace.settings?.rates ?? prices, reuse=(trace.settings?.reuse ?? 100)/100} = options
  priceCheck(rates)
  check(Number.isFinite(reuse) && reuse >= 0 && reuse <= 1, 'reuse')
  return plans.map(plan => run(trace,plan,rates,reuse))
}

// Deterministic invented lengths only. No source conversations or timestamps.
export function sample(kind = 'mixed') {
  check(['mixed','short','long'].includes(kind), 'example')
  return {v:1,resident:4800,guide:900,summary:550,imageLife:2,
    turns:Array.from({length:96},(_,i) => {
      const t = {wait:i === 0 ? 0 : i % 29 === 0 ? 2400 : 45 + (i*43)%190,
        q:36 + (i*29)%85, a:85 + (i*37)%149}
      if (kind === 'long') t.a += i % 12 === 4 ? 2900 : 224
      if (kind === 'mixed') {
        if (i % 19 === 0) t.a += 730
        if (i === 13 || i === 60) t.image = 840
        if (i === 22 || i === 69) t.tools = [{add:1100, out:40, wait:2}]
        if (i === 36) t.toolsChanged = true
        if (i === 79) t.guideChanged = true
      }
      return t
    })}
}
