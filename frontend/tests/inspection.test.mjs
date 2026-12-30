import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {validResult} from '../src/lib/inspection.ts'

const archived = name=>JSON.parse(readFileSync('../experiments/results/A1-'+name+'.json'))
const ng = archived('defect')
const ok = archived('clean')
const valid = r=>validResult(r,ng.config,2401)

test('accept recorded A1 payloads',()=>{
  for (const name of ['clean','defect','faint','glare']) assert.equal(valid(archived(name)),true)
})
test('fail closed on inconsistent verdict, reason, engine mode or missing layer',()=>{
  for (const patch of [{verdict:'NG'}, {verdict:'ERROR'}, {reason:'low_texture'}, {defects:ng.defects},
    {artifacts:{}}, {id:'..'}, {sha256:null}, {registration:'failed'}, {declared_seed:null},
    {config:{...ok.config,threshold:17}}, {algorithm_ms:-1}]) assert.equal(valid({...ok,...patch}),false)
  assert.equal(valid({...ok,verdict:'REVIEW',reason:'low_texture'}),true)
})
test('reject invalid coordinates, class or score',()=>{
  for (const patch of [{bbox:[0,0,641,2]},{bbox:[3,2,1,2]},{bbox:[1,1,2,2]}, {score:256},
    {score_type:'probability'}, {label:'classified'}]) {
    assert.equal(valid({...ng,defects:[{...ng.defects[0],...patch}]}),false)
  }
})
