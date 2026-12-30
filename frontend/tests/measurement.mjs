import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

const button=(p,name)=>p.getByRole('button',{name,exact:true})
const archive='../data/cache/a4-noise.json'

export async function lab(browser,url,dir) {
  const errors=[]
  for (const [width,height,dpr=1] of [[1440,900],[1280,800],[1024,768],[390,844],[720,450,2],[1152,720,1.25],[1280,800,2]]) {
    const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:dpr,
      colorScheme:width===1280?'dark':'light',reducedMotion:'reduce'})
    const studio=await context.newPage()
    await studio.goto(url)
    const opened=context.waitForEvent('page')
    await studio.getByRole('link',{name:/量测 Lab/}).click()
    const page=await opened
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(5000)
    const shot=name=>page.screenshot({path:dir+'lab-'+name+'.png',fullPage:true})
    const canvas=page.locator('canvas')
    const ready=async n=>{
      await page.getByText('计入 '+n,{exact:true}).waitFor()
      await canvas.waitFor()
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      assert.equal(await page.locator('.dots i').count(),Number(n.split('/')[0]))
    }
    await ready('6 / 6')
    const box=await canvas.boundingBox()
    await canvas.click({position:{x:box.width*5/6,y:box.height*.75}})
    await page.getByText('77.637',{exact:true}).waitFor()
    if (width===1440) {
      await shot('ellipse')
      await button(page,'边缘放大').press('Enter')
      await page.getByText(/像素网格/).waitFor()
      await shot('detail')
      await button(page,'返回阵列').click()
      await button(page,'叠加层').click()
      assert.deepEqual(await canvas.evaluate(c=>{
        const ctx=c.getContext('2d')
        return [[0,0],[80,80],[240,240]].map(([x,y])=>ctx.getImageData(x*c.width/480,y*c.height/320,1,1).data[0])
      }),[218,38,38])
      await page.getByLabel('手动阈值').fill('96')
      await button(page,'重算').click()
      await page.getByText('手动 · 96').waitFor()
      await page.getByRole('heading',{name:/孔位 06/}).waitFor()
      await page.getByLabel('手动阈值').fill('1')
      await button(page,'重算').click()
      await ready('0 / 6')
      assert.equal(await page.locator('.hole-list .bad').count(),6)
      await shot('empty')
      await page.getByText('恢复自动').click()
      await ready('6 / 6')
    }
    await page.getByRole('link',{name:'噪声与光照'}).click()
    await ready('30 / 30')
    await page.getByLabel('帧种子').selectOption('3')
    await page.waitForURL('**/*frame=3')
    await ready('30 / 30')
    await page.locator('.hole-list button').last().press('Space')
    await page.getByRole('heading',{name:/孔位 06/}).waitFor()
    await page.evaluate(()=>window.scrollTo(0,0))
    await shot(width+'@'+dpr)
    if(width===1440 || width===390) {
      const downloaded=page.waitForEvent('download')
      await button(page,'导出本组 JSON').click()
      const file=await downloaded
      assert.equal(file.suggestedFilename(),'A4-noise-otsu.json')
      const exported=JSON.parse(readFileSync(await file.path()))
      assert.deepEqual(exported,await (await page.request.get(url+'/api/v1/measurements/noise')).json())
      if(width===1440) await file.saveAs(archive)
      await page.getByRole('link',{name:'异常边缘'}).click()
      await ready('0 / 6')
      await page.locator('.hole-list button').nth(3).click()
      await page.getByText(/触及边界/).waitFor()
      await shot('stress-'+width)
      await page.route('**/measurements/stress/image.png*',r=>r.abort(),{times:1})
      await page.reload()
      await page.getByRole('alert').waitFor()
      assert.equal(await page.locator('canvas,.scores,.hole-list').count(),0)
      await shot('error-'+width)
      await button(page,'重试').click()
      await ready('0 / 6')
      await page.getByText(/触及边界/).waitFor()
    }
    await context.close()
    console.log('PASS Lab',width,height,dpr)
  }
  assert.deepEqual(errors,[])
}

export async function replayLab(url) {
  const browser=await chromium.launch({channel:'chrome',args:['--disable-background-networking']})
  try {
    const page=await browser.newPage()
    const response=page.waitForResponse(url+'/api/v1/measurements/noise')
    await page.goto(url+'/?lab=noise&frame=3&hole=5')
    await page.getByRole('heading',{name:/孔位 06/}).waitFor({timeout:5000})
    assert.deepEqual(await (await response).json(),JSON.parse(readFileSync(archive)))
    console.log('PASS Lab after restart, exact full experiment vs browser JSON')
  } finally {await browser.close()}
}
