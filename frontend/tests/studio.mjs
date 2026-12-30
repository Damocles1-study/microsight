import {difference} from './difference.mjs'
import {gallery} from './gallery.mjs'
import {lab,replayLab} from './measurement.mjs'
import {reviewBatch,restartBatch} from './batches.mjs'
import {reviewPair,verifyRestart} from './reviews.mjs'
import {exercise} from './inspection.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'

assert.equal(process.env.MICROSIGHT_SMOKE_ROOT,dirname(process.cwd()),'请运行 scripts/smoke.sh')
const port = process.env.PORT
assert.match(port,/^[1-9]\d{3,4}$/)
assert.equal(await readFile('../data/logs/'+port+'.pid','utf8'),process.env.SMOKE_PID)
const url = 'http://127.0.0.1:'+port
const dir = '../design/shots/smoke/'
await mkdir(dir, {recursive:true})
if (process.env.A32_RESTART==='1') {
  await verifyRestart(url,dir)
  await restartBatch(url,dir)
  await replayLab(url)
  process.exit(0)
}
const browser = await chromium.launch({channel:'chrome', args:['--disable-background-networking']})
console.log('Chrome',browser.version())
try {
  await gallery(browser,url,dir)
  await difference(browser,url,dir)
  await lab(browser,url,dir)
  const errors = []
  for (const [width,height,dpr=1] of [[1440,900],[1280,800],[1024,768],[390,844],[720,450,2],[1152,720,1.25],[1280,800,2]]) {
    const context = await browser.newContext({viewport:{width,height},deviceScaleFactor:dpr,
      colorScheme:'light',reducedMotion:width===390?'reduce':'no-preference'})
    const page = await context.newPage()
    page.on('pageerror', error=>errors.push(error.message))
    page.setDefaultTimeout(5000)
    const shot = name=>page.screenshot({path:dir+name+'.png',fullPage:true})
    const check = page.getByRole('button',{name:'重新检查服务'})
    const ready = async()=>{
      await page.getByText('服务在线').waitFor()
      await page.locator('figure img').evaluate(el=>el.decode())
      await page.getByText('合成样本').waitFor()
      await page.getByText('说明图 · 仅供预览').waitFor()
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth), width)
    }
    const start = performance.now()
    await page.goto(url)
    await ready()
    if (width===1440) {
      console.log('first navigation to health + decoded PNG (ms)',Math.round(performance.now()-start))
      const warm = []
      for (let i=0; i<10; i++) {
        const t = performance.now()
        await page.reload()
        await ready()
        warm.push(Math.round(performance.now()-t))
      }
      warm.sort((a,b)=>a-b)
      console.log('reload n=10 p50/p95 (ms)',warm[4],warm[9])
    }
    if(width===1440) await shot('preview')
    console.log('PASS',width,height,dpr)
    if(width===1440) {
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      await page.locator('[data-theme=dark]').waitFor()
      await shot('dark')
      await page.getByRole('button',{name:'专注模式'}).focus()
      await page.keyboard.press('Space')
      await page.locator('.focus').waitFor()
      await page.keyboard.press('Escape')
      await check.waitFor()
      await page.context().setOffline(true)
      await check.click()
      await page.getByText('服务不可用').waitFor()
      await shot('offline')
      await page.context().setOffline(false)
      await check.click()
      await ready()
      await page.route('**/specimen/pcb-01.png',route=>route.abort())
      await page.reload()
      await page.getByText('样本加载失败').waitFor()
      await page.getByText('服务在线').waitFor()
      await shot('missing')
      await page.unroute('**/specimen/pcb-01.png')
      await page.getByText('重新加载').click()
      await ready()
      console.log('PASS keyboard, offline/retry, missing/retry')
    }
    const created = []
    page.on('response',r=>{
      if (r.status()===201 && r.url().includes('/inspections?')) created.push(r.json())
    })
    await exercise(page,shot,width,width+'x'+height+(dpr===1?'':'@'+dpr+'x'))
    if(width===1440) {
      await reviewPair(page,shot,url)
      await reviewBatch(page,shot,url,await Promise.all(created))
    }
    if(width===390) {
      assert.ok(await check.evaluate(el=>getComputedStyle(el).transitionDuration.split(',').every(t=>parseFloat(t)===0)))
      await check.evaluate(el=>el.textContent='本机健康检查请求失败，请检查服务是否已经启动，然后重新尝试连接')
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth), width)
    }
    await context.close()
  }
  if (process.env.A1_ID) {
    const page = await browser.newPage({viewport:{width:800,height:800}})
    const response = await page.goto(url+'/api/v1/inspections/'+process.env.A1_ID+'/overlay.png')
    assert.equal(response.status(),200)
    const image = page.locator('img')
    assert.deepEqual(await image.evaluate(async el=>{
      await el.decode()
      return [el.naturalWidth,el.naturalHeight]
    }),[640,640])
    await image.screenshot({path:dir+'synthetic-overlay.png'})
    await page.close()
    console.log('PASS A1 synthetic overlay 640x640')
  }
  assert.deepEqual(errors,[])
} finally { await browser.close() }
