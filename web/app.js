// Bundled after the calculation module. All dynamic text uses textContent.
const $ = id => document.getElementById(id)
const money = (n,d=4) => n == null ? '—' : '$'+n.toFixed(d)
const percent = n => n == null ? '—' : (100*n).toFixed(1)+'%'
const fmt = n => n == null ? '—' : n.toLocaleString('en-US',{maximumFractionDigits:1})
const label = plan => '滚 '+parseInt(plan,10)+' · '+(plan.endsWith('mixed')?'常驻 12h':'全 30m')
const el = (tag, text, cls) => {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (cls) node.className = cls
  return node
}
const explain = {
  toolWait:'续传间隔超过短档期限',reset:'新分支',cold:'首次写入',roll:'批量滚动',limited:'摘要容量不足',cap:'原文超过 32k，按整轮移出',
  overflow:'保留四轮仍超限',tools:'工具定义变化',resident:'常驻变化',guide:'导航更新',summary:'摘要更新',
  shortExpired:'短档过期，常驻仍有效',expired:'缓存到期',image:'断点停在历史图片前',
  newImage:'当轮含图',continuation:'同轮工具续传',append:'稳定追加'
}
const tabs = {
  sim:['01  /  SIMULATOR','缓存策略实验室','把同一段对话按四种策略重算，看看钱花在了哪里。'],
  audit:['02  /  RECEIPTS','回执核对','把读写数量、费率估算与接口返回的金额分开看。'],
  live:['03  /  PLAYGROUND','本机接口试验','网页不接触密钥。真实请求从你自己的终端发出。']
}
const defaults = {v:1,mode:'mixed',receipts:[
  {input:2800,output:30,cached:0,written:2600,short:500,long:2100},
  {input:3040,output:42,cached:2600,written:200,short:200,long:0},
  {input:3270,output:51,cached:2100,written:860}
]}
const contextKeys = {resident:'常驻',guide:'导航',summary:'摘要',imageLife:'随图轮数'}
const priceKeys = {input:'普通输入',read:'缓存读',short:'写入 30m',long:'写入 12h',output:'输出'}
let view = 'sim', trace = sample(), imported, report = defaults, page = 0, source = '演示数字'
let current = '20-mixed', result, ratesNow = {...prices}, valid = true, linked = false
let round = 61
const colors = [1,2,3,4,5].map(i=>getComputedStyle(document.documentElement).getPropertyValue('--c'+i).trim())
const categories = ['read','short','long','input','output']
function note(text='') {
  $('status').hidden = !text
  $('status').textContent = text
}
function show(name) {
  view = name
  note()
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed',String(b.dataset.view === view))
  for (const k of Object.keys(tabs)) $(k).hidden = k !== name
  ;['kicker','heading','sub'].forEach((id,i) => { $(id).textContent = tabs[name][i] })
  $('load').hidden = $('save').hidden = name === 'live'
  $('save').textContent = name === 'audit' ? '导出回执 ↓' : '导出样本 ↓'
  $('save').disabled = !valid && name === 'sim'
  if (name === 'audit') renderReport()
  if (name === 'sim') update()
}
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => show(b.dataset.view)

function inputs(names, target, values) {
  $(target).replaceChildren()
  for (const [key,title] of Object.entries(names)) {
    const l = el('label',title,'row'), n = el('input')
    n.type = 'number'
    n.min = 0
    n.max = key==='imageLife'?60:target==='rates'?1000000:10000000
    n.step = target === 'rates' ? 'any' : 1
    n.value = values[key]
    n.id = 'n-'+key
    n.required = true
    n.oninput = update
    l.append(n)
    $(target).append(l)
  }
}
function start(t) {
  trace = structuredClone(t)
  inputs(contextKeys,'config',trace)
  $('round').max = trace.turns.length
  round = Math.min(61,trace.turns.length)
  linked = !!trace.observed
  if (linked) {
    $('base').value = trace.observed.plan
    current = trace.observed.plan
    report = {v:1,mode:current.split('-')[1],receipts:trace.observed.receipts}
    source = '随样本导入 · '+label(current)
    page = 0
  }
  if (trace.settings) {
    const s = trace.settings
    $('base').value = s.base
    current = s.focus
    $('reuse').value = s.reuse
    round = s.round
    inputs(priceKeys,'rates',s.rates)
  }
  update()
}
$('reset').onclick = () => {
  $('kind').value = 'mixed'
  $('base').value = '8-short'
  $('reuse').value = 100
  current = '20-mixed'
  inputs(priceKeys,'rates',prices)
  start(sample())
}
$('kind').onchange = () => start($('kind').value==='imported' ? imported : sample($('kind').value))
$('base').onchange = update
$('reuse').oninput = update
$('round').oninput = () => { round = Number($('round').value); inspect() }

function update() {
  note()
  valid = [...document.querySelectorAll('input[type=number]')].every(n=>n.checkValidity())
  $('save').disabled = !valid
  document.querySelector('.results').hidden = !valid
  if (!valid) { note('请填写有效的非负数。上下文使用整数，随图轮数最多 60。'); return }
  for (const k in contextKeys) {
    const v = $('n-'+k).valueAsNumber
    if (trace[k] !== v && linked) { delete trace.observed; linked = false }
    trace[k] = v
  }
  for (const k in priceKeys) ratesNow[k] = $('n-'+k).valueAsNumber
  const reuse = Number($('reuse').value)/100
  $('ratio').textContent = Math.round(reuse*100)+'%'
  const all = compare(trace,{rates:ratesNow,reuse})
  const base = all.find(r=>r.plan===$('base').value)
  const min = Math.min(...all.map(r=>r.usd))
  const winners = all.filter(r=>Math.abs(r.usd-min)<1e-10)
  $('counts').textContent = trace.turns.length+' 轮 · '+base.calls+' 次请求 · '+($('kind').value==='imported'?'导入数据':'演示数字')
  $('best').textContent = money(min)
  $('winner').textContent = winners.length>1 ? winners.length+' 种策略并列最低' : label(winners[0].plan)
  $('saving').textContent = base.usd ? percent((base.usd-min)/base.usd) : '—'
  $('difference').textContent = '节省 '+money(base.usd-min)+'  /  '+trace.turns.length+' 轮'
  $('plans').replaceChildren()
  const observed = trace.observed?.plan
  const priority = r=>r.plan === observed ? 0 : r === base ? 1 : 2
  for (const r of all.sort((a,b)=>priority(a)-priority(b))) {
    const tr = el('tr'), first = el('td'), button = el('button',label(r.plan))
    button.setAttribute('aria-pressed',String(r.plan===current))
    first.append(button)
    if (r.plan===observed) first.append(el('span','有回执','tag'))
    if (r===base) first.append(el('span','基准','tag base'))
    if (winners.includes(r)) first.append(el('span','最低','tag'))
    const delta = r.usd - base.usd
    tr.append(first,el('td',percent(r.hit)),el('td',String(r.rolls)),el('td',money(r.usd)),
      el('td',Math.abs(delta)<1e-10?'—':(delta<0?'−':'+')+money(Math.abs(delta)),delta>0?'up':'delta'))
    tr.onclick = () => {
      current = r.plan
      for (const node of $('plans').children) {
        node.classList.toggle('chosen',node===tr)
        node.querySelector('button').setAttribute('aria-pressed',String(node===tr))
      }
      result = r
      inspect()
    }
    if (r.plan===current) tr.className = 'chosen'
    $('plans').append(tr)
  }
  result = all.find(r=>r.plan===current)
  inspect()
}

function draw() {
  if (!result || view!=='sim' || !valid) return
  const c = $('plot'), w = c.clientWidth, h = c.clientHeight
  if (!w || !h) return
  const ctx = c.getContext('2d'), d = window.devicePixelRatio || 1
  c.width = Math.round(w*d)
  c.height = Math.round(h*d)
  ctx.scale(d,d)
  const n = result.rows.length, step = w/n, peak = Math.max(...result.rows.map(r=>r.usd))
  const scale = (h-12)/(peak || 1)
  $('plotTop').textContent = '最高 '+money(peak,5)+' / 轮'
  ctx.fillStyle = '#e2e8de'
  for (const a of [0,.5,1]) ctx.fillRect(0,h-1-a*(h-12),w,1)
  for (const [i,r] of result.rows.entries()) {
    let y = h-1
    categories.forEach((k,j) => {
      const height = r[k]*ratesNow[k]/1e6*scale
      y -= height
      ctx.fillStyle = colors[j]
      ctx.fillRect(i*step,y,Math.max(.4,step*.81),height)
    })
  }
  ctx.strokeStyle = '#244c3e'
  ctx.lineWidth = 1.6
  ctx.strokeRect((round-.5)*step-Math.max(2,step*.5),2,Math.max(4,step),h-3)
}
function inspect() {
  const r = result.rows[round-1]
  $('round').value = round
  $('last').textContent = '第 '+result.rows.length+' 轮'
  $('selected').textContent = label(current)
  $('roundName').textContent = '第 '+r.index+' 轮 · '+r.calls+' 次请求 · 保留 '+r.rounds+' 轮'
  $('roundCost').textContent = money(r.usd,6)
  $('why').replaceChildren(...r.why.map(k=>el('span',explain[k],k==='append'?'pill':'pill warm')))
  const d = $('detail')
  d.replaceChildren()
  const line = (a,b) => {
    const l = el('div',null,'split')
    l.append(el('span',a),el('span',b))
    d.append(l)
  }
  line('输入 / 其中可复用前缀',fmt(r.tokens)+' / '+fmt(r.prefix)+' tokens')
  line('预计读取 / 30m 写 / 12h 写', [r.read,r.short,r.long].map(fmt).join(' / '))
  line('普通输入 / 输出',fmt(r.input)+' / '+fmt(r.output))
  if (r.moved || r.capped) line('随摘要或批次移出 / 容量移出',r.moved+' / '+r.capped+' 轮')
  if (trace.observed?.plan===current) {
    const from = result.rows.slice(0,round-1).reduce((a,b)=>a+b.calls,0)
    const measured = trace.observed.receipts.slice(from,from+r.calls)
    const read = measured.every(x=>x.cached!=null) ? measured.reduce((a,b)=>a+b.cached,0) : null
    const actual = measured.reduce((a,b)=>a+b.input,0)
    line('回执读取 / 回执输入',fmt(read)+' / '+fmt(actual))
    d.append(el('p',actual!==r.tokens?'回执输入量与模拟不同，请检查封装、图片及分词口径。':
      read===0 && r.prefix>0?'本地存在可复用前缀，但回执读取为零。无法仅凭回执确定原因。':
      '回执仅作对照，不参与模拟排名。'))
  }
  $('issue').value = [
    'Treehouse Cache v0.3.0 | ' + ($('kind').value === 'imported' ? 'custom (trace omitted)' : 'demo: '+$('kind').value),
    'Base: '+$('base').value+' | Focus: '+current+' | Reuse: '+$('reuse').value+'%',
    'Resident / guide / summary / imageLife: '+Object.keys(contextKeys).map(k=>trace[k]).join(' / '),
    'USD per million: '+JSON.stringify(ratesNow),
    'Turn: '+round+' | Calls: '+r.calls+' | Retained pairs: '+r.rounds,
    'Signals: '+r.why.join(', '),
    'Modeled input / reusable / read: '+[r.tokens,r.prefix,r.read].map(fmt).join(' / '),
    '30m / 12h / ordinary / output: '+[r.short,r.long,r.input,r.output].map(fmt).join(' / '),
    'Modeled turn cost: '+money(r.usd,6)
  ].join('\\n')
  draw()
}
$('selectIssue').onclick = () => { $('issue').focus(); $('issue').select() }
$('plot').onclick = e => {
  round = Math.min(result.rows.length,Math.max(1,Math.floor(e.offsetX/$('plot').clientWidth*result.rows.length)+1))
  inspect()
}
new ResizeObserver(draw).observe($('plot'))

const reasons = {noRead:'未报读取量',noWrite:'未报写入量',noSplit:'缺少分档明细',wrongTier:'写入档位与设置不符'}
function renderReport() {
  const {receipts,mode} = report
  $('receiptSource').textContent = source
  $('receiptTitle').textContent = '请求回执 · '+mode
  const rows = receipts.map(r=>inspectReceipt(r,mode,ratesNow))
  const known = rows.filter(r=>r.estimated!=null)
  const sum = known.reduce((a,b)=>a+b.estimated,0)
  $('receiptNote').textContent = receipts.length+' 次请求 · '+known.length+' 次可估价 · 可估部分合计 '+(known.length?money(sum,6):'—')+' · 未知项不按零计'
  $('receipts').replaceChildren()
  for (let i=page*12;i<Math.min(receipts.length,(page+1)*12);i++) {
    const row = receipts[i], r = rows[i], tr = el('tr')
    const cells = [i+1,fmt(row.input),fmt(row.output),fmt(row.cached),fmt(r.short),fmt(r.long),percent(r.hit),money(r.estimated,6),money(r.billed,6)]
    tr.append(...cells.map(v=>el('td',v)))
    $('receipts').append(tr)
  }
  $('auditText').replaceChildren()
  for (const [k,text] of Object.entries(reasons)) {
    const n = rows.filter(r=>r.reason===k).length
    if (n) $('auditText').append(el('p',text+'，共 '+n+' 次未估价。'))
  }
  const missing = rows.filter(r=>r.billed==null).length
  if (missing) $('auditText').append(el('p',missing+' 次未收到 USD 金额。表内“—”表示未知。'))
  $('prev').disabled = page===0
  $('next').disabled = (page+1)*12>=rows.length
  $('page').textContent = (page+1)+' / '+Math.ceil(rows.length/12)
}
$('prev').onclick = () => { page--;renderReport() }
$('next').onclick = () => { page++;renderReport() }
$('load').onclick = () => $('file').click()
$('file').onchange = async () => {
  const file = $('file').files[0]
  $('file').value = ''
  if (!file) return
  try {
    if (file.size > 2000000) throw Error()
    const value = JSON.parse(await file.text())
    if (Object.hasOwn(value,'receipts')) {
      report = validateReport(value)
      source = '导入的数字回执'
      page = 0
      show('audit')
    } else {
      imported = validateTrace(value)
      $('kind').querySelector('[value=imported]').disabled = false
      $('kind').value = 'imported'
      start(imported)
      show('sim')
    }
  } catch {
    note('未导入。仅支持 2 MB 内、字段符合示例且读写数量一致的数字 JSON。可先导出样本查看格式。')
  }
}
$('save').onclick = () => {
  const data = view==='sim' ? validateTrace({...trace,settings:{
    base:$('base').value,focus:current,round,reuse:Number($('reuse').value),rates:ratesNow
  }}) : report
  const a = document.createElement('a')
  a.download = view==='sim'?'trace.local.json':'receipts.local.json'
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
inputs(priceKeys,'rates',prices)
start(trace)
