import { sessionToken } from './inspection.ts'

export const choices = {accept:'接受', reject:'驳回', pending:'待复判'}
export type Decision = keyof typeof choices
export type Review = {
  inspection_id:string, request_id:string, decision:Decision, note:string,
  revision:number, created_at:string
}

export function validHistory(items:Review[], id:string) {
  return Array.isArray(items) && items.every((v,i)=>
    v?.inspection_id===id && /^[a-f0-9]{32}$/.test(v.request_id) &&
    v.revision===items.length-i && Object.hasOwn(choices,v.decision) &&
    typeof v.note==='string' && Number.isFinite(Date.parse(v.created_at)))
}

export async function readReviews(id:string, signal:AbortSignal):Promise<Review[]> {
  const response = await fetch('/api/v1/reviews?inspection_id='+id,{signal})
  const data = await response.json()
  if (!response.ok) throw Error(data.message || '复判读取失败')
  if (!validHistory(data,id)) throw Error('复判记录不完整，请核对本机数据库')
  return data
}

export async function submitReview(id:string, key:string, revision:number, decision:Decision, note:string,
                                   signal:AbortSignal):Promise<Review[]> {
  const token = await sessionToken(signal)
  const response = await fetch('/api/v1/reviews', {
    method:'POST', headers:{'X-MicroSight-Token':token,'Content-Type':'application/json'}, signal,
    body:JSON.stringify({inspection_id:id,request_id:key,expected_revision:revision,decision,note})
  })
  const data = await response.json()
  if (!response.ok) throw Error(data.message || '复判未确认，请重新读取')
  const records = await readReviews(id,signal)
  const saved = records.find(item=>item.request_id===key)
  if (!saved || saved.revision!==revision+1 || saved.decision!==decision || saved.note!==note.trim())
    throw Error('无法核实保存结果，请重新读取')
  return records
}
