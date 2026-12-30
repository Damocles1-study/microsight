import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {chromium} from 'playwright-core'

const file='../data/cache/a34-batch.json'
const button=(page,name)=>page.getByRole('button',{name,exact:true})
const summary=async(page,url,id)=>(await page.request.get(url+'/api/v1/batches/'+id+'/summary')).json()
const widthOK=async page=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),page.viewportSize().width)

export async function reviewBatch(page,shot,url,created) {
  const members=[created[0],created.find(i=>i.verdict==='OK'),created.find(i=>i.verdict==='REVIEW'),created.at(-1)]
  assert.deepEqual(members.map(x=>x.verdict),['NG','OK','REVIEW','NG'])
  const ids=members.map(i=>i.id)
  await button(page,'批次复判').click()
  for (const id of ids) await page.getByRole('checkbox',{name:id}).check()
  // Only capture the newly created synthetic rows.
  const rows=await page.locator('.batch-options input').evaluateAll(nodes=>nodes.slice(0,5).map(n=>n.getAttribute('aria-label')))
  if (rows.every(r=>created.some(i=>i.id===r))) await shot('batch-picker')
  await button(page,'创建批次').click()
  await page.waitForURL('**/?batch=*')
  await page.locator('.verdict.NG').waitFor()
  const id=new URL(page.url()).searchParams.get('batch')
  const initial=await summary(page,url,id)
  assert.deepEqual(initial.items.map(r=>r.id),ids)
  assert.equal(initial.remaining,3)
  await page.locator('.box').last().click()
  await page.getByRole('heading',{name:'疑似缺陷 #2'}).waitFor()
  await shot('batch')
  // Hold a genuine history GET while switching, then release it after unmount.
  let release
  const barrier=new Promise(resolve=>{ release=resolve })
  const path=url+'/api/v1/reviews?inspection_id='+ids[1]
  await page.route(path,async route=>{
    await barrier
    await route.continue()
  },{times:1})
  const loading=page.waitForRequest(path)
  await button(page,'下一条 ]').click()
  await loading
  await button(page,'下一条 ]').click()
  await page.locator('.verdict.REVIEW').waitFor()
  release()
  await page.getByText('还需复判 3 条').waitFor()
  await page.locator('.batch-row').first().click()
  await page.locator('.verdict.NG').waitFor()
  await page.route('**/api/v1/reviews',route=>route.abort(),{times:1})
  await button(page,'待复判').click()
  await button(page,'保存复判').click()
  await page.getByText('复判状态未确认').waitFor()
  assert.equal(await page.locator('.verdict,.batch-row .OK,.totals progress').count(),0)
  await button(page,'重新读取复判').click()
  await page.getByText('还需复判 3 条').waitFor()
  console.log('PASS failed write recovery + fast switch with pending GET, no stale review state')
  const status=page.getByLabel('状态筛选')
  const source=page.getByLabel('来源筛选')
  const date=page.getByLabel('检测日')
  await status.selectOption('unreviewed')
  const list=page.locator('.batch-row')
  assert.equal(await list.count(),3)
  await status.selectOption('NG')
  assert.equal(await list.count(),2)
  await source.selectOption('unspecified')
  await page.getByText(/无匹配检测/).waitFor()
  await source.selectOption('synthetic')
  await date.fill('2000-01-01')
  assert.equal(await list.count(),0)
  await page.getByText(/无匹配检测/).click()
  assert.equal(await list.count(),4)
  const save=async(decision,text,append=false)=>{
    await button(page,decision).click()
    await page.getByLabel('复判备注').fill('合成验收 · '+text)
    await button(page,append?'追加复判':'保存复判').click()
    await page.locator('.latest').getByText('合成验收 · '+text).waitFor()
  }
  const note=page.getByLabel('复判备注')
  await note.press(']')
  assert.equal(await note.inputValue(),']')
  await button(page,'下一条 ]').click()
  assert.equal(await note.inputValue(),']') // default dismiss, draft still here
  await save('待复判','稍后复核两框')
  await page.locator('.viewport').press(']')
  await page.locator('.verdict.OK').waitFor()
  assert.equal(await note.inputValue(),'')
  await save('接受','本阈值下未见变化')
  await button(page,'下一条 ]').click()
  await page.locator('.verdict.REVIEW').waitFor()
  await save('驳回','变化被过滤，需另行核查')
  await page.getByText('还需复判 1 条').waitFor()
  await page.reload()
  await page.locator('.verdict.REVIEW').waitFor()
  assert.equal(new URL(page.url()).searchParams.get('inspection'),ids[2])
  await page.locator('.viewport').press('[')
  await page.locator('.verdict.OK').waitFor()
  await list.first().click()
  await page.locator('.verdict.NG').waitFor()
  await save('接受','核实两处变化',true)
  await page.getByText('复判完成').waitFor()
  const final=await summary(page,url,id)
  assert.deepEqual(final.human,{unreviewed:0,pending:0,accept:3,reject:1})
  assert.deepEqual(final.algorithm,{NG:2,OK:1,REVIEW:1,ERROR:0})
  assert.ok(final.complete)
  const report=await (await page.request.get(url+'/api/v1/reports/'+ids[0])).json()
  assert.deepEqual(report.inspection,members[0])
  assert.deepEqual(report.reviews.map(r=>r.decision),['accept','pending'])
  writeFileSync(file,JSON.stringify(final,null,2)+'\n')
  await page.route('**/batches/*/summary',r=>r.abort(),{times:1})
  await page.reload()
  await page.getByText(/请求中断/).waitFor()
  assert.equal(await page.locator('.verdict,.totals').count(),0)
  await shot('batch-error')
  await button(page,'重试读取').click()
  await page.getByText('复判完成').waitFor()
  await button(page,'返回单对').click()
  await button(page,'批次复判').click()
  await page.getByLabel('最近批次').selectOption(id)
  await page.getByText('复判完成').waitFor()
  console.log('PASS batch selection, filters, draft protection, navigation, latest totals, history, error + retry, reopen',id)
}

export async function restartBatch(url,dir) {
  const expected=JSON.parse(readFileSync(file))
  const browser=await chromium.launch({channel:'chrome',args:['--disable-background-networking']})
  try {
    const posts=[]
    for (const [width,height,dpr=1] of [[1440,900],[1280,800],[1024,768],[390,844],[720,450,2],[1152,720,1.25],[1280,800,2]]) {
      const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:dpr,
        colorScheme:width===1440?'dark':'light',reducedMotion:'reduce'})
      page.setDefaultTimeout(5000)
      page.on('request',req=>{if(req.method()==='POST') posts.push(req.url())})
      await page.goto(url+'/?batch='+expected.id)
      await page.getByText('复判完成').waitFor()
      await page.locator('.latest').getByText(/核实两处变化/).waitFor()
      assert.deepEqual(await summary(page,url,expected.id),expected)
      await widthOK(page)
      await page.screenshot({path:dir+'batch-'+width+'@'+dpr+'.png',fullPage:true})
      if(width===390) {
        assert.ok((await page.locator('.steps').boundingBox()).y<height)

        await button(page,'下一条 ]').click()
        await page.locator('.verdict.OK').waitFor()
        await widthOK(page)
        await button(page,'返回单对').click()
        await button(page,'批次复判').click()
        await page.getByLabel('最近批次').waitFor()
        await widthOK(page)
        await page.getByLabel('最近批次').selectOption(expected.id)
        await page.getByText('复判完成').waitFor()
      }
      await page.close()
    }
    assert.deepEqual(posts,[])
    console.log('PASS fresh Chrome batch after restart, seven viewports, exact summary without POST, phone navigation')
  } finally {await browser.close()}
}
