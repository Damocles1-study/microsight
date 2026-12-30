import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../components/Icon'
import { directions, example, inspect, reopen, reasons, type Pair, type Result } from '../lib/inspection'
import { BatchPicker } from './BatchPicker'
import { Reviews } from './Reviews'
import { Viewer } from './Viewer'
import '../design/inspection.css'

type Slot = 'reference'|'sample'
type Files = Partial<Record<Slot,File>>

function Picker({name, label, file, change}:{
  name:Slot, label:string, file?:File, change:(file:File)=>void
}) {
  const input = useRef<HTMLInputElement>(null)
  return <div className="picker">
    <input hidden ref={input} type="file" name={name} accept="image/png" onChange={e=>{
      const item=e.target.files?.[0]
      if (item) change(item)
      e.target.value=''
    }}/>
    <button type="button" title={file?.name} onClick={()=>input.current?.click()}>
      <Icon name="image"/><span>{label}<small>{file?.name || '选择 PNG'}</small></span>
      {file?'换图':'＋'}
    </button>
  </div>
}

export function Summary({result:r, selected, choose}:{
  result:Result, selected:number, choose:(index:number)=>void
}) {
  const d = r.defects[selected]
  return <section className="summary">
    <h2><Icon name="layers"/>算法原判</h2>
    <div className={'verdict '+r.verdict} role="status">
      <Icon name={r.verdict==='OK'?'check':'alert'}/>{r.verdict}
      <b>{r.reason ? '需人工复判' : d ? r.defects.length+' 处疑似缺陷' : '未检出变化'}</b>
    </div>
    {r.reason && <div className="note">{reasons[r.reason]}</div>}
    {r.verdict==='OK' && <div className="note">仅限当前阈值，弱变化可能漏检。</div>}
    {d && <>
      <div className="candidates" aria-label="疑似缺陷列表">
        {r.defects.map((item,i)=><button key={i} aria-pressed={i===selected} onClick={()=>choose(i)}>
          <b>#{i+1}</b>{directions[item.direction]}<span>{item.area_px} px²</span>
        </button>)}
      </div>
      <h2>疑似缺陷 #{selected+1}</h2>
      <dl>
        <dt>左上角</dt><dd>({d.bbox[0]}, {d.bbox[1]})</dd>
        <dt>右下角（不含）</dt><dd>({d.bbox[2]}, {d.bbox[3]})</dd>
        <dt>连通域面积</dt><dd>{d.area_px} px²</dd>
        <dt>平均灰度绝对差</dt><dd>{d.score} / 255</dd>
      </dl>
    </>}
    <details>
      <summary>运行记录</summary>
      <dl>
        <dt>算法</dt><dd>{r.engine_version}</dd>
        <dt>预处理</dt><dd>{r.preprocess_ms} ms</dd>
        <dt>算法耗时</dt><dd>{r.algorithm_ms} ms</dd>
      </dl>
      <small>检测 ID</small><code>{r.id}</code>
      <small>模板 SHA-256</small><code>{r.sha256.reference}</code>
      <small>待测 SHA-256</small><code>{r.sha256.sample}</code>
    </details>
  </section>
}

export function Inspection({preview, metadata, service, focusButton, online}:{
  preview:ReactNode, metadata:ReactNode, service:ReactNode, focusButton:ReactNode, online:boolean
}) {
  const [savedId,setSavedId] = useState(()=>new URLSearchParams(location.search).get('inspection'))
  const [files,setFiles] = useState<Files>({})
  const [builtIn,setBuiltIn] = useState(false)
  const [seed,setSeed] = useState('')
  const [threshold,setThreshold] = useState('35')
  const [result,setResult] = useState<Result>()
  const [error,setError] = useState('')
  const [busy,setBusy] = useState('')
  const [selected,select] = useState(0)
  const [ready,setReady] = useState(false)
  const active = useRef<AbortController|null>(null)
  const empty = !files.reference && !files.sample
  const source = savedId!==null && !result ? '本机记录' : seed ? '合成 · 种子 '+seed : '本机导入 · 来源未指定'

  useEffect(()=>()=>active.current?.abort(),[])
  useEffect(()=>{
    if (savedId===null) return
    const controller = new AbortController()
    const timer = setTimeout(()=>controller.abort(),10000)
    reopen(savedId,controller.signal).then(r=>{
      if (!controller.signal.aborted) {
        setSeed(String(r.declared_seed??''))
        setResult(r)
      }
    }).catch(e=>setError(e instanceof TypeError || controller.signal.aborted
      ? '无法恢复检测，请检查本机服务后刷新。' : e.message)).finally(()=>clearTimeout(timer))
    return ()=>{clearTimeout(timer);controller.abort()}
  },[savedId])

  function clear() {
    if (location.search) history.replaceState(null,'',location.pathname)
    setSavedId(null)
    setResult(undefined)
    setReady(false)
    setError('')
    select(0)
  }
  function change(name:Slot,file:File) {
    clear()
    setBuiltIn(false)
    setFiles({...files,[name]:file})
    setSeed('')
  }
  async function run(demo:boolean) {
    if (active.current) return
    clear()
    const controller = new AbortController()
    active.current=controller
    const timeout = setTimeout(()=>controller.abort(),30000)
    try {
      let pair:Pair
      if (demo) {
        setBusy('正在读取合成样本…')
        pair = await example(controller.signal)
        setBuiltIn(true)
        setFiles({reference:pair.reference,sample:pair.sample})
        setSeed(String(pair.seed))
      } else {
        if (!files.reference || !files.sample) throw Error('请先选择模板和待测图')
        pair = {reference:files.reference,sample:files.sample,seed:seed ? Number(seed) : null}
      }
      setBusy('正在提交并检测…')
      const response = await inspect(pair,{threshold:Number(threshold),kernel:3,min_area:12},controller.signal)
      if (!controller.signal.aborted) {
        history.replaceState(null,'','?inspection='+response.id)
        try { localStorage.lastInspection=response.id } catch { /* URL remains usable. */ }
        setResult(response)
      }
    } catch (e) {
      if (controller.signal.aborted) setError('等待已中止或超时，本机可能仍在处理。')
      else if (e instanceof TypeError) setError('无法连接本机服务，请检查后重试。')
      else setError(e instanceof SyntaxError || !(e instanceof Error) ? '响应格式异常' : e.message)
    } finally {
      clearTimeout(timeout)
      active.current=null
      setBusy('')
    }
  }
  const showPreview = savedId===null && empty && !busy && !error
  const pending = savedId!==null ? '正在恢复检测…' : !files.reference ? '请选择模板图' : !files.sample ? '请选择待测图' : '已就绪，请开始检测'
  return <>
    {savedId!==null ? <div className="setup">
      <section>
        <h2><Icon name="layers"/>本机检测记录</h2>
        {result && <>
          <small>检测 ID</small><code>{result.id}</code>
          <dl>
            <dt>阈值</dt><dd>{result.config.threshold}</dd>
            <dt>开闭运算核</dt><dd>{result.config.kernel} × {result.config.kernel}</dd>
            <dt>最小面积</dt><dd>{result.config.min_area} px²</dd>
          </dl>
          <div className="note">已读取原始检测。复判只追加意见，不改变算法原判。</div>
        </>}
        {error && <button className="refresh" onClick={()=>location.reload()}>重试读取</button>}
        <button className="refresh" onClick={()=>location.assign(location.pathname)}>新建检测</button>
        <BatchPicker/>
      </section>
    </div> : <form className="setup" onSubmit={e=>{e.preventDefault(); void run(empty)}}>
      <fieldset disabled={!!busy}>
        <section>
          <h2><Icon name="layers"/>单对检测</h2>
          <div className="note">仅限已对齐、同尺寸的 PNG。<br/>单图 ≤ 20 MB，≤ 24 MP。</div>
          <Picker label="模板图" name="reference" file={files.reference} change={file=>change('reference',file)}/>
          <Picker label="待测图" name="sample" file={files.sample} change={file=>change('sample',file)}/>
          {!empty && <label>合成种子<input type="text" inputMode="numeric" pattern="[0-9]{1,10}" maxLength={10}
            readOnly={builtIn} placeholder="可选" value={seed} title="仅合成样本填写，最多 10 位数字"
            onChange={e=>{clear(); setSeed(e.target.value)}}/></label>}
        </section>
        <section>
          <h2>灰度差分</h2>
          <label>阈值<input type="number" required min="1" max="254" value={threshold}
            onChange={e=>{clear();setThreshold(e.target.value)}}/></label>
          <dl><dt>开闭运算核</dt><dd>3 × 3</dd><dt>最小面积</dt><dd>12 px²</dd></dl>
          <button className="refresh" disabled={!empty && (!files.reference || !files.sample)}>
            {empty?'运行合成示例':error?'重试检测':result?'重新检测':'开始检测'}
          </button>
          {empty && /^[a-f0-9]{32}$/.test(localStorage.lastInspection) &&
            <button type="button" className="reset" onClick={()=>location.assign('?inspection='+localStorage.lastInspection)}>
              打开上次检测
            </button>}
          {!empty && <button className="reset" type="button" onClick={()=>{
            clear();setBuiltIn(false);setFiles({});setSeed('');setThreshold('35')
          }}>重置输入</button>}
          <div className="note">原图与结果保存在本机。算法不做配准或缺陷分类。</div>
          <BatchPicker/>
        </section>
      </fieldset>
      {busy && <button className="cancel" type="button" onClick={()=>active.current?.abort()}>停止等待</button>}
    </form>}
    {showPreview ? preview : <main className="inspection">
      <div className="bar">
        <b>PCB 对照</b><span className="tag">{empty && savedId===null?'合成示例':source}</span>
        {focusButton}
      </div>
      {result ? <Viewer key={result.id} result={result} selected={selected} choose={select} onReady={setReady}/>
        : <div className="stage">
          {error ? <div role="alert" className="bad"><Icon name="alert"/> ERROR · {error}</div>
            : <div role="status">{busy || pending}</div>}
        </div>}
      <footer><Icon name="eye"/>{result ?
        ready ? (savedId?'已恢复':'检测完成')+' · 算法 '+result.algorithm_ms.toFixed(2)+' ms' : '图层未就绪'
        : error ? '检测未完成' : busy || '等待检测'}
        <span>未配准</span>
      </footer>
    </main>}
    <aside aria-label="信息面板">
      {result && <Reviews key={result.id} id={result.id} active={ready && online}>
        <Summary result={result} selected={selected} choose={select}/>
      </Reviews>}
      {showPreview ? metadata : (!result || !ready || !online) &&
        <section><h2><Icon name="layers"/>检测结果</h2>
          <div className="note">{!online?'等待服务检查通过后显示判定':busy || '暂无可显示的结果'}</div></section>}
      {service}
    </aside>
  </>
}
