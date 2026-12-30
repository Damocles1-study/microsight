import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { verify } from '../src/lib/measurement.ts'

const run=JSON.parse(readFileSync('../experiments/results/A4-noise.json'))
test('A4 recorded noise experiment includes five complete synthetic frames',()=>{
  assert.equal(verify(run,'noise',null).stats.count,30)
  assert.throws(()=>verify(run,'clean',null))
  assert.throws(()=>verify(run,'noise',128))
})
test('reject mismatched units, incomplete frames, misplaced points and excluded errors',()=>{
  for (const change of [x=>x.unit='mm', x=>x.frames.pop(), x=>x.frames[0].sha256='',
    x=>x.frames[2].holes[4].contour[0]=[80,80],x=>x.frames[0].holes[0].reason='boundary',
    x=>x.frames[0].errors[1]=0,x=>x.stats.count=29]) {
    const copy=structuredClone(run)
    change(copy)
    assert.throws(()=>verify(copy,'noise',null))
  }
})
