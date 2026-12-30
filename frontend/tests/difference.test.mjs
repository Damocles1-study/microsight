import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {checkComparison,crop} from '../src/lib/difference.ts'

const recorded=JSON.parse(readFileSync('../experiments/results/A1-defect.json'))
const pair={...recorded,generator:'pcb-pair-2',seed:recorded.declared_seed}
test('only explain the expected synthetic pair with two valid regions',()=>{
  checkComparison(pair)
  for (const change of [{verdict:'OK'}, {verdict:'REVIEW'}, {reason:'low_texture'}, {seed:4100},
    {generator:'unknown'}, {config:{...pair.config,threshold:132}}, {defects:[]},
    {defects:pair.defects.toReversed()}, {defects:[{...pair.defects[0],score:300},pair.defects[1]]}])
    assert.throws(()=>checkComparison({...pair,...change}))
})
test('use the same integer origin for both layers and keep the crop inside the image',()=>{
  assert.deepEqual(pair.defects.map(d=>crop(d.bbox)),[{left:15,top:132},{left:316,top:383}])
  assert.deepEqual(crop([0,0,10,10]),{left:0,top:0})
  assert.deepEqual(crop([620,615,640,640]),{left:416,top:496})
})
