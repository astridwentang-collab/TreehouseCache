// Build one complete, authorized branch at a time. No file access or transport.
// All tool definitions, clocks and guide text must come from the host application.
import { limits, planWindow } from './window.js'
import { trackPrefixes } from './reuse.js'

function string(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError('Expected ' + field)
  return value
}
const msg = (role, content) => ({role, content})
function images(values = []) {
  if (!Array.isArray(values)) throw new TypeError('Expected image URLs')
  return values.map(url => string(url,'image URL'))
}
function user(text, urls) {
  return msg('user', urls.length ? [{type:'input_text', text},
    ...urls.map(image_url => ({type:'input_image',image_url}))] : text)
}
function cleanPair(row) {
  const {question,answer,clock,tokens,version} = row
  if (version!=null && typeof version!=='string' && !Number.isSafeInteger(version)) throw new TypeError('Invalid pair version')
  if (!Number.isSafeInteger(tokens) || tokens < 0 || tokens > Number.MAX_SAFE_INTEGER-limits.frame)
    throw new RangeError('Expected combined text tokens for the pair')
  return {question:string(question,'question'),answer:string(answer,'answer'),
    clock:string(clock,'historical clock'),tokens,images:images(row.images),...(version==null?{}:{version})}
}

// The caller owns the archive. State contains only the raw suffix and the last
// accepted summary. Returning a candidate never mutates the caller's prior state.
async function select(state, plan, summarize) {
  const {history=[],summary=''} = state
  if (!Array.isArray(history) || typeof summary !== 'string') throw new TypeError('Invalid state')
  if (summarize != null && typeof summarize !== 'function') throw new TypeError('Invalid writer')
  const pairs = history.map(cleanPair)
  const counts = pairs.map(p => ({text:p.tokens, size:p.tokens+limits.frame}))
  const mode = summarize ? 'write' : summary ? 'hold' : 'off'
  let window = planWindow(counts,{plan,mode})
  let note = summary
  let status = window.limited && !window.moved ? 'held' : 'unchanged'
  if (mode === 'write' && window.moved) {
    const batch = pairs.slice(0,window.moved).map(({question,answer,clock}) => ({question,answer,clock}))
    // Return null to defer a write. Thrown errors (including revoked access)
    // propagate: a failed permission check must never cause a send.
    const accepted = await summarize({previous:summary,pairs:batch})
    if (accepted == null) {
      window = planWindow(counts,{plan,mode:'hold'})
      status = 'deferred'
    } else {
      note = string(accepted,'updated summary')
      status = 'updated'
    }
  }
  if (window.overflow) throw new RangeError('Raw history exceeds 32000 tokens at the four-pair floor')
  const retained = pairs.slice(window.moved+window.capped)
  return {history:retained,before:pairs,mode:status==='deferred'?'hold':mode,summary:note,window:{...window,status}}
}

// Payload options below are gateway extensions. The standard path emits none.
export function encodeRequest(body, checkpoints, policy) {
  if (!['auto','short','mixed'].includes(policy)) throw new TypeError('Invalid cache policy')
  const request = structuredClone(body)
  if (policy === 'auto') return request
  request.prompt_cache_options = {mode:'implicit',ttl:'30m'}
  for (const {segment,index} of checkpoints) {
    const m = request.input[index]
    if (!m || typeof m.content !== 'string') throw new TypeError('Invalid text boundary')
    const marker = {mode:'explicit'}
    if (segment === 'resident' && policy === 'mixed') marker.ttl = '12h'
    m.content = [{type:'input_text',text:m.content,prompt_cache_breakpoint:marker}]
  }
  return request
}

// Output: body for the caller's client, positional metadata and a completion
// function. Pass only messages already authorized for this request.
export async function prepareTurn({
  model, resident, guide='', tools=[], state={}, summarize, plan='20-mixed',
  format='standard', now='', memory=[], question, imageUrls=[], imageLife=2,
  checkpointStore, scope, forkAfter=0, countTokens
}) {
  string(model,'model')
  string(question,'question')
  if (!['standard','breakpoints'].includes(format)) throw new TypeError('Invalid wire format')
  if (!Number.isInteger(imageLife) || imageLife<0 || imageLife>60) throw new RangeError('Invalid image life')
  if (!Array.isArray(resident) || !resident.length || !Array.isArray(tools) || !Array.isArray(memory))
    throw new TypeError('Invalid input sections')
  const input = resident.map(t => msg('developer',string(t,'resident text')))
  const definitions = structuredClone(tools)
  const currentImages = images(imageUrls)
  const tail = []
  if (now !== '') tail.push(msg('user',string(now,'current clock')))
  for (const item of memory) tail.push(msg('user',string(item,'retrieved context')))
  tail.push(user(question,currentImages))
  const checkpoints = [{segment:'resident',index:input.length-1}]
  if (guide !== '') input.push(msg('developer',string(guide,'guide')))
  const {history,summary,window,before,mode:summaryMode} = await select(state,plan,summarize)
  if (summary) input.push(msg('user',summary))
  const start=input.length
  const residentText=input.slice(0,checkpoints[0].index+1).map(m=>m.content)
  let stable = true, last = -1
  for (const [i,p] of history.entries()) {
    // Historical media can disappear. Never advance a checkpoint past it.
    if (history.length-i > imageLife) p.images = []
    if (p.images.length) stable = false
    input.push(user(p.question,p.images),msg('assistant',p.answer),msg('developer',p.clock))
    if (stable) last = input.length-1
  }
  const tracker=format==='breakpoints' ? await trackPrefixes({
    model,resident:residentText,tools:definitions,guide,summary,history,before,plan,
    mode:summaryMode,forkAfter,imageLife,store:checkpointStore,scope,countTokens
  }) : null
  const guard=tracker?.status.guard
  if (guard) checkpoints.push({segment:'guard',index:start+3*guard-1})
  else if (guide || summary) checkpoints.push({segment:'context',index:start-1})
  if (last >= 0) checkpoints.push({segment:'history',index:last})
  input.push(...tail)
  const base = {model,store:false,input}
  if (definitions.length) base.tools = definitions
  const policy = format === 'standard' ? 'auto' : plan.split('-')[1]
  const marks = checkpoints.map(c=>Object.freeze(c))
  function encode(mode) {
    const body=encodeRequest(base,marks,mode)
    if (mode!=='auto') {
      // Keep text blocks identical when a clock or context mark moves.
      const asBlock=m=>{
        if(typeof m.content==='string') m.content=[{type:'input_text',text:m.content}]
      }
      asBlock(body.input[start-1])
      for(let i=start+2;i<=last;i+=3) asBlock(body.input[i])
    }
    return body
  }
  const body = encode(policy)
  // A tool continuation supplies the full ordered suffix since this question.
  // Prefix messages and definitions are cloned from the same captured request.
  function request(suffix=[], mode=policy) {
    if (!Array.isArray(suffix)) throw new TypeError('Expected a continuation array')
    if (mode !== policy && mode !== 'auto' && !(mode==='short' && policy==='mixed'))
      throw new TypeError('Cannot upgrade cache policy')
    const next = encode(mode)
    next.input.push(...structuredClone(suffix))
    return next
  }
  function complete({answer,clock,tokens,version}) {
    const pair = cleanPair({question,answer,clock,tokens,version,images:imageLife ? currentImages : []})
    // Expire image references as soon as the next turn can no longer use them.
    const next = structuredClone(history)
    for (let i=0;i<next.length;i++) if (next.length-i >= imageLife) next[i].images = []
    return {history:[...next,pair],summary}
  }
  // Low-level clients confirm only after a successful marked response.
  function confirm(usedPolicy,longWritten) {
    return !!tracker && ['short','mixed'].includes(usedPolicy) &&
      (usedPolicy===policy || policy==='mixed') && tracker.confirm(longWritten)
  }
  return {body,policy,checkpoints:Object.freeze(marks),window,request,complete,confirm,
    cache:tracker?.status,compareUsage:tracker?.prices}
}

// Optional integration for fetch-like responses. Scope one sender to a single
// gateway/model. No implicit network, fallback or cross-route capability cache.
export function createSender(send,{retryWithoutMarkers=false}={}) {
  if (typeof send !== 'function' || typeof retryWithoutMarkers !== 'boolean') throw new TypeError('Invalid sender')
  let capability = 'mixed'
  return async (turn,{suffix=[],verify}={}) => {
    const policy = capability === 'auto' ? 'auto' :
      capability === 'short' && turn.policy === 'mixed' ? 'short' : turn.policy
    const attempt = async mode => {
      const body = turn.request(suffix,mode)
      if (verify && await verify() !== true) throw new Error('Request no longer authorized')
      return send(body)
    }
    const response = await attempt(policy)
    if (!retryWithoutMarkers || policy==='auto' || ![400,422].includes(response.status))
      return {response,policy,retried:false}
    const fallback = await attempt('auto')
    if (fallback.ok && capability !== 'auto') capability = policy==='mixed' ? 'short' : 'auto'
    return {response:fallback,policy:'auto',retried:true}
  }
}
