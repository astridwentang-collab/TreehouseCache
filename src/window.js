// Pure count-based policy shared by the request builder and numeric replay.
// One chronological entry per complete exchange. Never split an exchange.
export const plans = Object.freeze(['8-short', '8-mixed', '20-short', '20-mixed'])
export const limits = Object.freeze({
  base: 40, summary: 12000, trigger: 32000, target: 24000, floor: 4, frame: 10
})

export function planWindow(pairs, {plan='20-mixed', mode='off'} = {}) {
  if (!plans.includes(plan) || !['off','write','hold'].includes(mode)) {
    throw new TypeError('Invalid plan or summary mode')
  }
  if (!Array.isArray(pairs)) throw new TypeError('Expected complete pairs')
  let raw = 0
  for (const pair of pairs) {
    const {size, text=size} = pair
    if (![size,text].every(n => Number.isSafeInteger(n) && n >= 0) || text > size) {
      throw new RangeError('Invalid pair size')
    }
    raw += size
    if (!Number.isSafeInteger(raw)) throw new RangeError('Invalid total')
  }
  const step = parseInt(plan,10)
  const due = pairs.length >= limits.base + step
  let moved = 0, capped = 0, summaryInput = 0
  if (due && mode === 'off') {
    // A caller may supply the full uncompressed branch on first use.
    moved = Math.floor((pairs.length - limits.base) / step) * step
  } else if (due && mode === 'write') {
    // One summary batch at most. Advance only after the writer accepts it.
    while (moved < step) {
      const {size,text=size} = pairs[moved]
      if (summaryInput + text > limits.summary) break
      summaryInput += text
      moved++
    }
  }
  for (let i=0; i<moved; i++) raw -= pairs[i].size
  if (raw > limits.trigger) {
    while (raw > limits.target) {
      const remaining = pairs.length - moved - capped
      if (remaining <= limits.floor || (remaining <= 8 && raw <= limits.trigger)) break
      raw -= pairs[moved + capped++].size
    }
  }
  return {moved, capped, raw, summaryInput, limited:due && moved < step,
    overflow: raw > limits.trigger, kept:pairs.length - moved - capped}
}
