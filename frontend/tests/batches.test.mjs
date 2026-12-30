import test from 'node:test'
import assert from 'node:assert/strict'
import {counts,validSummary} from '../src/lib/batches.ts'

const id='c'.repeat(32)
const created_at='2026-12-15T10:00:00Z'
const items=['NG','OK','REVIEW'].map((verdict,i)=>({
  verdict,id:String(i).repeat(32),created_at,error:null,source_type:'synthetic',threshold:35,
  latest_decision:[null,'accept','pending'][i],revision:[0,2,1][i]
}))
const summary={id,created_at,size:3,items,...counts(items)}
test('count latest decisions, not versions, keep pending open',()=>{
  assert.deepEqual(summary.human,{accept:1,reject:0,pending:1,unreviewed:1})
  assert.equal(summary.remaining,2)
  assert.ok(validSummary(summary,id))
})
test('reject bad batch identity, membership, verdicts and mismatched counts',()=>{
  for (const change of [{id:items[1].id},{size:2},{items:[items[0],items[1],items[0]]},
    {items:[items[0],items[1],{...items[2],verdict:'UNKNOWN'}]},
    {human:{...summary.human,accept:2}},{algorithm:{}},{remaining:1},{complete:true}])
    assert.equal(validSummary({...summary,...change},id),false)
})
