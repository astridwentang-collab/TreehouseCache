import test from 'node:test'
import assert from 'node:assert/strict'
import {compare,prices,sample,validateTrace,validateReport,inspectReceipt,extractReceipt} from '../src/cache.js'

function trace(n=3) {
  return {v:1,resident:1000,guide:200,summary:50,imageLife:1,
    turns:Array.from({length:n},()=>({q:40,a:60,wait:15}))}
}
const close = (x,y) => assert.ok(Math.abs(x-y)<1e-8, String(x)+' != '+String(y))

test('cold write, then reuse only the previous complete checkpoint',()=>{
  const [short,mixed] = compare(trace())
  assert.deepEqual(short.rows.map(x=>x.read),[0,1200,1300])
  assert.deepEqual(mixed.rows.map(x=>x.long),[1000,0,0])
  assert.deepEqual(mixed.rows.map(x=>x.short),[200,100,100])
  close(mixed.rows[0].usd,(1000*12.5+200*6.25+40*5+60*30)/1e6)
})

test('expiry boundaries are exclusive, measured since the last call',()=>{
  const t=trace(5)
  ;[0,1799,1800,43199,43200].forEach((n,i)=>{t.turns[i].wait=n})
  const [a,b]=compare(t)
  assert.deepEqual(a.rows.map(r=>r.read),[0,1200,0,0,0])
  assert.deepEqual(b.rows.map(r=>r.read),[0,1200,1000,1000,0])
})

test('same-size revisions invalidate only affected prefixes',()=>{
  const t=trace(6)
  t.turns[1].toolsChanged=true
  t.turns[2].guideChanged=true
  t.turns[3].summaryChanged=true
  t.turns[4].residentChanged=true
  t.turns[5].reset=true
  const r=compare(t)[1].rows
  assert.deepEqual(r.map(x=>x.read),[0,0,1000,1000,0,0])
  assert.equal(r[5].rounds,0)
})

test('the 49th and 61st requests roll complete pairs under their respective plans',()=>{
  const [a,,b]=compare(trace(61))
  assert.equal(a.rows[47].rounds,47)
  assert.equal(a.rows[48].rounds,40)
  assert.equal(b.rows[59].rounds,59)
  assert.equal(b.rows[60].rounds,40)
  assert.equal(b.rows[60].read,1000)
  assert.equal(b.rows[60].short,4250)
})

test('an adaptive 12k summary keeps whole pairs in the visible window',()=>{
  const t=trace(62)
  for(let i=0;i<20;i++) t.turns[i].a=710
  const r=compare(t)[2].rows
  assert.equal(r[60].moved,16)
  assert.equal(r[60].rounds,44)
  assert.equal(r[60].limited,true)
  assert.equal(r[61].moved,0)
  t.summary=0
  const noSummary=compare(t)[2].rows[60]
  assert.equal(noSummary.moved,20)
  assert.equal(noSummary.read,1200)
})

test('raw limit, four-pair floor and persistent oversize warning',()=>{
  const t=trace(12)
  t.turns.forEach(p=>{p.a=4000})
  const r=compare(t)[0].rows
  assert.equal(r[8].capped,1)
  assert.equal(r[8].rounds,7)
  t.turns.forEach(p=>{p.a=9000})
  const x=compare(t)[0].rows[5]
  assert.equal(x.rounds,4)
  assert.ok(x.overflow)
})

test('active image interrupts history, expiry permits the next clean write',()=>{
  const t=trace(5)
  t.turns[1].image=500
  const r=compare(t)[1].rows
  assert.deepEqual(r.map(x=>x.read),[0,1200,1300,1300,1500])
  assert.equal(r[1].input,540)
  assert.equal(r[2].input,640)
  assert.equal(r[3].input,40)
})

test('continuations share an input, incur additional usage and do not add history pairs',()=>{
  const t=trace(2)
  t.turns[0].tools=[{out:12,add:80,wait:2},{out:16,add:50,wait:5}]
  const p=compare(t)[0]
  assert.equal(p.calls,4)
  assert.equal(p.rows[0].read,1240+1320)
  assert.equal(p.rows[0].output,88)
  assert.equal(p.rows[1].rounds,1)
  assert.equal(p.rows[1].tokens,1340)
  t.turns[0].tools[1].wait=1800
  assert.equal(compare(t)[0].rows[0].read,1240)
  assert.equal(compare(t)[1].rows[0].read,2240)
})

test('cost ordering can reverse with reuse, all plans conserve the same token categories',()=>{
  const t=sample('short')
  const a=compare(t,{reuse:0}), b=compare(t)
  assert.ok(a[0].usd<a[2].usd && b[0].usd>b[2].usd)
  for(const name of ['short','long','mixed']) for(const reuse of [0,0.17,1]) {
    for(const p of compare(sample(name),{reuse})) {
      for(const row of p.rows) {
        close(row.tokens,row.input+row.read+row.long+row.short)
        assert.ok(row.read<=row.prefix && row.short>=0 && row.long>=0)
      }
      close(p.usd,p.rows.reduce((sum,row)=>sum+row.usd,0))
    }
  }
})

test('observations never change the four estimates, and count every tool pass',()=>{
  const t=trace(1)
  t.turns[0].tools=[{out:1,wait:1,add:20}]
  const expected=compare(t)
  t.observed={plan:'8-short',receipts:[{input:25,output:10}]}
  assert.throws(()=>compare(t))
  t.observed.receipts.push({input:45,output:12,cached:20})
  assert.deepEqual(compare(t),expected)
})

test('saved rates and reuse are reproducible and explicit overrides take precedence',()=>{
  const t=trace()
  const settings={base:'8-short',focus:'20-mixed',round:1,rates:{...prices,input:10},reuse:50}
  assert.deepEqual(compare({...t,settings}),compare(t,{rates:settings.rates,reuse:0.5}))
  assert.deepEqual(compare({...t,settings},{rates:prices,reuse:1}),compare(t))
  assert.throws(()=>validateTrace({...t,settings:{...settings,round:5}}))
})

test('strict trace data, bounded sizes, no text or absolute time fields',()=>{
  const t=trace()
  for(const x of [{...t,path:'x'},{...t,turns:[{...t.turns[0],q:'x'}]},
    {...t,turns:[{...t.turns[0],timestamp:12345}]},{...t,turns:Array(2001).fill(t.turns[0])},
    {...t,turns:[{q:1,a:1,wait:-1}]},{...t,guide:NaN},{...t,summary:Infinity}]) assert.throws(()=>validateTrace(x))
  assert.throws(()=>compare(t,{reuse:1.2}))
  assert.throws(()=>compare(t,{rates:{...prices,read:-1}}))
  assert.throws(()=>validateReport({v:1,mode:'mixed',receipts:[{input:1,output:1,text:'x'}]}))
})

test('missing, zero and partial write information have different outcomes',()=>{
  const r={input:2000,cached:500,output:77}
  assert.equal(inspectReceipt(r).reason,'noWrite')
  assert.equal(inspectReceipt({...r,written:0}).reason,null)
  assert.equal(inspectReceipt({...r,written:40},'mixed').estimated,null)
  assert.equal(inspectReceipt({...r,written:40},'short').short,40)
  assert.equal(inspectReceipt({...r,written:40,short:20},'short').estimated,null)
  assert.equal(inspectReceipt({...r,short:10,long:20},'short').reason,'wrongTier')
  assert.equal(inspectReceipt({...r,cached:null,usd:0}).billed,0)
  assert.equal(inspectReceipt({...r,cached:null}).hit,null)
  assert.throws(()=>inspectReceipt({...r,written:1600}))
  assert.throws(()=>inspectReceipt({...r,written:40,short:10,long:10}))
  assert.throws(()=>inspectReceipt({...r,short:1501}))
})

test('wire normalization drops all non-count material, separates billed USD from local costs',()=>{
  const row=extractReceipt({usage:{input_tokens:1000,output_tokens:20,input_tokens_details:{
    cached_tokens:700,cache_write_tokens_details:{ttl_30m_tokens:100,ttl_12h_tokens:120}}},
    billing:{currency:'USD',amount:0.123},other:'omit'})
  assert.deepEqual(Object.keys(row).sort(),['cached','input','long','output','short','usd','written'])
  const r=inspectReceipt(row,'mixed')
  assert.equal(r.billed,0.123)
  close(r.estimated,(700*0.5+100*6.25+120*12.5+80*5+20*30)/1e6)
  assert.throws(()=>extractReceipt({usage:{input_tokens:4,output_tokens:1,input_tokens_details:{cached_tokens:'0'}}}))
})
