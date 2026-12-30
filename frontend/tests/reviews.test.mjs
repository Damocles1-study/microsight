import assert from 'node:assert/strict'
import test from 'node:test'
import {validHistory} from '../src/lib/reviews.ts'

const id='0'.repeat(32)
const first={inspection_id:id,request_id:'a'.repeat(32),decision:'pending',
  note:'查看模板',revision:1,created_at:'2026-12-15T11:00:00Z'}
const next={...first,request_id:'b'.repeat(32),revision:2,decision:'accept'}
test('history is newest first and scoped to this inspection',()=>{
  assert.ok(validHistory([],id))
  assert.ok(validHistory([next,first],id))
  assert.ok(!validHistory([first,next],id))
  assert.ok(!validHistory([next],id))
  assert.ok(!validHistory([first],'d'.repeat(32)))
})
test('reject malformed review data',()=>{
  for (const patch of [{decision:'OK'},{created_at:'invalid'},{note:123},{request_id:null}])
    assert.ok(!validHistory([{...first,...patch}],id))
})
