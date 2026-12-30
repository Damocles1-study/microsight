import {example, validDefect, type Result} from './inspection.ts'

type Comparison=Pick<Result,'source_type'|'engine_version'|'verdict'|'reason'|'config'|'defects'> & {
  generator:string, seed:number, sha256:Record<'reference'|'sample'|'diff',string>, diff_png:string
}

export const width=224, height=144

export function crop([x,y,r,b]:number[]) {
  return {
    left:Math.max(0,Math.min(640-width,Math.floor((x+r-width)/2))),
    top:Math.max(0,Math.min(640-height,Math.floor((y+b-height)/2)))
  }
}

// This exhibit tells the story of one aligned pair. Reject unexpected results.
export function checkComparison(data:Comparison) {
  if (data.source_type!=='synthetic' || data.generator!=='pcb-pair-2' || data.seed!==2401 ||
      data.engine_version!=='absdiff-1.0' || data.config.threshold!==35 || data.config.kernel!==3 ||
      data.config.min_area!==12 || data.verdict!=='NG' || data.reason!==null ||
      !Array.isArray(data.defects) || data.defects.length!==2 ||
      !data.defects.every(d=>validDefect(d,640,640))) throw Error()
  const [first,second]=data.defects
  if (first.direction!=='darker' || second.direction!=='brighter' || first.bbox[3]>=second.bbox[1]) throw Error()
}

export async function loadComparison(signal:AbortSignal) {
  const response=await fetch('/api/v1/gallery/difference',{signal})
  if (!response.ok) throw Error()
  const data:Comparison=await response.json()
  checkComparison(data)
  const pair=await example(signal)
  const diff=new Blob([Uint8Array.from(atob(data.diff_png),c=>c.charCodeAt(0))],{type:'image/png'})
  const images:ImageBitmap[]=[]
  function close() { images.forEach(image=>image.close()) }
  try {
    for (const [key,blob] of [['reference',pair.reference],['sample',pair.sample],['diff',diff]] as const) {
      const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))
      if (Array.from(hash,x=>x.toString(16).padStart(2,'0')).join('')!==data.sha256[key]) throw Error()
      const image=await createImageBitmap(blob)
      images.push(image)
      if (image.width!==640 || image.height!==640 || signal.aborted) throw Error()
    }
    const [reference,sample,difference]=images
    return {data,reference,sample,difference,close}
  } catch (error) {
    close()
    throw error
  }
}
