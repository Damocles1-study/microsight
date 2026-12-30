import { useEffect, useState } from 'react'
import { download, groups, loadImage, loadRun, reasons, shapes, type Experiment, type Group } from '../lib/measurement'
import { HoleCanvas } from './HoleCanvas'
import '../design/measurement.css'

const fmt=(v?:number|null,digits=3)=>v==null?'—':v.toFixed(digits)
const params=new URLSearchParams(location.search)
const requested=params.get('lab')??''
const group:Group=Object.hasOwn(groups,requested)?requested as Group:'clean'
const manual=params.get('threshold') || null
const threshold=manual===null?null:Number(manual)
const frameIndex=group==='noise' && /^[1-4]$/.test(params.get('frame')??'')?Number(params.get('frame')):0

function Distribution({run,selected}:{run:Experiment,selected:number}) {
  const {frames,stats}=run
  const values=frames.flatMap(f=>f.errors).filter(x=>x!==null)
  const limit=Math.max(.5,Math.ceil(Math.max(...values.map(Math.abs))*2)/2)
  return <div className="distribution">
    <h2>等效直径误差 <span>量测 − 真值 · px</span><span>计入 {stats.count} / {stats.total}</span></h2>
    {stats.count ? <>
      <div className="dots" role="img" aria-label="每列一个孔位，每点一次有效量测，纵轴为带符号误差，单位像素">
        <div className="scale"><span>+{limit}</span><span>0</span><span>−{limit}</span></div>
        {run.truth.map((_,i)=><div key={i} className={selected===i?'active':''}>
          {frames.map((f,j)=>{
            const e=f.errors[i]
            return e===null?null:<i key={j} title={'种子 '+f.seed+' · '+fmt(e)+' px'}
              style={{left:50+(j-(frames.length-1)/2)*14+'%',top:50-e/limit*50+'%'}}/>
          })}
          <b>#{i+1}</b>
        </div>)}
      </div>
      <div className="scores">
        <span>MAE <b>{fmt(stats.mae)}</b></span><span>RMSE <b>{fmt(stats.rmse)}</b></span>
        <span>偏差 <b>{fmt(stats.bias)}</b></span>
        {frames.length>1 && <span>孔内合并标准差 <b>{fmt(stats.pooled_sd)}</b></span>}
      </div>
    </>:<small>无可计入的直径误差。异常组没有完整孔径真值，无效孔位也不计入。</small>}
  </div>
}

function Results({run,image}:{run:Experiment,image:ImageBitmap}) {
  const [selected,select]=useState(/^[0-5]$/.test(params.get('hole')??'')?Number(params.get('hole')):0)
  function choose(i:number) {
    if (i<0 || i>=6) return
    const url=new URL(location.href)
    url.searchParams.set('hole',String(i))
    history.replaceState(null,'',url)
    select(i)
  }
  const frame=run.frames[frameIndex]
  const hole=frame.holes[selected]
  const fit=hole.fit
  const truth=run.truth[selected]
  return <>
    <div className="hole-list">
      <h2>孔位 <span>等效直径 / px</span></h2>
      {frame.holes.map((item,i)=><button key={i} aria-pressed={selected===i} onClick={()=>choose(i)}>
        <b>0{i+1}</b>{shapes[run.truth[i].shape]}
        {item.reason?<span className="bad">× 无效</span>:<span>{fmt(item.fit?.diameter,2)}</span>}
      </button>)}
      <small>形状来自合成参数。选中孔位查看轮廓和残差。</small>
    </div>
    <main>
      <HoleCanvas image={image} frame={frame} selected={selected} choose={choose}/>
      <Distribution run={run} selected={selected}/>
    </main>
    <aside>
      <section>
        <h2>分割阈值 <span>{threshold===null?'Otsu':'手动'} · {frame.threshold}</span></h2>
        <form>
          <input type="hidden" name="lab" value={group}/>
          <input type="hidden" name="hole" value={selected}/>
          <input type="hidden" name="frame" value={frameIndex}/>
          <input name="threshold" type="number" min="1" max="254" placeholder="自动" aria-label="手动阈值"
            defaultValue={manual??''}/>
          <button>重算</button><a href={'?lab='+group+'&frame='+frameIndex+'&hole='+selected}>恢复自动</a>
        </form>
        <small>3 × 3 中值滤波 · 灰度 ≤ 阈值为孔内。<br/>输入 1–254，留空使用 Otsu。</small>
      </section>
      <section aria-live="polite">
        <h2>孔位 0{selected+1} · {shapes[truth.shape]}
          <span className={hole.reason?'bad':'good'}>{hole.reason?'× 无效':'有效'}</span>
        </h2>
        {hole.reason && <p>{reasons[hole.reason]}，已排除。{fit && '以下拟合仅供排查。'}</p>}
        <dl>
          <dt>真值 / px</dt><dd>{fmt(truth.diameter)}</dd>
          <dt>等效直径 / px</dt><dd>{fmt(hole.reason?null:fit?.diameter)}</dd>
          <dt>误差 / px</dt><dd>{fmt(frame.errors[selected])}</dd>
          {fit && <>
            <dt>面积 / px²</dt><dd>{fmt(fit.area,1)}</dd>
            <dt>周长 / px</dt><dd>{fmt(fit.perimeter,2)}</dd>
            <dt>圆度</dt><dd>{fmt(fit.circularity)}</dd>
            <dt>质心 / px</dt><dd>{fit.centroid.map(x=>fmt(x,2)).join(', ')}</dd>
            <dt>拟合半径 / px</dt><dd>{fmt(fit.circle[2])}</dd>
            <dt>椭圆轴长 / px</dt><dd>{fit.ellipse.slice(2,4).map(x=>fmt(x,2)).join(' × ')}</dd>
            <dt>圆 RMS / px</dt><dd>{fmt(fit.circle_rms)}</dd>
            <dt>椭圆 RMS / px</dt><dd>{fmt(fit.ellipse_rms)}</dd>
          </>}
        </dl>
        <details><summary>方法与复现</summary>
          <small>等效直径 2√(A/π)，圆度 4πA/P²。沿轮廓像素中心求面积和周长，离散采样会影响两者。RMS 表示径向残差，面积小于 {run.min_area} px² 或椭圆 RMS 超过 {run.max_ellipse_rms} px 则排除。</small>
          <small>噪声组固定几何，重复 5 帧。图中每点代表一孔一次量测，合并标准差只统计同孔重复波动。</small>
          <small>{run.dataset} · {run.engine} · 当前帧 PNG SHA-256</small><code>{frame.sha256}</code>
        </details>
      </section>
      <section><h2>合成实验 · 未标定</h2>
        <small>仅用 px。误差与重复性只适用于本组合成条件，不能推断设备精度。</small>
        <button className="refresh" onClick={()=>download(run)}>导出本组 JSON</button>
      </section>
    </aside>
  </>
}

export function Measurement() {
  const [result,set]=useState<{run:Experiment,image:ImageBitmap}>()
  const [failed,fail]=useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    const timer=setTimeout(()=>controller.abort(),10000)
    let current=true
    let image:ImageBitmap|undefined
    async function load() {
      const run=await loadRun(group,threshold,controller.signal)
      image=await loadImage(group,run.frames[frameIndex],controller.signal)
      if (current) set({run,image})
      else image.close()
    }
    load().catch(()=>{if(current) fail(true)}).finally(()=>clearTimeout(timer))
    return ()=>{current=false; clearTimeout(timer); controller.abort(); image?.close()}
  },[])
  return <div className="lab">
    <nav aria-label="合成样本">
      <h2>几何量测 <span className="tag">合成</span></h2>
      {Object.entries(groups).map(([key,name])=><a key={key} href={'?lab='+key}
        aria-current={key===group?'page':undefined}>{name}</a>)}
      {result && <label>帧种子
        <select value={frameIndex} disabled={result.run.frames.length===1} onChange={e=>{
          const next=new URL(location.href)
          next.searchParams.set('frame',e.target.value)
          location.assign(next)
        }}>{result.run.frames.map((f,j)=><option value={j} key={j}>{f.seed}</option>)}</select>
      </label>}
    </nav>
    {failed?<div role="alert">无法核实量测结果或图像，请检查服务和阈值。
        <button onClick={()=>location.reload()}>重试</button></div>:
      result?<Results {...result}/>:<div role="status">正在量测合成阵列…</div>}
  </div>
}
