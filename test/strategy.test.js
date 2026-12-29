import test from 'node:test'
import assert from 'node:assert/strict'
import * as kit from '../kit/TreehouseCache.mjs'
import {prepareTurn,planWindow,createChat,createSender,compare,sample} from '../src/index.js'

const opts={resident:['stable','profile'],model:'demo',question:'next',format:'breakpoints'}
const history=n=>Array.from({length:n},(_,i)=>({question:'q'+i,answer:'a'+i,clock:'t'+i,tokens:100}))
const marker=m=>m.content[0]?.prompt_cache_breakpoint
const reply=answer=>({output:[{type:'message',content:[{type:'output_text',text:answer}]}]})

test('same window policy across API, numeric simulator and portable file',async()=>{
  const s=sample('short')
  for (const simulated of compare(s)) {
    const chat=kit.createChat({...opts,plan:simulated.plan,countTokens:s=>s.length,
      summarize:()=> 'new',send:async()=>reply('a')})
    for (const expected of simulated.rows) {
      const r=await chat.ask('q')
      assert.equal(r.window.kept,expected.rounds)
      assert.equal(r.window.moved,expected.moved)
      assert.equal(r.window.capped,0)
    }
  }
  assert.deepEqual(kit.planWindow([{size:100}]),planWindow([{size:100}]))
})

test('the 12h override ends before guide and summary, dynamic content stays last',async()=>{
  const state={history:history(2),summary:'notes'}
  const a=await prepareTurn({...opts,guide:'guide',state,now:'clock',memory:['retrieved']})
  assert.deepEqual(a.checkpoints.map(c=>c.index),[1,6,9])
  assert.deepEqual(a.checkpoints.map(c=>c.segment),['resident','guard','history'])
  assert.equal(marker(a.body.input[3]),undefined)
  assert.deepEqual(a.body.input.map(m=>marker(m)?.ttl).filter(Boolean),['12h'])
  assert.equal(marker(a.body.input[1]).ttl,'12h')
  assert.equal(marker(a.body.input[2]),undefined)
  assert.deepEqual(a.body.input.slice(-3).map(x=>x.content),['clock','retrieved','next'])
  const b=await prepareTurn({...opts,guide:'guide',state,now:'later',question:'new'})
  assert.deepEqual(a.body.input.slice(0,10),b.body.input.slice(0,10))
  const std=await prepareTurn({...opts,format:'standard',state})
  assert.doesNotMatch(JSON.stringify(std.body),/prompt_cache/)
  const short=await prepareTurn({...opts,plan:'8-short',state})
  assert.equal(short.body.prompt_cache_options.ttl,'30m')
  assert.doesNotMatch(JSON.stringify(short.body),/12h/)
})

test('the first live image bounds the history mark and expires after two further questions',async()=>{
  const t=kit.createChat({...opts,send:async body=>{calls.push(body);return reply('ok')}})
  const calls=[]
  await t.ask('first')
  await t.ask('second',{imageUrls:['image-placeholder']})
  for(const text of ['third','fourth','fifth']) await t.ask(text)
  assert.deepEqual(calls.map(c=>c.input.some(m=>m.content[1]?.type==='input_image')),[false,true,true,true,false])
  assert.deepEqual(calls.slice(2).map(c=>c.input.findLastIndex(m=>marker(m))),[4,4,13])
  assert.doesNotMatch(JSON.stringify(t.snapshot()),/image-placeholder/)
})

test('partial summary batch preserves the unmatched tail and avoids duplicating images',async()=>{
  const h=history(60)
  for (const x of h.slice(0,20)) {x.tokens=800;x.images=['img']}
  const turn=await kit.prepareTurn({...opts,state:{history:h},summarize:({pairs})=>{
    assert.equal(pairs.length,15)
    assert.ok(pairs.every(p=>!('images' in p)))
    return 'done'
  }})
  assert.equal(turn.window.kept,45)
  assert.equal(turn.window.summaryInput,12000)
  assert.equal(turn.complete({answer:'ok',clock:'t',tokens:8}).history[0].question,'q15')
  assert.equal(h[15].images.length,1)
})

test('deferred and failed summaries cannot commit a gap',async()=>{
  const state={history:history(60),summary:'before'}
  const hold=await prepareTurn({...opts,state,summarize:()=>null})
  assert.equal(hold.window.status,'deferred')
  assert.equal(hold.window.kept,60)
  const c=createChat({...opts,initialState:state,summarize:true,send:async()=>({ok:false,status:503})})
  await assert.rejects(c.ask('q'),/503/)
  assert.deepEqual(c.snapshot(),state)
  assert.throws(()=>planWindow([{size:-1}]))
  await assert.rejects(prepareTurn({...opts,state:{history:history(4).map(p=>({...p,tokens:9000}))}}),/32000/)
})

test('only the latest four pairs survive a capacity cut if all four fit but a fifth does not',()=>{
  const w=kit.planWindow(Array.from({length:6},()=>({size:7200})))
  assert.equal(w.capped,2)
  assert.equal(w.kept,4)
  assert.equal(w.overflow,false)
})

test('automatic summary is opt-in, and its usage is independent',async()=>{
  const sent=[]
  const c=kit.createChat({...opts,initialState:{history:history(60)},summarize:true,send:async b=>{
    sent.push(b);return reply(sent.length===1?'notes':'done')
  }})
  const r=await c.ask('q')
  assert.deepEqual(r.usage.map(x=>x.kind),['summary','chat'])
  assert.equal(sent[0].tools,undefined)
  assert.equal(sent[0].prompt_cache_options,undefined)
  assert.equal(c.snapshot().summary,'notes')
  assert.equal(c.snapshot().history.length,41)
})

test('continuations preserve the complete marked prefix and keep tool data out of later turns',async()=>{
  const sent=[]
  const t=kit.createChat({...opts,tools:[{type:'function',name:'lookup'}],handleTool:({name,arguments:args})=>{
    assert.equal(name,'lookup');assert.equal(args.n,3);return {result:'transient'}
  },send:async b=>{
    sent.push(b)
    return sent.length===1?{output:[{type:'function_call',call_id:'id1',name:'lookup',arguments:'{"n":3}'}]}:reply('final')
  }})
  const r=await t.ask('q',{memory:['ephemeral']})
  assert.equal(r.usage.length,2)
  assert.deepEqual(sent[1].input.slice(0,-2),sent[0].input)
  assert.deepEqual(sent[0].tools,sent[1].tools)
  assert.equal(sent[1].input.at(-1).type,'function_call_output')
  await t.ask('q2')
  assert.doesNotMatch(JSON.stringify(sent[2]),/ephemeral|transient/)
  assert.equal(t.snapshot().history.length,2)
})

test('failed responses and concurrent writes never advance state',async()=>{
  let release
  const wait=new Promise(r=>{release=r})
  const c=kit.createChat({...opts,send:()=>wait})
  const a=c.ask('first')
  await assert.rejects(c.ask('parallel'),/previous/)
  assert.throws(()=>c.reset(),/during/)
  release({status:'incomplete',output_text:'partial'})
  await assert.rejects(a,/complete/)
  assert.deepEqual(c.snapshot().history,[])
})

test('fallback requires opt-in, retains tool suffix, verifies before retry and learns per sender',async()=>{
  const turn=await prepareTurn(opts)
  const sent=[]
  const tx=createSender(async b=>{
    sent.push(b)
    return b.prompt_cache_options?{ok:false,status:422}:{ok:true,status:200}
  },{retryWithoutMarkers:true})
  const suffix=[{type:'function_call_output',call_id:'id',output:'ok'}]
  assert.equal((await tx(turn,{suffix})).retried,true)
  assert.deepEqual(sent[1].input.at(-1),suffix[0])
  assert.equal((await tx(turn)).retried,true)
  assert.doesNotMatch(JSON.stringify(sent[2]),/12h/)
  assert.equal((await tx(turn)).retried,false)
  let n=0
  const no=createSender(async()=>{n++;return {status:400,ok:false}})
  await no(turn);assert.equal(n,1)
  const check=createSender(async()=>{n++;return {status:422,ok:false}},{retryWithoutMarkers:true})
  await assert.rejects(check(turn,{verify:()=>n===1}),/authorized/)
  assert.equal(n,2)
})

test('transport and token checks fail closed without network activity',async()=>{
  assert.throws(()=>kit.responsesTransport({endpoint:'http://example.invalid/responses',apiKey:'placeholder'}))
  const c=kit.createChat({...opts,countTokens:()=>NaN,send:async()=>reply('answer')})
  await assert.rejects(c.ask('q'),/token count/)
  const guarded=kit.createChat({...opts,verify:()=>false,send:()=>assert.fail('not reached')})
  await assert.rejects(guarded.ask('q'),/authorized/)
})
