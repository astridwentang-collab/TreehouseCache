// Run with Node 22+. The default mode never uses an endpoint or a key.
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { createChat, responsesTransport } from './TreehouseCache.mjs'

async function demo() {
  console.log('OFFLINE · 61 turns · no network · no key · no charges')
  const print = new Set([1,2,48,49,60,61])
  for (const plan of ['8-short','20-mixed']) {
    let writes=0
    const client=createChat({
      model:'offline',resident:['Respond briefly.'],guide:'Reference guide',plan,format:'breakpoints',
      countTokens:text=>text.length,
      summarize:({pairs})=>{writes++;return 'Demo batch size '+pairs.length},
      send:async body=>({output_text:'Demo answer '+body.input.length})
    })
    const rows=[]
    for (let n=1;n<=61;n++) {
      const {window,checkpoints}=await client.ask('Item '+n)
      if (print.has(n)) rows.push({turn:n,history:window.kept,moved:window.moved,
        marks:checkpoints.map(m=>m.segment+'@'+m.index).join(' ')})
    }
    console.log(plan,'· summary batches:',writes)
    console.table(rows)
  }
}

async function live(args) {
  if (!process.stdin.isTTY || !process.stderr.isTTY || args.length<3 || args.length>5)
    throw Error('Interactive terminal required')
  const [endpoint,model,choice,...flags]=args
  const url=new URL(endpoint)
  if (url.protocol!=='https:' || url.username || url.password || url.search || url.hash ||
      !url.pathname.endsWith('/responses') || !/^[\w.\-/:]+$/.test(model) ||
      !['auto','short','mixed'].includes(choice) || flags.some(x=>!['--summary','--step8'].includes(x)))
    throw Error('Invalid options')
  const step=flags.includes('--step8')?8:20
  const summarize=flags.includes('--summary')
  console.error('Destination:',url.href,'· Model:',model,'· Policy:',choice,'· Step:',step)
  console.error('PAID MODE. Each message sends your text and recent history to this host.')
  console.error(summarize?'Summary enabled: up to one extra request per turn.':'No summary requests.')
  console.error('No saving, automatic retries or redirects. Type /exit to leave or /reset to clear.')
  let hidden=false
  const output=new Writable({write(data,_,done){ if (!hidden) process.stderr.write(data); done() }})
  const rl=createInterface({input:process.stdin,output,terminal:true,historySize:0})
  try {
    if (await rl.question('Type LIVE '+url.host+' to continue: ')!=='LIVE '+url.host) return
    process.stderr.write('API key (hidden): ')
    hidden=true
    const send=responsesTransport({endpoint,apiKey:await rl.question('')})
    hidden=false
    process.stderr.write('\n')
    const chat=createChat({model,send,resident:['You are a helpful assistant.'],summarize,
      plan:step+'-'+(choice==='mixed'?'mixed':'short'), format:choice==='auto'?'standard':'breakpoints'})
    while (true) {
      const question=await rl.question('You > ')
      if (question==='/exit') break
      if (question==='/reset') {await chat.reset();console.log('Cleared.');continue}
      if (!question.trim()) continue
      const {answer,window,usage,comparison,cache}=await chat.ask(question)
      console.log('Assistant >',answer.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g,''))
      console.log('History:',window.kept,'· Rolled:',window.moved,'· Size trim:',window.capped)
      console.table(usage)
      if(cache) console.log('Locally matched pairs:',cache.matched,'· Protected through:',cache.guard)
      if(comparison) console.table(comparison.map(({plan,actual,rounds,usd})=>({
        plan, basis:actual?'usage':'simulation', rounds, USD:usd.toFixed(6)
      })))
    }
  } finally { rl.close() }
}
const args=process.argv.slice(2)
try {
  if (!args.length) await demo()
  else if (args[0]==='--live') await live(args.slice(1))
  else throw Error('Unknown option')
} catch (error) {
  const message=String(error.message)
  if (/^Model request failed \(HTTP \d+\)$/.test(message)) console.error(message)
  console.error('Stopped. Check START.md, gateway support and model settings. No automatic retry.')
  process.exitCode=1
}
