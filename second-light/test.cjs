/* Black-box browser regression: read rendered pixels, labels and user controls only. */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');

const entry = pathToFileURL(path.join(__dirname, 'index.html')).href;
const requireGL = process.argv.includes('--require-webgl');

async function readBoard(page) {
  return page.evaluate(() => {
    const results = [];
    for (const name of ['face','edge']) {
      const canvas = document.querySelector('#'+name+'-canvas');
      const bytes = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      const scores = [];
      for (let i=0; i<6; i++) {
        const mean = (top) => {
          let sum = 0;
          for(let y=top; y<top+4; y++) {
            for(let x=i*48+20; x<i*48+28; x++) sum+=bytes[(canvas.width*y+x)*4];
          }
          return sum/32;
        };
        scores.push(Math.max(0, Math.round((mean(17)+mean(27))/2 - mean(22))));
      }
      const printed = [...document.querySelectorAll('#'+name+'-canvas-score span')]
        .map(el=>Number(el.textContent.trim().split(/\s+/).at(-1)));
      results.push({scores,printed});
    }
    return {title:document.querySelector('#title').textContent, results};
  });
}

async function inspect(disabled) {
  const browser=await chromium.launch({channel:'chrome',headless:true,args:disabled?['--disable-webgl']:[]});
  try {
    const ctx=await browser.newContext({offline:true,serviceWorkers:'block',acceptDownloads:false});
    const page=await ctx.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(r.url().startsWith('http'))errors.push('unexpected external request')});
    await page.goto(entry+'#board-07');
    assert.match(await page.locator('#truth').innerText(),/漏掉 01/);
    const rows = async()=>page.locator('#stats tr').evaluateAll(els=>els.map(r=>
      [...r.querySelectorAll('td')].map(e=>parseInt(e.textContent,10))));
    assert.deepEqual(await rows(), [[0,12,48],[32,4,48],[24,4,40]]);
    await page.locator('#gl').click();
    const result=await page.locator('#gpuResult').innerText();
    if(disabled) {
      assert.match(result,/未核对.*CPU/);
      assert.deepEqual(await rows(), [[0,12,48],[32,4,48],[24,4,40]]);
      await page.locator('#noise').uncheck();
      assert.deepEqual(await rows(), [[0,12,48],[32,0,32],[24,0,24]]);
      assert.deepEqual(errors,[]);
      console.log('PASS: CPU table and controls when WebGL is disabled.');
      return;
    }
    for(const noise of [true,false]){
      if(!noise){
        await page.locator('#noise').uncheck();
        await page.locator('#gl').click();
      }
      assert.deepEqual(await rows(), noise?[[0,12,48],[32,4,48],[24,4,40]]:[[0,12,48],[32,0,32],[24,0,24]]);
      assert.equal(await page.locator('#saved').innerText(),noise?'10':'12');
      assert.equal(await page.locator('#lost').innerText(),noise?'2':'0');
      const gl=await page.locator('#gpuResult').innerText();
      if(requireGL||!gl.includes('未核对'))assert.match(gl,/384 \/ 384/);
      assert.ok(await page.locator('#gl').isDisabled());
      const buttons=page.locator('#boards button');
      assert.equal(await buttons.count(),32);
      for(let i=0;i<32;i++){
        await buttons.nth(i).click();
        const {title,results}=await readBoard(page);
        assert.equal(title,'第 '+String(i+1).padStart(2,'0')+' 块');
        for(const run of results)assert.deepEqual(run.scores,run.printed);
      }
      console.log('PASS: side-light artifacts = '+noise+', 384 pixel scores. '+gl);
    }
    await page.goto(entry+'#board-02');
    const png=async name=>page.locator('#'+name+'-canvas').evaluate(c=>c.toDataURL());
    const image1=await png('face'),side1=await png('edge');
    await page.locator('#neighbor').click();
    assert.equal(await png('face'),image1);
    assert.notEqual(await png('edge'),side1);
    await page.locator('#price').focus();
    await page.keyboard.press('ArrowLeft');
    assert.deepEqual(await rows(),[[0,12,36],[32,4,44],[24,4,36]]);
    await page.goto(entry+'#clean-07');
    assert.equal(await page.locator('#noise').isChecked(),false);
    assert.doesNotMatch(await page.locator('#truth').innerText(),/漏掉/);
    assert.deepEqual(errors,[]);
    console.log('PASS: paired images, cost tie and direct links.');
  } finally {
    await browser.close();
  }
}
(async()=>{await inspect(false);await inspect(true)})().catch(error=>{console.error(error);process.exitCode=1});
