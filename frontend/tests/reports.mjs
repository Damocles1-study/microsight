import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const file = format=>'../data/cache/a34-report.'+format
const button = (page,format)=>page.getByRole('button',{name:'下载 '+format.toUpperCase()})

export async function download(page,original,records,format,restart=false) {
  const waiting = page.waitForEvent('download')
  await button(page,format).press('Enter')
  const result = await waiting
  assert.equal(result.suggestedFilename(),'microsight-'+original.id+'-r'+records.length+'.'+format)
  const bytes = readFileSync(await result.path())
  if (format==='json') {
    assert.deepEqual(JSON.parse(bytes),{schema_version:1,inspection:original,reviews:records,
      review_revision:records.length,latest_decision:records[0]?.decision??null})
  } else {
    assert.ok(bytes.toString().startsWith('\ufeff"row_type","inspection_id"'))
    for (const item of records) assert.ok(bytes.includes(item.request_id))
  }
  if (restart) assert.deepEqual(bytes,readFileSync(file(format)))
  else if (records.length) await result.saveAs(file(format))
}

export async function checkReports(page,shot,original,records) {
  const downloads=[]
  page.on('download',d=>downloads.push(d))
  await page.getByLabel('复判备注').fill('未提交的草稿'.repeat(48))
  await page.getByText('未保存的复判不会导出').waitFor()
  await page.route('**/api/v1/reports/**',route=>route.abort(),{times:1})
  await button(page,'csv').click()
  await page.getByText(/报告下载中断/).waitFor()
  assert.equal(await page.locator('.verdict').count(),0)
  await shot('report-error')
  await page.getByRole('button',{name:'重新读取复判'}).click()
  await page.getByText('未保存的复判不会导出').waitFor()
  assert.equal(downloads.length,0)
  await download(page,original,records,'json')
  assert.equal(await page.getByLabel('复判备注').inputValue(),'未提交的草稿'.repeat(48))
  await page.getByLabel('复判备注').fill('')
  await button(page,'csv').click({trial:true})
  await download(page,original,records,'csv')
  assert.equal(downloads.length,2)
  await page.locator('aside').evaluate(e=>e.scrollTop=e.scrollHeight)
  await shot('report')
  console.log('PASS interrupted export, retry, draft excluded, JSON and CSV downloads match inspection + reviews')
}
