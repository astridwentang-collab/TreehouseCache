import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const read = path => readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n')
const engine = read('src/window.js') + '\n' + read('src/cache.js').replace("import { plans, planWindow } from './window.js'\nexport { plans }",'')
const js = engine.replace(/^export /gm,'') + '\n' + read('web/app.js')
const style = read('web/style.css')
if (/<\/script/i.test(js) || /<\/style/i.test(style)) throw Error('Unsafe inline content')
const digest = data => createHash('sha256').update(data).digest('base64')
const html = read('web/template.html')
  .replace('SCRIPT_DIGEST',digest(js)).replace('STYLE_DIGEST',digest(style))
  .replace('/* STYLE */', () => style).replace('/* APP */', () => js)
if (process.argv.includes('--check')) {
  if (html !== read('index.html')) throw Error('Rebuild index.html with node scripts/build.mjs')
} else writeFileSync(new URL('../index.html', import.meta.url),html)
