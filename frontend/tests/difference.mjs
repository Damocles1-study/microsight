import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'

export async function difference(browser,url,dir) {
  for (const [width,height,dpr=1] of [[1440,900],[1280,800],[1024,768],[390,844],[720,450,2],[1152,720,1.25],[1280,800,2]]) {
    const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:dpr,
      colorScheme:width===1280?'dark':'light',reducedMotion:width===1440?'no-preference':'reduce'})
    page.setDefaultTimeout(5000)
    const errors=[],requests=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>requests.push([r.method(),r.url()]))
    const button=name=>page.getByRole('button',{name,exact:typeof name==='string'})
    const shot=name=>page.screenshot({path:dir+name+'.png',fullPage:true})
    const canvas=page.locator('canvas')
    const slider=page.getByRole('slider')
    const save=async name=>{
      if (width!==1440) return
      const png=await canvas.evaluate(c=>c.toDataURL().split(',')[1])
      await writeFile('../data/cache/a52-'+name+'.png',Buffer.from(png,'base64'))
    }
    await page.goto(url+'/?gallery')
    await page.getByText(/118\.968/).waitFor()
    await page.getByRole('link',{name:/差异显影/}).click()
    await slider.waitFor()
    assert.equal(page.url(),url+'/?gallery=diff')
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
    await button(/208 px²/).waitFor()
    await save('split')
    await shot('compare-'+width+'@'+dpr)
    let rect=await canvas.boundingBox()
    const seam=await page.locator('.seam').boundingBox()
    assert.ok(Math.abs((seam.x+1-rect.x)/rect.width-76/224)<.002)
    await slider.press('ArrowRight')
    assert.equal(await slider.inputValue(),'77')
    await slider.press('End')
    assert.equal(await slider.inputValue(),'224')
    await save('reference')
    await button('左右对照').press('Enter')
    await canvas.scrollIntoViewIfNeeded()
    rect=await canvas.boundingBox()
    await page.mouse.move(rect.x+rect.width*76/224,rect.y+rect.height*.24)
    await page.mouse.down()
    await page.mouse.move(rect.x+rect.width*.7,rect.y+rect.height*.24,{steps:8})
    await page.mouse.up()
    assert.ok(Math.abs(+await slider.inputValue()-157)<=1)
    await button('只看待测').click()
    await save('sample')
    await button('差分').press('Space')
    await save('diff')
    await button('左右对照').click()
    if (width===1440) await shot('difference')
    await button(/252 px²/).click()
    await page.getByText(/422, 445/).waitFor()
    await save('second-diff')
    await button('检测框').click()
    if (width===390 || width===1440) await shot('box-'+width)
    await slider.press('Home')
    await save('box')
    await button('只看模板').click()
    await save('second-reference')
    if (width===390 || width===1440) {
      await page.locator('.diff-story p').evaluate(el=>el.textContent=el.textContent.repeat(5))
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      for (const [path,handler] of [
        ['**/gallery/difference',r=>r.abort()],
        ['**/pair/defect.png',r=>r.fulfill({path:'../data/samples/a1/pcb-pair-2/2401/reference.png'})],
        ['**/gallery/difference',async r=>{
          const data=await (await r.fetch()).json()
          await r.fulfill({json:{...data,sha256:{...data.sha256,diff:'0'.repeat(64)}}})
        }]
      ]) {
        await page.route(path,handler,{times:1})
        await page.reload()
        await page.getByRole('alert').waitFor()
        assert.equal(await page.locator('canvas,.regions,.reading,.imprint').count(),0)
        await shot('diff-error-'+width)
        await button('重试').click()
        await slider.waitFor()
      }
      await page.getByRole('link',{name:/尺度展厅/}).click()
      await page.getByText(/118\.968/).waitFor()
    }
    assert.ok(requests.every(([method,path])=>method==='GET' && path.startsWith(url+'/')))
    assert.deepEqual(errors,[])
    await page.close()
    console.log('PASS difference',width,height,dpr)
  }
}
