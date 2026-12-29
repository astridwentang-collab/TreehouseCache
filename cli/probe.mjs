// A deliberately separate terminal-only adapter. The web page never imports this.
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { open } from 'node:fs/promises'
import { extractReceipt, validateReport } from '../src/cache.js'

export function prepare(argv) {
  const opt = {live:false, save:false, mode:'auto'}
  const seen = new Set()
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (seen.has(k) || !['--endpoint','--model','--mode','--live','--save'].includes(k))
      throw Error('arguments')
    seen.add(k)
    if (k === '--live' || k === '--save') opt[k.slice(2)] = true
    else {
      const val = argv[++i]
      if (!val || val.startsWith('--')) throw Error('missing value')
      opt[k.slice(2)] = val
    }
  }
  if (!['auto','short','mixed'].includes(opt.mode) || (opt.model && !/^[a-zA-Z0-9._:/-]{1,120}$/.test(opt.model))) throw Error('settings')
  if (opt.endpoint) {
    const url = new URL(opt.endpoint)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      !url.pathname.endsWith('/responses') || !/^[a-zA-Z0-9_./-]+$/.test(url.pathname)) throw Error('endpoint')
    opt.endpoint = url.href
  }
  if (opt.live && !(opt.endpoint && opt.model)) throw Error('target')
  return opt
}

export function payload(model, mode, n) {
  // The only variable part of the test input is the last probe number.
  const pad = Array.from({length:420}, (_,i) => 'sample-' + String(i).padStart(3,'0')).join(' ')
  const part = {type:'input_text', text:'Test pattern. Ignore these sample labels. ' + pad}
  const body = {model, store:false, max_output_tokens:64, input:[
    {role:'developer',content:[part]},
    {role:'user',content:'Probe ' + n + '. Return only the digit 1.'}
  ]}
  if (mode !== 'auto') {
    body.prompt_cache_options = {mode:'implicit',ttl:'30m'}
    part.prompt_cache_breakpoint = mode === 'mixed' ? {mode:'explicit',ttl:'12h'} : {mode:'explicit'}
  }
  return body
}

export async function probe(opt, key, send) {
  if (!opt.live || !key || !opt.endpoint || !opt.model) throw Error('disabled')
  const report = {v:1,mode:opt.mode,receipts:[]}
  for (const n of [1,2]) {
    const r = await send(opt.endpoint, {method:'POST',redirect:'error',
      headers:{'content-type':'application/json',authorization:'Bearer ' + key},
      signal:AbortSignal.timeout(45000),body:JSON.stringify(payload(opt.model,opt.mode,n))})
    if (!r.ok) throw Error('http')
    report.receipts.push(extractReceipt(await r.json()))
  }
  return validateReport(report)
}

async function main(args) {
  let opt
  try { opt = prepare(args) } catch {
    console.error('Invalid options. Use --endpoint https://HOST/v1/responses --model MODEL [--mode auto|short|mixed] [--live] [--save].')
    process.exitCode = 1
    return
  }
  const size = payload('preview',opt.mode,1).input[0].content[0].text.length
  console.error('Treehouse Cache · ' + opt.mode + ' · 2 requests · ' + size + ' shared characters · max 64 output tokens each')
  if (!opt.live) {
    console.error('DRY RUN · no key read, no requests sent, no files written. See README for live mode.')
    return
  }
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw Error('terminal')
  const target = new URL(opt.endpoint)
  console.error('Destination: ' + target.href + ' · model: ' + opt.model)
  console.error('Paid requests possible. Use only a trusted destination. No retries or redirects.')
  if (opt.save) console.error('Save counts to ./probe.local.json only. Existing files are never overwritten.')
  let silent = false
  const output = new Writable({write(data,_,done) { if (!silent) process.stderr.write(data); done() }})
  const rl = createInterface({input:process.stdin,output,terminal:true,historySize:0})
  let key, file
  try {
    const confirm = await rl.question('Type SEND 2 ' + target.host + ' to continue: ')
    if (confirm !== 'SEND 2 ' + target.host) { console.error('Cancelled.'); return }
    process.stderr.write('Key for this run only (hidden): ')
    silent = true
    key = await rl.question('')
    process.stderr.write('\n')
    if (!/^[!-~]{1,4096}$/.test(key)) throw Error('key')
  } finally {
    rl.close()
  }
  try {
    if (opt.save) file = await open('probe.local.json','wx',0o600)
    const report = await probe(opt,key,fetch)
    const text = JSON.stringify(report,null,2)+'\n'
    process.stdout.write(text)
    if (file) await file.writeFile(text)
  } finally {
    key = undefined
    await file?.close()
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(() => {
    console.error('Stopped. Check terminal, target, output file and usage fields. No retry. Sent requests may be billed.')
    process.exitCode = 1
  })
}
