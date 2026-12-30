import { useEffect, useRef, useState, type ReactNode } from 'react'
import { choices, readReviews, submitReview, type Decision, type Review } from '../lib/reviews'
import { downloadReport, type Format } from '../lib/report'
import { Icon } from '../components/Icon'
import '../design/reviews.css'

function date(value:string) {
  return new Date(value).toLocaleString('zh-CN',{hour12:false})
}

export function Reviews({id, active, children, onHistory, onLock}:{
  id:string, active:boolean, children:ReactNode,
  onHistory?:(items:Review[]|null)=>void, onLock?:(locked:boolean)=>void
}) {
  const [items,setItems] = useState<Review[]>([])
  const [decision,select] = useState<Decision>()
  const [note,edit] = useState('')
  const [state,setState] = useState<'loading'|'ready'|'saving'|'failed'|'exportFailed'>('loading')
  const [error,setError] = useState('')
  const request = useRef<AbortController|null>(null)
  const pendingKey = useRef('')
  const [exporting,setExporting] = useState<Format>()
  const [notice,setNotice] = useState('')
  const latest = items[0]
  const busy = !!exporting || state==='loading' || state==='saving'

  async function sync({choice,format}:{choice?:Decision,format?:Format}={}) {
    if (request.current) return
    const controller = new AbortController()
    request.current=controller
    setNotice('')
    if (format) setExporting(format)
    else setState(choice?'saving':'loading')
    const timer = setTimeout(()=>controller.abort(),10000)
    try {
      if (format) {
        await downloadReport(id,items.length,format,controller.signal)
        setNotice(format.toUpperCase()+' 已交给浏览器下载')
        return
      }
      if (choice) pendingKey.current=crypto.randomUUID().replaceAll('-','')
      const records = choice
        ? await submitReview(id,pendingKey.current,items.length,choice,note,controller.signal)
        : await readReviews(id,controller.signal)
      if (request.current!==controller) return
      setItems(records)
      onHistory?.(records)
      // A POST can commit even if its confirmation never reaches the browser.
      if (records.some(r=>r.request_id===pendingKey.current)) {
        edit('')
        select(undefined)
      } else if (records.length!==items.length) {
        select(undefined)
      }
      pendingKey.current=''
      setState('ready')
    } catch (e) {
      if (request.current!==controller) return
      onHistory?.(null)
      setError(e instanceof TypeError || e instanceof SyntaxError || controller.signal.aborted
        ? (format?'报告下载中断，请检查连接后重试。':'无法确认复判记录，请检查连接并重新读取。')
        : (e as Error).message)
      setState(format?'exportFailed':'failed')
    } finally {
      clearTimeout(timer)
      if (request.current===controller) {
        setExporting(undefined)
        request.current=null
      }
    }
  }
  useEffect(()=>{
    void sync()
    return ()=>{
      // Switching members cancels this read without invalidating the next member.
      const previous=request.current
      request.current=null
      previous?.abort()
    }
  },[id])

  useEffect(()=>{
    onLock?.(!!decision || !!note || state==='saving' || !!exporting)
  },[decision,note,state,exporting,onLock])

  if (!active) return null
  if (state==='loading') return <section role="status">正在读取复判记录…</section>
  if (state==='failed' || state==='exportFailed') return <section className="reviews">
    <h2><Icon name="alert"/>{state==='exportFailed'?'报告未导出':'复判状态未确认'}</h2>
    <p role="alert">{error}</p>
    <button className="refresh" onClick={()=>void sync()}>重新读取复判</button>
  </section>
  return <>
    {children}
    <section className="reviews">
      <h2><Icon name="eye"/>人工复判<span>整对图像</span></h2>
      <div className={'latest '+(latest?.decision??'')} role="status">
        {latest ? <>
          <b>第 {latest.revision} 次 · {choices[latest.decision]}</b>
          <time dateTime={latest.created_at}>{date(latest.created_at)}</time>
          {latest.note && <div>{latest.note}</div>}
        </> : '尚未复判'}
      </div>
      {items.length>1 && <details>
        <summary>查看此前 {items.length-1} 条记录</summary>
        {items.slice(1).map(item=><div className="prior" key={item.request_id}>
          <b>第 {item.revision} 次 · {choices[item.decision]}</b>
          <time dateTime={item.created_at}>{date(item.created_at)}</time>
          <div>{item.note}</div>
        </div>)}
      </details>}
      <form onSubmit={e=>{e.preventDefault(); if (decision && !busy) void sync({choice:decision})}}>
        <fieldset disabled={busy}>
          <legend>{latest?'追加更正，保留历史':'对算法原判的意见'}</legend>
          <div className="choices">
            {(Object.keys(choices) as Decision[]).map(k=>
              <button type="button" key={k} aria-pressed={decision===k} onClick={()=>select(k)}>
                {decision===k && <Icon name="check"/>}{choices[k]}
              </button>)}
          </div>
          <textarea value={note} onChange={e=>edit(e.target.value)} rows={2} maxLength={300}
            aria-label="复判备注" placeholder="备注（可选，限 300 字）"/>
          <button className="refresh" disabled={!decision || busy} title={decision?'':'请先选择复判意见'}>
            {state==='saving'?'正在保存…':latest?'追加复判':'保存复判'}
          </button>
        </fieldset>
      </form>
    </section>
    <section className="reports" aria-label="导出报告">
      <h2><Icon name="download"/>导出报告</h2>
      {(decision || note) && <div className="draft">未保存的复判不会导出</div>}
      <div className="choices">
        {(['json','csv'] as const).map(format=>
          <button key={format} disabled={busy} onClick={()=>void sync({format})}>
            下载 {format.toUpperCase()}
          </button>)}
      </div>
      <small>算法原判 · {items.length ? items.length+' 条已存复判（含备注）':'暂无复判记录'}</small>
      <div role="status">{exporting?'正在生成报告…':notice}</div>
    </section>
  </>
}
