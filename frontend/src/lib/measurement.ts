export const groups = {clean:'标准阵列', noise:'噪声与光照', stress:'异常边缘'}
export type Group = keyof typeof groups
export const shapes:Record<string,string> = {circle:'圆孔', ellipse:'椭圆', notch:'缺口', burr:'毛刺',
  occlusion:'遮挡', clipped:'截断', tiny:'微小孔', empty:'空位'}
export const reasons:Record<string,string> = {empty:'无轮廓', ambiguous:'多条轮廓', boundary:'触及边界',
  too_small:'轮廓过小', degenerate:'无法拟合', poor_fit:'椭圆残差过大'}

type Point = [number,number]
type Fit = {
  area:number, perimeter:number, diameter:number, circularity:number, centroid:Point,
  circle:[number,number,number], ellipse:[number,number,number,number,number],
  circle_rms:number, ellipse_rms:number
}
export type Hole = {contour:Point[], fit:Fit|null, reason:string|null}
export type Frame = {seed:number, sha256:string, threshold:number, holes:Hole[], errors:(number|null)[]}
export type Experiment = {
  group:Group, source:string, unit:string, engine:string, dataset:string, manual_threshold:number|null,
  min_area:number, max_ellipse_rms:number, frames:Frame[], truth:{shape:string,diameter:number|null}[],
  stats:{count:number,total:number,mae:number|null,rmse:number|null,bias:number|null,pooled_sd:number|null}
}

export function verify(data:Experiment, group:Group, threshold:number|null) {
  const n = group==='noise'?5:1
  if (data.source!=='synthetic' || data.unit!=='px' || data.dataset!=='holes-1' ||
      data.engine!=='grid-contour-1' || data.group!==group || data.manual_threshold!==threshold || data.truth.length!==6 ||
      data.frames.length!==n || data.stats.total!==n*6) throw Error()
  let count=0
  data.frames.forEach((frame,index)=>{
    if (!/^[0-9a-f]{64}$/.test(frame.sha256) || frame.seed!==4100+index || frame.holes.length!==6 || frame.errors.length!==6 ||
        !Number.isInteger(frame.threshold) || (threshold!==null && frame.threshold!==threshold)) throw Error()
    frame.holes.forEach(({reason,fit,contour},i)=>{
      if ((!fit && !reason) || (reason!==null && !Object.hasOwn(reasons,reason)) ||
          !Array.isArray(contour) || !Object.hasOwn(shapes,data.truth[i].shape)) throw Error()
      if (contour.some(([x,y])=>!Number.isInteger(x) || !Number.isInteger(y) ||
          Math.floor(x/160)!==i%3 || Math.floor(y/160)!==Math.floor(i/3))) throw Error()
      if (fit && (fit.circle.length!==3 || fit.ellipse.length!==5 || fit.centroid.length!==2 ||
          contour.length<5 || fit.circle[2]<=0 || ![fit.area,fit.perimeter,fit.diameter,fit.circularity,fit.circle_rms,
          fit.ellipse_rms,...fit.centroid,...fit.circle,...fit.ellipse].every(Number.isFinite))) throw Error()
      const d=data.truth[i].diameter
      if (reason || d===null) {
        if (frame.errors[i]!==null) throw Error()
      } else {
        if (!fit || !Number.isFinite(d) || frame.errors[i]!==fit.diameter-d) throw Error()
        count++
      }
    })
  })
  if (count!==data.stats.count || ![data.stats.mae,data.stats.rmse,data.stats.bias]
    .every(x=>count?Number.isFinite(x):x===null)) throw Error()
  return data
}

export async function loadRun(group:Group, threshold:number|null, signal:AbortSignal) {
  const query=threshold===null?'':'?threshold='+threshold
  const res=await fetch('/api/v1/measurements/'+group+query,{signal})
  if (!res.ok) throw Error()
  return verify(await res.json(),group,threshold)
}

export async function loadImage(group:Group, frame:Frame, signal:AbortSignal) {
  const res=await fetch('/api/v1/measurements/'+group+'/image.png?seed='+frame.seed,{signal})
  if (!res.ok) throw Error()
  const blob=await res.blob()
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))
  if (Array.from(hash,x=>x.toString(16).padStart(2,'0')).join('')!==frame.sha256) throw Error()
  const bitmap=await createImageBitmap(blob)
  if (bitmap.width!==480 || bitmap.height!==320) { bitmap.close(); throw Error() }
  return bitmap
}

export function download(run:Experiment) {
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(run,null,2)],{type:'application/json'}))
  a.download='A4-'+run.group+'-'+(run.manual_threshold??'otsu')+'.json'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
