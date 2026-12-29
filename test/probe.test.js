import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {prepare,payload,probe} from '../cli/probe.mjs'

const target = ['--endpoint','https://example.invalid/v1/responses','--model','demo']
test('offline by default, even if a target is present',async()=>{
  const r=spawnSync(process.execPath,['cli/probe.mjs',...target],{encoding:'utf8'})
  assert.equal(r.status,0)
  assert.equal(r.stdout,'')
  assert.match(r.stderr,/DRY RUN/)
  await assert.rejects(probe(prepare(target),'placeholder',()=>assert.fail('network')))
})
test('reject insecure targets, inline credentials, queries, unknown flags and missing live parameters',()=>{
  for(const url of ['http://example.invalid/responses','https://x@example.invalid/responses',
    'https://example.invalid/responses?x=1','https://example.invalid/responses#frag','https://example.invalid/other'])
    assert.throws(()=>prepare(['--endpoint',url]))
  for(const args of [['--key','omit'],['--live'],['--mode','other'],['--live','--live']]) assert.throws(()=>prepare(args))
})
test('generic payload has no cache extension, tiers are opt-in',()=>{
  assert.ok(!('prompt_cache_options' in payload('m','auto',1)))
  assert.equal(payload('m','short',1).input[0].content[0].prompt_cache_breakpoint.ttl,undefined)
  assert.equal(payload('m','mixed',1).input[0].content[0].prompt_cache_breakpoint.ttl,'12h')
})
test('mock transport receives two bounded calls, only counts survive',async()=>{
  const sent=[]
  const r=await probe(prepare([...target,'--live']),'placeholder',async(url,req)=>{
    assert.equal(url,target[1])
    assert.equal(req.redirect,'error')
    const data=JSON.parse(req.body)
    assert.equal(data.max_output_tokens,64)
    assert.equal(data.store,false)
    sent.push(data)
    return {ok:true,json:async()=>({ignored:'omit',usage:{input_tokens:1300,output_tokens:1}})}
  })
  assert.equal(sent.length,2)
  assert.deepEqual(sent[0].input[0],sent[1].input[0])
  assert.notDeepEqual(sent[0].input[1],sent[1].input[1])
  assert.equal(r.receipts.length,2)
  assert.doesNotMatch(JSON.stringify(r),/omit|placeholder|example|demo|sample-/)
})
test('stop on rejection or unusable response, without retry or body logging',async()=>{
  for(const response of [{ok:false},{ok:true,json:async()=>({})}]) {
    let n=0
    await assert.rejects(probe(prepare([...target,'--live']),'placeholder',async()=>{ n++;return response }))
    assert.equal(n,1)
  }
})
test('browser artifact has no transport, persistence, remote resources or terminal module',()=>{
  const page=readFileSync(new URL('../index.html',import.meta.url),'utf8')
  assert.match(page,/connect-src 'none'/)
  assert.doesNotMatch(page,/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage|<script[^>]+src=|node:readline|authorization:/i)
})
