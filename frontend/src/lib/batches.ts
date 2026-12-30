import { sessionToken, type Result } from './inspection.ts'
import { choices, type Decision } from './reviews.ts'

export type Batch = {id:string, created_at:string, size:number}
export type Candidate = Pick<Result,'id'|'source_type'> & {
  created_at:string, threshold:number, latest_decision:Decision|null, revision:number
}
export type Member = Candidate & {verdict:Result['verdict']|'ERROR', error:string|null}
export type Library = {inspections:Candidate[], batches:Batch[]}
export type Summary = Batch & ReturnType<typeof counts> & {items:Member[]}

export const states = {unreviewed:'未复判', ...choices}
export const sources = {synthetic:'合成',unspecified:'来源未指定'}
export const verdicts = ['NG','OK','REVIEW','ERROR'] as const
export const validId = (s:string)=>typeof s==='string' && /^[a-f0-9]{32}$/.test(s)
const dated = (r:Batch|Candidate)=>validId(r?.id) && typeof r.created_at==='string' && Number.isFinite(Date.parse(r.created_at))
const batch = (b:Batch)=>dated(b) && Number.isInteger(b.size) && b.size>=2 && b.size<=12
const candidate = (r:Candidate)=>dated(r) && Object.hasOwn(sources,r.source_type) &&
  Number.isInteger(r.threshold) && r.threshold>0 && r.threshold<255 &&
  Number.isInteger(r.revision) && (r.revision===0 ? r.latest_decision===null :
    r.revision>0 && Object.hasOwn(choices,r.latest_decision??''))

export function counts(items:Member[]) {
  const human = {unreviewed:0,pending:0,accept:0,reject:0}
  const algorithm = {NG:0,OK:0,REVIEW:0,ERROR:0}
  for (const item of items) {
    human[item.latest_decision??'unreviewed']++
    algorithm[item.verdict]++
  }
  const remaining = human.unreviewed+human.pending
  return {human,algorithm,remaining,complete:!remaining && !algorithm.ERROR}
}

export function validSummary(s:Summary, id:string) {
  if (!batch(s) || s.id!==id || !Array.isArray(s.items) || s.items.length!==s.size ||
      !s.items.every(i=>candidate(i) && verdicts.includes(i.verdict) &&
        (i.verdict==='ERROR'?typeof i.error==='string' && !!i.error:i.error===null)) ||
      new Set(s.items.map(i=>i.id)).size!==s.size) return false
  const totals = counts(s.items)
  return s.remaining===totals.remaining && s.complete===totals.complete &&
    verdicts.every(k=>s.algorithm?.[k]===totals.algorithm[k]) &&
    (Object.keys(states) as (keyof typeof states)[]).every(k=>s.human?.[k]===totals.human[k])
}

async function request(path:string, signal:AbortSignal, init?:RequestInit) {
  const response = await fetch('/api/v1/batches'+path,{...init,signal})
  const data = await response.json()
  if (!response.ok) throw Error(data?.message || '批次请求失败')
  return data
}
export async function library(signal:AbortSignal):Promise<Library> {
  const data = await request('',signal)
  if (!Array.isArray(data?.inspections) || !data.inspections.every(candidate) ||
      !Array.isArray(data.batches) || !data.batches.every(batch)) throw Error('本机目录不完整')
  return data
}
export async function createBatch(key:string, ids:string[], signal:AbortSignal) {
  const token = await sessionToken(signal)
  const data = await request('',signal,{
    method:'POST',headers:{'X-MicroSight-Token':token,'Content-Type':'application/json'},
    body:JSON.stringify({request_id:key,inspection_ids:ids})
  })
  if (!batch(data) || data.id!==key || data.size!==ids.length) throw Error('无法核实批次，请重试')
}
export async function readBatch(id:string,signal:AbortSignal):Promise<Summary> {
  if (!validId(id)) throw Error('批次编号格式错误')
  const data = await request('/'+id+'/summary',signal)
  if (!validSummary(data,id)) throw Error('无法核实批次成员或统计，请核对本机数据库')
  return data
}
export function failure(e:unknown) {
  return e instanceof TypeError || e instanceof SyntaxError || e instanceof DOMException
    ? '请求中断，请检查本机服务后重试。' : (e as Error).message
}
