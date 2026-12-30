import test from 'node:test'
import assert from 'node:assert/strict'
import {isHealthy} from '../src/lib/health.ts'

const valid = {service:'MicroSight', status:'ok', version:'0.1.0', checked_at:new Date().toISOString()}
test('accept a complete response', ()=>assert.equal(isHealthy(valid), true))
test('reject wrong service, invalid time, missing fields and unhealthy status', ()=>{
  for (const change of [{service:'other'}, {checked_at:'bad'}, {version:null}, {status:'error'}])
    assert.equal(isHealthy({...valid, ...change}), false)
  assert.equal(isHealthy(null),false)
})
