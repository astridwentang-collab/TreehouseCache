// Keep metadata local to one authenticated conversation. Only commit a
// completed request. A fingerprint by itself never grants access to history.
import { plans, limits, planWindow } from './window.js'
import { prices, inspectReceipt } from './cache.js'

const shortMs=30*60*1000, longMs=12*60*60*1000
const nextKey = async parts => {
  const bytes = new TextEncoder().encode(JSON.stringify(parts))
  const digest = await globalThis.crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
}
const validHash = value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value)
const units = n => Number.isSafeInteger(n) && n>=0
const keyFor = (scope,model) => {
  if (typeof scope!=='string'||!scope.trim()||typeof model!=='string'||!model.trim())
    throw new TypeError('Supply a private checkpoint scope and model')
  return nextKey(['treehouse-cache-1',scope,model])
}
const stores = new WeakMap()
function registerStore(io) {
  const handle = Object.freeze({
    async clear(scope,model) { io.remove(await keyFor(scope,model)) },
    close() { io.close() }
  })
  stores.set(handle,io)
  return handle
}

export function createCheckpointStore() {
  const cache = new Map()
  return registerStore({
    load:key=>cache.get(key)??[],
    save(key,row) {
      const rows=[row,...(cache.get(key)??[])].slice(0,64)
      cache.delete(key)
      cache.set(key,rows)
      if (cache.size>64) cache.delete(cache.keys().next().value)
    },
    remove:key=>cache.delete(key),
    close:()=>cache.clear()
  })
}

// Node 22.13+. A private file is opt-in. No filesystem access on import.
export async function openCheckpointStore(filename) {
  if (typeof filename!=='string'||!filename.trim()) throw new TypeError('Choose a private SQLite file')
  const { DatabaseSync } = await import('node:sqlite')
  const db=new DatabaseSync(filename)
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS th_cache_v1 (
      id INTEGER PRIMARY KEY, scope TEXT NOT NULL, at INTEGER NOT NULL,
      resident TEXT NOT NULL, size INTEGER NOT NULL, packet TEXT);
      CREATE INDEX IF NOT EXISTS th_cache_scope ON th_cache_v1(scope,at DESC,id DESC);
      CREATE INDEX IF NOT EXISTS th_cache_time ON th_cache_v1(at)`)
    const expire=db.prepare('DELETE FROM th_cache_v1 WHERE at<=?')
    const strip=db.prepare('UPDATE th_cache_v1 SET packet=NULL WHERE at<=? AND packet IS NOT NULL')
    const get=db.prepare('SELECT at,resident,size,packet FROM th_cache_v1 WHERE scope=? AND at<=? ORDER BY at DESC,id DESC LIMIT 64')
    const put=db.prepare('INSERT INTO th_cache_v1(scope,at,resident,size,packet) VALUES(?,?,?,?,?)')
    const prune=db.prepare(`DELETE FROM th_cache_v1 WHERE id IN (
      SELECT id FROM th_cache_v1 WHERE scope=? ORDER BY at DESC,id DESC LIMIT -1 OFFSET 64)`)
    const clear=db.prepare('DELETE FROM th_cache_v1 WHERE scope=?')
    function sweep(now) {
      expire.run(now-longMs)
      strip.run(now-shortMs)
    }
    sweep(Date.now())
    return registerStore({
      load(key,now) { sweep(now); return get.all(key,now) },
      save(key,{at,resident,size,packet}) {
        db.exec('BEGIN IMMEDIATE')
        try {
          put.run(key,at,resident,size,packet)
          prune.run(key)
          sweep(Date.now())
          db.exec('COMMIT')
        } catch (e) { db.exec('ROLLBACK'); throw e }
      },
      remove:key=>clear.run(key), close:()=>db.close()
    })
  } catch (e) { db.close(); throw e }
}

function validWindow(w) {
  return w && Array.isArray(w.rows) && units(w.end) && w.end<=w.rows.length &&
    units(w.guard) && (w.guard===0||w.guard<w.end) &&
    w.rows.every(r=>validHash(r.id)&&units(r.tokens)&&units(r.size)&&typeof r.media==='boolean')
}
function recentRows(rows,now) {
  const result=[]
  for (const {at,resident,size,packet} of rows) {
    if (!validHash(resident)||!units(at)||!units(size)||at>now||now-at>=longMs) continue
    if (now-at>=shortMs) { result.push({at,resident,size}); continue }
    try {
      const p=JSON.parse(packet)
      if (validHash(p.head)&&validWindow(p.actual)&&validWindow(p[8])&&validWindow(p[20]))
        result.push({at,resident,size,...p})
    } catch { /* A damaged hint must not block the chat. */ }
  }
  return result
}

function common(a,b) {
  let i=0
  while(i<a.length&&i<b.length&&a[i].id===b[i].id) i++
  return i
}

// Choose only boundaries in this request's own stable text. Never import
// messages or retrieve a sibling branch. Counts are one-based pair positions.
function selectMarks(rows,prior,fork) {
  const media=rows.findIndex(r=>r.media)
  const end=media===-1?rows.length:media
  let match=0, split=0
  if (fork>0 && fork<end) split=fork
  for (const prev of prior) {
    const n=common(rows,prev.rows)
    if (n<Math.min(end,prev.end)) split=Math.max(split,n)
    for(const count of [prev.end,prev.guard])
      if (count<=n&&count<=end) match=Math.max(match,count)
  }
  const guard=end<2 ? 0 : match>0&&match<end ? match : split||end-1
  return {rows,end,guard,match}
}

// Retain the other cadence's numeric history only along an exact overlap.
// The host still supplies the complete authorized working state on resume.
function project(step,before,prior,mode,fork,imageLife) {
  let rows=before
  for(const p of prior) {
    const n=p.actual.rows.length
    if (!n||n>before.length||common(p.actual.rows,before)!==n) continue
    // Refresh overlapping media flags from this request. Expired images
    // outside the observed window cannot block the alternative forever.
    rows=[...p[step].rows,...before.slice(n)]
    const offset=rows.length-before.length
    rows=rows.map((r,i)=>before[i-offset]?.id===r.id ? before[i-offset] :
      rows.length-i>imageLife ? {...r,media:false} : r)
    break
  }
  const w=planWindow(rows.map(r=>({size:r.tokens+limits.frame,text:r.tokens})),{plan:step+'-short',mode})
  const skip=w.moved+w.capped
  return selectMarks(rows.slice(skip),prior.map(p=>p[step]),fork?fork+rows.length-before.length-skip:0)
}

const estimateSize = text => new TextEncoder().encode(text).length
export async function trackPrefixes({
  store,scope,model,resident,tools,guide,summary,history,before,plan,mode,forkAfter,imageLife,countTokens=estimateSize
}) {
  if(!units(forkAfter)||forkAfter>before.length) throw new RangeError('Invalid forkAfter')
  const io=stores.get(store)
  if (store!=null&&!io) throw new TypeError('Invalid checkpoint store')
  const key=io?await keyFor(scope,model):null
  const at=Date.now()
  const residentKey=await nextKey([model,tools,resident])
  const head=await nextKey([residentKey,guide,summary])
  let available=true, prior=[]
  if(io)try{ prior=recentRows(io.load(key,at),at).filter(r=>r.resident===residentKey) }
  catch{ available=false }
  const matching=prior.filter(r=>r.head===head)
  const measure=async text=>{
    if(!text) return 0
    const n=await countTokens(text)
    if(!units(n)) throw new RangeError('Invalid token count')
    return n
  }
  const rows=await Promise.all(before.map(async p=>({
    id:await nextKey([p.question,p.answer,p.clock,p.version??null]),
    tokens:p.tokens,size:p.tokens+limits.frame+5+await measure(p.clock),media:p.images.length>0
  })))
  const skip=rows.length-history.length
  const actual=selectMarks(rows.slice(skip),matching.map(p=>p.actual),forkAfter-skip)
  const frames={head,actual}
  for(const step of [8,20]) frames[step]=parseInt(plan,10)===step?actual:project(step,rows,matching,mode,forkAfter,imageLife)
  const measured=await measure(JSON.stringify([tools,resident]))
  const fixed=prior[0]?.size||measured
  const front=(await measure(guide))+(await measure(summary))+(guide?5:0)+(summary?5:0)
  const status={stable:actual.end,guard:actual.guard,matched:actual.match,available}
  let confirmed=false
  function confirm(longWritten) {
    if(confirmed||!io||!available) return false
    confirmed=true
    try {
      const size=units(longWritten)&&longWritten>0?longWritten:fixed
      io.save(key,{at,resident:residentKey,size,packet:JSON.stringify(frames)})
      return true
    } catch { status.available=false; return false }
  }
  return {status,confirm,prices:(usage,rates)=>turnPrices(usage,plan,frames,prior,fixed,front,rates)}
}

// Reprice the same observed calls. Output and dynamic tool additions come
// from receipts. Never call a model to predict an alternative summary.
function turnPrices(usage,plan,frames,prior,fixed,front,rates=prices) {
  const calls=usage.filter(r=>r.kind!=='summary')
  if (!calls.length||calls.some(r=>r.policy==='auto'||r.policy!==calls[0].policy)) return null
  const active=parseInt(plan,10)+'-'+calls[0].policy
  let actual=0
  for (const {input,output,cached,written,short,long,policy} of calls) {
    const bill=inspectReceipt({input,output,cached,written,short,long},policy,rates)
    if (bill.estimated==null) return null
    actual+=bill.estimated
  }
  const sum=(frame,n=frame.rows.length)=>frame.rows.slice(0,n).reduce((s,p)=>s+p.size,0)
  const first=calls[0]
  const all=sum(frames.actual)
  const scale=Math.min(1,first.input/Math.max(1,fixed+front+all))
  const base=Math.max(0,first.input-Math.round(scale*all))
  const resident=Math.min(base,first.long||Math.round(fixed*scale))
  const head=Math.min(base,resident+Math.round(front*scale))
  const shortWarm=prior.some(p=>p.actual)
  return [active,...plans.filter(p=>p!==active)].map(id=>{
    const frame=frames[parseInt(id,10)]
    const entry={plan:id,actual:id===active,rounds:frame.rows.length,usd:0}
    if(entry.actual) return {...entry,usd:actual}
    const mixed=id.endsWith('mixed')
    const warm=mixed?prior.length>0:shortWarm
    const change=Math.round(sum(frame)*scale)-Math.round(all*scale)
    let shared=warm?resident:0
    if(prior.some(p=>p.head===frames.head))
      shared=Math.max(shared,head+Math.round(sum(frame,frame.match)*scale))
    for (const [i,r] of calls.entries()) {
      const written=r.written??r.short+r.long
      const eligible=Math.max(0,r.cached+written+change)
      const read=Math.min(eligible,shared)
      const long=!i&&mixed&&!warm?Math.min(eligible-read,resident):0
      entry.usd+=((r.input-r.cached-written)*rates.input+read*rates.read+long*rates.long+
        (eligible-read-long)*rates.short+r.output*rates.output)/1e6
      shared=eligible
    }
    return entry
  })
}
