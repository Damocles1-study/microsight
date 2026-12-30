import { useEffect, useState } from 'react'
import { loadImage, loadRun } from '../lib/measurement'
import { labLink, scales, specimen, type Specimen } from '../lib/gallery'
import { ScaleView } from './ScaleView'
import '../design/gallery.css'
import { Difference } from './Difference'

type Exhibit={s:Specimen,image:ImageBitmap}

function Scene({s,image}:Exhibit) {
  const [step,select]=useState(1)
  const notes=[
    '六个孔共用一张合成图。第二排中央的铜环标出了我们要观察的圆孔。',
    '设计直径是 '+s.diameter+'\u00a0px，等效直径却只有 '+s.fit.diameter.toFixed(3)+'\u00a0px。放大边缘，看看差在哪儿。',
    '轮廓点落在像素中心。连起来围成的面积偏小，换算出的直径也就偏小。'
  ]
  return <>
    <div className="story">
      <div className="folio">合成量测　 /　孔位 05</div>
      <h1>看见微小，<br/>理解差异。</h1>
      <p aria-live="polite">{notes[step]}</p>
      <div className="stops" role="group" aria-label="观察尺度">
        {scales.map((name,i)=><button key={name} aria-pressed={step===i} onClick={()=>select(i)}>
          <span>0{i+1}</span>{name}</button>)}
      </div>
    </div>
    <div className="instrument">
      <ScaleView s={s} image={image} step={step}/>
      <div className="legend">
        <span>{step===2?'原灰度 · 每格 1 px':'示意着色 · 铜环为刻度'}</span>
        <span>拟合圆</span><span>轮廓点</span>
      </div>
    </div>
    <div className="imprint">
      <span>标准阵列　/　合成种子 {s.seed}　/　未标定</span>
      <span>{step===2?'视野中心 ('+s.tip.join(', ')+')':'圆心 ('+s.x.toFixed(2)+', '+s.y.toFixed(2)+')'} px</span>
    </div>
  </>
}

function ScaleStudy() {
  const [result,set]=useState<Exhibit>()
  const [failed,fail]=useState(false)
  useEffect(()=>{
    document.title='尺度展厅 · 微鉴 MicroSight'
    const controller=new AbortController()
    const timer=setTimeout(()=>controller.abort(),10000)
    let image:ImageBitmap|undefined
    async function load() {
      const run=await loadRun('clean',null,controller.signal)
      const s=specimen(run)
      image=await loadImage('clean',run.frames[0],controller.signal)
      if (controller.signal.aborted) { image.close(); throw Error() }
      set({s,image})
    }
    load().catch(()=>fail(true)).finally(()=>clearTimeout(timer))
    return ()=>{clearTimeout(timer); controller.abort(); image?.close()}
  },[])
  return failed?<div role="alert">无法核实合成阵列或孔位量测。请检查本机服务。
    <button onClick={()=>location.reload()}>重试</button></div>:
    result?<Scene {...result}/>:<div role="status">正在核对合成阵列与量测结果…</div>
}

export function Gallery() {
  const diff=new URLSearchParams(location.search).get('gallery')==='diff'
  return <div className={diff?'gallery difference':'gallery'}><div className="exhibit">
    <nav aria-label="展厅导航">
      <img width="30" height="30" src="/mark.svg" alt=""/>
      <strong>微鉴</strong><span>MicroSight</span>
      {diff?<a href="?gallery">← 尺度展厅</a>:<>
        <a href="?gallery=diff">差异显影 →</a><a href={labLink}>查看实验 ↗</a>
      </>}<a href="/">打开工作台 →</a>
    </nav>
    <main>{diff?<Difference/>:<ScaleStudy/>}</main>
  </div></div>
}
