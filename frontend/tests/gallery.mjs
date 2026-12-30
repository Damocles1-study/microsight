import assert from 'node:assert/strict'

const centerColor=c=>[...c.getContext('2d').getImageData(c.width/2,c.height/2,1,1).data]
const copper=[255,189,117,255]

export async function gallery(browser,url,dir) {
  for (const [width,height,dpr=1] of [[1440,900],[1280,800],[1024,768],[390,844],[720,450,2],[1152,720,1.25],[1280,800,2]]) {
    const animate=width===1440
    const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:dpr,
      colorScheme:width===1280?'dark':'light',reducedMotion:animate?'no-preference':'reduce'})
    const studio=await context.newPage()
    const errors=[]
    context.on('weberror',e=>errors.push(e.error().message))
    await studio.goto(url)
    await studio.getByText('服务在线').waitFor()
    const requests=[]
    context.on('request',req=>requests.push([req.method(),req.url()]))
    const opened=context.waitForEvent('page')
    await studio.getByRole('link',{name:/展厅/}).click()
    const page=await opened
    page.setDefaultTimeout(5000)
    const shot=name=>page.screenshot({path:dir+name+'.png',fullPage:true})
    const canvas=page.locator('canvas')
    const ready=async()=>{
      await page.getByText(/118\.968/).waitFor()
      await canvas.waitFor()
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
    }
    await ready()
    assert.equal(page.url(),url+'/?gallery')
    assert.ok(requests.every(([method,path])=>method==='GET' && path.startsWith(url+'/')))
    assert.ok(requests.some(([,path])=>path.endsWith('/measurements/clean')))
    assert.ok(!requests.some(([,path])=>path.includes('/specimen/')))
    await shot('圆孔'+width+(dpr===1?'':'@'+dpr))
    const button=name=>page.getByRole('button',{name:new RegExp(name)})
    await button('阵列').press('Enter')
    if (animate) {
      await page.locator('canvas[aria-busy=false]').waitFor()
      assert.deepEqual(await canvas.evaluate(centerColor),[71,119,106,255])
      await shot('阵列1440')
    }
    await button('边缘').press('Space')
    if (animate) {
      const frames=await canvas.evaluate(c=>new Promise(resolve=>{
        const start=performance.now()
        const samples=[]
        function sample(now) {
          const rgb=c.getContext('2d').getImageData(c.width/2,c.height/2,1,1).data
          samples.push(rgb.join(','))
          if (now-start<750) requestAnimationFrame(sample)
          else resolve(samples)
        }
        requestAnimationFrame(sample)
      }))
      assert.ok(new Set(frames).size>2)
      console.log('Gallery transition sampled rAF callbacks over ~750 ms',frames.length)
    }
    assert.equal(await canvas.getAttribute('aria-busy'),'false')
    assert.deepEqual(await canvas.evaluate(centerColor),copper)
    await page.getByText(/视野中心 .*288, 204/).waitFor()
    if(animate || width===390) {
      await shot('边缘'+width)
      const pixels=await canvas.evaluate(c=>{
        const ctx=c.getContext('2d')
        const sample=(x,y)=>[...ctx.getImageData(c.width/2+x*c.width/24,c.height/2+y*c.width/24,1,1).data]
        return [sample(-5,0),sample(5,0),sample(-1,-1)]
      })
      assert.deepEqual(pixels,[[38,38,38,255],[218,218,218,255],copper])
      await page.getByRole('link',{name:/查看实验/}).click()
      await page.getByRole('heading',{name:/孔位 05/}).waitFor()
      await page.getByText('118.968',{exact:true}).waitFor()
      await page.goBack()
      await ready()
      for(const [path,handler] of [
        ['**/measurements/clean',r=>r.abort()],
        ['**/clean/image.png*',r=>r.fulfill({path:'public/mark.svg'})]
      ]) {
        await page.route(path,handler,{times:1})
        await page.reload()
        await page.getByRole('alert').waitFor()
        assert.equal(await page.locator('canvas,.story,.imprint').count(),0)
        await shot('gallery-error-'+width)
        await button('重试').click()
        await ready()
      }
      await page.locator('.story p').evaluate(el=>el.textContent=el.textContent.repeat(5))
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      await page.getByRole('link',{name:/打开工作台/}).click()
      await page.getByText('服务在线').waitFor()
      assert.equal(page.url(),url+'/')
    }
    assert.deepEqual(errors,[])
    await context.close()
    console.log('PASS Gallery',width,height,dpr,animate?'motion':'reduced')
  }
}
