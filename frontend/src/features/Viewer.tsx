import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { layers, type Layer, type Result } from '../lib/inspection'

const modes = {detect:'检测', compare:'对照', sample:'待测', reference:'模板', diff:'差分', heatmap:'热图', mask:'掩膜', overlay:'叠加'}
type Mode = keyof typeof modes
const pct = (n:number,total:number)=>100*n/total+'%'

export function Viewer({result:r, selected, choose, onReady}:{
  result:Result, selected:number, choose:(index:number)=>void, onReady:(ready:boolean)=>void
}) {
  const [mode,setMode] = useState<Mode>('detect')
  const [split,setSplit] = useState(50)
  const [zoom,setZoom] = useState(0)
  const [attempt,retry] = useState(0)
  const [failed,fail] = useState(false)
  const [loaded,setLoaded] = useState<Layer[]>([])
  const [fit,setFit] = useState(1)
  const [cursor,setCursor] = useState('')
  const view = useRef<HTMLDivElement>(null)
  const visible:Layer[] = mode==='compare' ? ['sample','reference'] : [mode==='detect'?'sample':mode]
  const ready = !failed && visible.every(k=>loaded.includes(k))
  const scale = zoom || fit
  const d = r.defects[selected]
  useEffect(()=>{
    const elem = view.current!
    const observer = new ResizeObserver(([{contentRect:box}])=>{
      setFit(Math.min((box.width-24)/r.width,(box.height-24)/r.height))
    })
    observer.observe(elem)
    return ()=>observer.disconnect()
  },[r])
  useEffect(()=>{
    onReady(ready)
    if (!ready && !failed) {
      const timer = setTimeout(()=>fail(true),12000)
      return ()=>clearTimeout(timer)
    }
  },[ready,failed,mode,onReady])
  useLayoutEffect(()=>{
    const elem=view.current!
    const [x,y,right,bottom] = d?.bbox ?? [0,0,r.width,r.height]
    elem.scrollLeft=(x+right)*scale/2-elem.clientWidth/2
    elem.scrollTop=(y+bottom)*scale/2-elem.clientHeight/2
    setCursor('')
  },[d,scale,r,failed])

  function switchMode(next:Mode) {
    onReady(false)
    setCursor('')
    setMode(next)
    setLoaded([])
    fail(false)
    retry(attempt+1)
  }
  return <div className="viewer">
    <div className="controls">
      <label>图层<select aria-label="图层" value={mode} onChange={e=>switchMode(e.target.value as Mode)}>
        {Object.entries(modes).map(([k,label])=><option key={k} value={k}>{label}</option>)}
      </select></label>
      <span>{r.width} × {r.height} px</span>
      <label>缩放<select value={zoom} onChange={e=>setZoom(Number(e.target.value))}>
        <option value="0">适应</option><option value="1">1:1</option>
        <option value="2">2×</option><option value="4">4×</option>
      </select></label>
    </div>
    <div className="viewport" ref={view} tabIndex={0} aria-label="图像视区" onScroll={()=>setCursor('')}>
      {failed ? <div role="alert" className="bad">图层读取失败
        <button onClick={()=>switchMode(mode)}>重新加载图层</button></div> :
        <div className="plane" key={attempt} style={{width:r.width*scale,height:r.height*scale,
          visibility:ready?'visible':'hidden', imageRendering:scale>1?'pixelated':'auto'}}
          onPointerLeave={()=>setCursor('')} onPointerMove={e=>{
            const box=e.currentTarget.getBoundingClientRect()
            const x=Math.floor((e.clientX-box.left)*r.width/box.width)
            const y=Math.floor((e.clientY-box.top)*r.height/box.height)
            setCursor(x>=0 && y>=0 && x<r.width && y<r.height ? x+', '+y : '')
          }}>
          {visible.map(k=><img key={k} alt={layers[k]} draggable={false}
            src={'/api/v1/inspections/'+r.id+'/'+r.artifacts[k]}
            style={mode==='compare' && k==='reference'?{clipPath:'inset(0 '+(100-split)+'% 0 0)'}:undefined}
            onError={()=>fail(true)} onLoad={e=>{
              const img=e.currentTarget
              if (img.naturalWidth!==r.width || img.naturalHeight!==r.height) fail(true)
              else setLoaded(prev=>[...prev,k])
            }}/>)}
          {mode==='compare' && <div className="divider" style={{left:split+'%'}}/>}
          {mode==='detect' && r.defects.map(({bbox:[x,y,right,bottom]},i)=>
            <button type="button" className="box" key={i} aria-label={'选择疑似缺陷 '+(i+1)}
              aria-pressed={selected===i} onClick={()=>choose(i)} style={{
                left:pct(x,r.width),top:pct(y,r.height),width:pct(right-x,r.width),height:pct(bottom-y,r.height)
              }}><span style={y*scale<26?{top:'100%'}:{bottom:'100%'}}>{i+1}</span></button>)}
        </div>}
    </div>
    {mode==='compare' ? <label className="split">模板
      <input aria-label="模板占比" type="range" value={split} onChange={e=>setSplit(+e.target.value)}/>待测
    </label> : <div className="readout">
      {mode==='detect'?'待测原图 · 可选框':mode==='overlay'?'算法叠加图':layers[mode]}
      <span>XY　{cursor || '—'} px</span>
    </div>}
  </div>
}
