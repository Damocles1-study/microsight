import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { crop, height, loadComparison, width } from '../lib/difference'
import { directions } from '../lib/inspection'

type Study=Awaited<ReturnType<typeof loadComparison>>
const layers=['待测','差分','检测框']
// Leave the central change visible on the right when the comparison opens.
const start=76

function Compare({study}:{study:Study}) {
  const {data,reference,sample,difference}=study
  const [index,select]=useState(0)
  const [layer,show]=useState(0)
  const [split,move]=useState(start)
  const canvas=useRef<HTMLCanvasElement>(null)
  const item=data.defects[index]
  const {left,top}=crop(item.bbox)
  const percent=Math.round(100*split/width)
  useLayoutEffect(()=>{
    const ctx=canvas.current!.getContext('2d')!
    ctx.drawImage(layer===1?difference:sample,left,top,width,height,0,0,width,height)
    if (layer===2) {
      const [x,y,r,b]=item.bbox
      ctx.strokeStyle='#000'
      ctx.lineWidth=2
      ctx.strokeRect(x-left,y-top,r-x,b-y)
      ctx.strokeStyle='#ffdc00'
      ctx.lineWidth=1
      ctx.strokeRect(x-left+.5,y-top+.5,r-x-1,b-y-1)
    }
    if (split) ctx.drawImage(reference,left,top,split,height,0,0,split,height)
  },[layer,item,split,left,top,reference,sample,difference])

  return <>
    <div className="diff-story">
      <div className="folio">合成 PCB　 /　本机差分</div>
      <h1>差异显影</h1>
      <p>拖动分界线，对照同一段走线。切到差分层，灰度变化越大，像素越亮。</p>
      <div className="regions" role="group" aria-label="选择疑似缺陷">
        {data.defects.map((d,i)=><button key={i} aria-pressed={index===i} onClick={()=>select(i)}>
          <span>0{i+1}</span>{directions[d.direction]}<span>{d.area_px} px²</span>
        </button>)}
      </div>
      <div className="reading" aria-live="polite"><span>框左上角 ({item.bbox[0]}, {item.bbox[1]}) px</span>
        <span>平均绝对灰度差 {item.score.toFixed(2)}</span></div>
    </div>
    <div className="comparator">
      <div className="layer-choices" role="group" aria-label="选择右侧图层">
        <span>{split===0?'右图全幅':split===width?'模板全幅':'左 · 模板'}</span>
        {layers.map((label,i)=><button key={label} aria-pressed={layer===i}
          onClick={()=>{show(i); if (split===width) move(start)}}>{label}</button>)}
      </div>
      <div className="wipe">
        <canvas ref={canvas} width={width} height={height}
          aria-label={'合成板局部 0'+(index+1)+'，模板覆盖 '+percent+'%，其余为'+layers[layer]}/>
        {split>0 && split<width && <div className="seam" aria-hidden="true" style={{left:100*split/width+'%'}}><span>↔</span></div>}
        <input type="range" min="0" max={width} value={split} onChange={e=>move(+e.target.value)}
          aria-label="模板覆盖宽度" aria-valuetext={'模板 '+percent+'%，'+layers[layer]+' '+(100-percent)+'%'}/>
      </div>
      <div className="presets" role="group" aria-label="设置分界线">
        <button onClick={()=>move(width)}>只看模板</button>
        <button onClick={()=>move(start)}>左右对照</button>
        <button onClick={()=>move(0)}>只看{layers[layer]}</button>
      </div>
    </div>
    <div className="imprint">
      <span>合成种子 {data.seed}　/　已对齐　/　局部 {width} × {height} px　/　仅定位</span>
      <span>{data.engine_version} · 阈值 {data.config.threshold} · 核 {data.config.kernel}×{data.config.kernel} · 最小面积 {data.config.min_area} px²</span>
    </div>
  </>
}

export function Difference() {
  const [study,set]=useState<Study>()
  const [failed,fail]=useState(false)
  useEffect(()=>{
    document.title='差异显影 · 微鉴 MicroSight'
    const controller=new AbortController()
    const timer=setTimeout(()=>controller.abort(),10000)
    let current:Study|undefined
    loadComparison(controller.signal).then(result=>{
      current=result
      set(result)
    }).catch(()=>fail(true)).finally(()=>clearTimeout(timer))
    return ()=>{clearTimeout(timer); controller.abort(); current?.close()}
  },[])
  if (failed) return <div role="alert">无法核实合成图对或差分结果。请检查本机服务，稍后重试。
    <button onClick={()=>location.reload()}>重试</button></div>
  return study?<Compare study={study}/>:<div role="status">正在计算并核对合成图对…</div>
}
