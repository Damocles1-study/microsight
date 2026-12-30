// From the project root, after scripts/start.sh. Never control an existing service.
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { chromium } from 'playwright-core'

const port = process.env.PORT ?? '8131'
assert.match(port, /^[1-9]\d{3,4}$/)
assert.ok(+port >= 1024 && +port <= 65535)
assert.equal(process.env.MAC_ONLY, 'true')
const origin = 'http://127.0.0.1:' + port
const restart = process.argv.includes('--restart')
if (restart) assert.ok(process.stdin.isTTY, '重启复验需要交互终端')
const pid = () => readFile('data/logs/' + port + '.pid', 'utf8')
const firstPid = await pid()
const expected = JSON.parse(await readFile('experiments/results/A5.2-difference.json', 'utf8'))
const dir = await mkdtemp('data/cache/demo-')
console.log(origin, 'screenshots', dir)
const browser = await chromium.launch({channel:'chrome', args:['--disable-background-networking', '--no-proxy-server']})
try {
  const context = await browser.newContext({viewport:{width:1440,height:900}, serviceWorkers:'block'})
  context.setDefaultTimeout(6000)
  const errors = []
  context.on('weberror', e => errors.push(e.error().message))
  const allowed = /^\/(?:$|mark\.svg$|assets\/|specimen\/|api\/v1\/(?:health$|measurements\/|gallery\/difference$))/
  let gets = 0
  await context.route('**/*', route => {
    const req = route.request()
    const {origin:host, pathname} = new URL(req.url())
    if (host !== origin || req.method() !== 'GET' || !allowed.test(pathname)) {
      errors.push('Blocked request: ' + req.method() + ' ' + pathname)
      return route.abort()
    }
    gets++
    return route.continue()
  })
  await context.routeWebSocket('**/*', socket => {
    errors.push('Blocked WebSocket')
    socket.close()
  })
  const studio = await context.newPage()
  const shot = (page, name) => page.screenshot({path:dir+'/'+name+'.png', fullPage:true})
  const check = studio.getByRole('button',{name:'重新检查服务'})
  const online = studio.getByText('服务在线')
  await studio.goto(origin)
  await online.waitFor()
  await studio.getByText('说明图 · 仅供预览').waitFor()
  await studio.locator('figure img').evaluate(img => img.decode())
  console.log('Chrome',browser.version(),'PASS Studio health + preview')
  const popup = studio.waitForEvent('popup')
  await studio.getByRole('link',{name:/展厅/}).click()
  const page = await popup
  const button = name => page.getByRole('button',{name,exact:typeof name==='string'})
  const link = name => page.getByRole('link',{name}).click()
  const visible = text => page.getByText(text,{exact:true}).waitFor()
  const scale = async name => {
    await button(name).click()
    await page.locator('canvas[aria-busy=false]').waitFor()
  }
  await scale(/阵列/)
  await scale(/圆孔/)
  await page.getByText(/118\.968/).waitFor()
  await scale(/边缘/)
  await page.getByText(/288, 204/).waitFor()
  const result = page.waitForResponse(origin+'/api/v1/measurements/clean')
  await link(/查看实验/)
  await page.getByRole('heading',{name:/孔位 05/}).waitFor()
  await visible('118.968')
  const run = await (await result).json()
  const area = run.frames[0].holes[4].fit.area
  assert.equal(run.frames[0].seed,4100)
  assert.equal(area,11116)
  await visible('Otsu · 113')
  assert.equal((2*Math.sqrt(area/Math.PI)).toFixed(3),'118.968')
  assert.equal(run.truth[4].diameter,120)
  await visible('-1.032')
  await shot(page,'hole')
  console.log('PASS #05 seed',run.frames[0].seed,'area',area,'px², 118.968 vs 120 px')
  await page.getByLabel('手动阈值').fill('1')
  await button('重算').click()
  await visible('计入 0 / 6')
  assert.equal(await page.locator('.hole-list .bad').count(),6)
  assert.equal(await page.locator('.scores').count(),0)
  await page.getByText(/无轮廓，已排除/).waitFor()
  await shot(page,'excluded')
  await link('恢复自动')
  await visible('计入 6 / 6')
  await visible('118.968')
  console.log('PASS Lab threshold 1 excluded all, restored automatic')
  await page.goto(origin+'/?gallery')
  const compare = async () => {
    const response = page.waitForResponse(origin+'/api/v1/gallery/difference')
    await link(/差异显影/)
    await page.getByRole('slider').waitFor()
    // The page verifies all three image hashes before it enables the slider.
    const {diff_png, ...record} = await (await response).json()
    assert.ok(diff_png)
    assert.deepEqual(record,expected)
    await button(/208 px²/).waitFor()
    await page.getByText(/119, 198/).waitFor()
  }
  await compare()
  const slider = page.getByRole('slider')
  await slider.press('ArrowRight')
  assert.equal(await slider.inputValue(),'77')
  await button('差分').click()
  await page.getByRole('button',{name:'差分',pressed:true,exact:true}).waitFor()
  await button(/252 px²/).click()
  await page.getByText(/422, 445/).waitFor()
  await button('检测框').click()
  await slider.press('Home')
  assert.equal(await slider.inputValue(),'0')
  await page.getByLabel('合成板局部 02，模板覆盖 0%，其余为检测框').waitFor()
  await shot(page,'box')
  console.log('PASS A5.2 result + hashes, slider, difference and box, areas',expected.defects.map(d=>d.area_px))
  if (restart) {
    const terminal = createInterface({input:process.stdin,output:process.stdout})
    try {
      await terminal.question('另一个终端运行 scripts/stop.sh，停止后按回车\n')
      await assert.rejects(pid(),{code:'ENOENT'})
      await check.click()
      await studio.getByText('服务不可用').waitFor()
      await shot(studio,'stopped')
      await terminal.question('重新启动同端口服务，就绪后按回车\n')
      assert.notEqual(await pid(),firstPid)
      await check.click()
      await online.waitFor()
      await link(/尺度展厅/)
      await page.getByText(/118\.968/).waitFor()
      await compare()
      console.log('PASS unavailable, new PID, health recovery + matching gallery results')
    } finally {
      terminal.close()
    }
  }
  assert.deepEqual(errors,[])
  console.log('PASS browser requests:',gets,'same-origin GET, 0 forbidden, 0 page errors')
} finally {
  await browser.close()
}
