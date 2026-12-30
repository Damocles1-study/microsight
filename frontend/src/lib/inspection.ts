export const layers = {sample:'待测', reference:'模板', diff:'差分', heatmap:'热图', mask:'掩膜', overlay:'叠加'}
export type Layer = keyof typeof layers
export const directions = {brighter:'变亮', darker:'变暗', mixed:'混合'}
export const reasons = {
  low_texture:'纹理不足', excessive_change:'变化范围过大，请检查对齐和曝光',
  fragmented_mask:'掩膜过于零碎', too_many_components:'候选区域过多',
  all_changes_filtered:'所有变化均被过滤',
}
type Defect = {
  bbox:[number,number,number,number], area_px:number, direction:keyof typeof directions,
  score:number, score_type:string, label:string
}
export type Config = {threshold:number, kernel:number, min_area:number}
export type Result = {
  id:string, engine_version:string, width:number, height:number,
  source_type:'synthetic'|'unspecified', declared_seed:number|null,
  registration:string, verdict:'OK'|'NG'|'REVIEW', reason:keyof typeof reasons|null,
  config:Config, defects:Defect[], preprocess_ms:number, algorithm_ms:number,
  artifacts:Record<Layer,string>, sha256:Record<'sample'|'reference',string>
}
export type Pair = {reference:File, sample:File, seed:number|null}

const positive = (n:number) => Number.isInteger(n) && n>0
const duration = (n:number) => Number.isFinite(n) && n>=0

export function validResult(r:Result, config:Config, seed:number|null) {
  if (!r || !/^[a-f0-9]{32}$/.test(r.id) || r.registration!=='none' ||
      !positive(r.width) || !positive(r.height) || r.width*r.height>24_000_000 ||
      !r.engine_version || typeof r.engine_version!=='string' ||
      !duration(r.preprocess_ms) || !duration(r.algorithm_ms) ||
      r.source_type!==(seed===null?'unspecified':'synthetic') || r.declared_seed!==seed ||
      r.config?.threshold!==config.threshold || r.config.kernel!==config.kernel ||
      r.config.min_area!==config.min_area || !Array.isArray(r.defects) || r.defects.length>500 ||
      !/^[a-f0-9]{64}$/.test(r.sha256?.reference) || !/^[a-f0-9]{64}$/.test(r.sha256?.sample) ||
      !Object.keys(layers).every(k=>r.artifacts?.[k as Layer]===k+'.png')) return false
  if (r.verdict==='REVIEW') return !r.defects.length && Object.hasOwn(reasons,r.reason ?? '')
  if (r.reason!==null || r.verdict!==(r.defects.length?'NG':'OK')) return false
  return r.defects.every(d=>validDefect(d,r.width,r.height))
}

export function validDefect(d:Defect,width:number,height:number) {
  if (!Array.isArray(d?.bbox) || d.bbox.length!==4 || !d.bbox.every(Number.isInteger)) return false
  const [x,y,a,b] = d.bbox
  return x>=0 && x<a && a<=width && y>=0 && y<b && b<=height &&
    positive(d.area_px) && d.area_px<=(a-x)*(b-y) && Object.hasOwn(directions,d.direction) &&
    duration(d.score) && d.score<=255 && d.score_type==='mean_absdiff_gray_0_255' &&
    d.label==='suspected defect'
}

export async function example(signal:AbortSignal): Promise<Pair> {
  async function load(name:string) {
    const response = await fetch('/specimen/pair/'+name,{signal})
    if (!response.ok) throw Error('读取本机合成图失败')
    return new File([await response.blob()], name, {type:'image/png'})
  }
  return {reference:await load('reference.png'), sample:await load('defect.png'), seed:2401}
}

export async function sessionToken(signal:AbortSignal):Promise<string> {
  const session = await fetch('/api/v1/session',{signal})
  if (!session.ok) throw Error('无法建立本机会话')
  const {token} = await session.json()
  if (!/^[a-f0-9]{64}$/.test(token)) throw Error('会话令牌无效')
  return token
}

export async function inspect(pair:Pair, config:Config, signal:AbortSignal):Promise<Result> {
  const token = await sessionToken(signal)
  const query = new URLSearchParams()
  for (const [key,value] of Object.entries(config)) query.set(key,String(value))
  if (pair.seed!==null) query.set('synthetic_seed',String(pair.seed))
  const body = new FormData()
  body.append('reference',pair.reference,'reference.png')
  body.append('sample',pair.sample,'sample.png')
  const response = await fetch('/api/v1/inspections?'+query, {
    method:'POST', headers:{'X-MicroSight-Token':token}, body, signal
  })
  const result = await response.json()
  if (!response.ok) throw Error(result?.message || '检测请求失败')
  if (response.status!==201 || !validResult(result,config,pair.seed)) throw Error('检测结果不完整或不一致')
  return result
}

export async function reopen(id:string, signal:AbortSignal):Promise<Result> {
  if (!/^[a-f0-9]{32}$/.test(id)) throw Error('检测编号格式错误')
  const response = await fetch('/api/v1/inspections/'+id,{signal})
  if (!response.ok) throw Error('无法读取该检测记录，请核对地址和本机文件')
  const result = await response.json()
  if (result?.id!==id || !result.config || !validResult(result,result.config,result.declared_seed))
    throw Error('检测记录不完整或编号不一致')
  return result
}
