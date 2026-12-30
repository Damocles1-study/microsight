import test from 'node:test'
import assert from 'node:assert/strict'
import {camera} from '../src/lib/gallery.ts'

const s={x:240,y:240,tip:[288,204]}
test('array, circle and edge agree on pixel-centre coordinates',()=>{
  assert.deepEqual(camera(s,0),{cx:239.5,cy:159.5,span:480})
  assert.deepEqual(camera(s,1),{cx:s.x,cy:s.y,span:190})
  assert.deepEqual(camera(s,2),{cx:s.tip[0],cy:s.tip[1],span:24})
})
test('the same contour point stays visible during the entire zoom',()=>{
  let previous=Infinity
  for(let i=0;i<=200;i++) {
    const {cx,cy,span}=camera(s,i/100)
    assert.ok(span<previous)
    assert.ok(Math.hypot(s.tip[0]-cx,s.tip[1]-cy)<span*5/12)
    previous=span
  }
})
