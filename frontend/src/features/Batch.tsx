import { useEffect, useState, type ReactNode } from 'react'
import { counts, failure, readBatch, sources, states, verdicts, type Member, type Summary as BatchSummary } from '../lib/batches'
import { reopen, type Result } from '../lib/inspection'
import type { Review } from '../lib/reviews'
import { Summary } from './Inspection'
import { stamp } from './BatchPicker'
import { Reviews } from './Reviews'
import { Viewer } from './Viewer'
import { Icon } from '../components/Icon'

function localDate(iso:string) {
  const d = new Date(iso)
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
}

function Row({item,number,current,open,verified}:{
  item:Member,number:number,current:boolean,open:()=>void,verified:boolean
}) {
  return <button className="batch-row" aria-current={current} onClick={open} title={item.id}>
    <span><b>{String(number).padStart(2,'0')}</b> {item.id.slice(0,8)}</span>
    <b className={verified?item.verdict:''}>{verified?item.verdict:'—'}</b>
    <span>{sources[item.source_type]} · 阈值 {item.threshold}</span>
    <span>{verified?states[item.latest_decision??'unreviewed']:'—'}</span>
    <time>{stamp(item.created_at)}</time>
  </button>
}

export function Batch({id,service,focusButton,online}:{
  id:string,service:ReactNode,focusButton:ReactNode,online:boolean
}) {
  const [batch,setBatch] = useState<BatchSummary>()
  const [error,fail] = useState('')
  const [index,setIndex] = useState(0)
  const [result,setResult] = useState<Result>()
  const [ready,setReady] = useState(false)
  const [verifiedId,verify] = useState('')
  const [uncertain,setUncertain] = useState<string[]>([])
  const [locked,lock] = useState(false)
  const [selected,select] = useState(0)
  const [status,setStatus] = useState('')
  const [source,setSource] = useState('')
  const [date,setDate] = useState('')
  const item = batch?.items[index]
  const visible = (batch?.items??[]).filter(row=>
    (!source || row.source_type===source) && (!date || localDate(row.created_at)===date) &&
    (!status || row.verdict===status || (row.latest_decision??'unreviewed')===status))
  const position = item ? visible.indexOf(item) : -1
  const previous = visible[position-1]
  const next = visible[position+1]

  useEffect(()=>{
    const controller = new AbortController()
    const timer = setTimeout(()=>controller.abort(),15000)
    readBatch(id,controller.signal).then(data=>{
      const param = new URLSearchParams(location.search).get('inspection')
      const target = param===null?0:data.items.findIndex(i=>i.id===param)
      if (target<0) throw Error('该检测不属于此批次，请核对地址')
      setIndex(target)
      setBatch(data)
    }).catch(e=>fail(failure(e))).finally(()=>clearTimeout(timer))
    return ()=>{clearTimeout(timer); controller.abort()}
  },[id])

  useEffect(()=>{
    if (!item || item.error) return
    const controller = new AbortController()
    let disposed=false
    const timer = setTimeout(()=>controller.abort(),10000)
    reopen(item.id,controller.signal).then(r=>{
      if (r.verdict!==item.verdict || r.source_type!==item.source_type || r.config.threshold!==item.threshold)
        throw Error('检测与批次记录不符')
      if (!disposed) setResult(r)
    }).catch(e=>{if (!disposed) fail(failure(e))}).finally(()=>clearTimeout(timer))
    return ()=>{disposed=true;clearTimeout(timer);controller.abort()}
  },[item?.id])

  function sync(records:Review[]|null) {
    if (!item) return
    verify(records?item.id:'')
    setUncertain(ids=>records ? ids.filter(key=>key!==item.id) : [...new Set([...ids,item.id])])
    if (!records) return
    setBatch(data=>{
      if (!data) return
      const items = data.items.map(row=>row.id!==item.id ? row :
        {...row,revision:records.length,latest_decision:records[0]?.decision??null})
      return {...data,items,...counts(items)}
    })
  }

  function leave() {
    return !locked || confirm('复判或下载尚未完成，离开会丢失未保存的内容。确定离开？')
  }
  function go(row?:Member) {
    if (!row || !batch || row===item || !leave()) return
    setResult(undefined)
    select(0)
    setReady(false)
    fail('')
    lock(false)
    verify('')
    setIndex(batch.items.indexOf(row))
    history.replaceState(null,'','?batch='+id+'&inspection='+row.id)
    document.querySelector('aside')?.scrollTo(0,0)
  }
  useEffect(()=>{
    function key(e:KeyboardEvent) {
      if (e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey ||
          (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable]')) return
      if (e.key==='[' || e.key===']') {
        e.preventDefault()
        go(e.key==='['?previous:next)
      }
    }
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  })

  const usable = online && !error && ((ready && verifiedId===item?.id) || !!item?.error)
  return <>
    <div className="setup queue">
      <div className="batch-line">
        <h2><Icon name="layers"/>批次复判</h2>
        <button onClick={()=>{if (leave()) location.assign(location.pathname)}}>返回单对</button>
      </div>
      {batch && item && <>
        <div className="totals">
          <div className="batch-line"><b>整批 · {batch.size} 条</b>
            <button onClick={()=>{if (leave()) location.reload()}}>刷新汇总</button>
          </div>
          {usable && !uncertain.length ? <>
            <div role="status">{batch.complete ? '复判完成' : batch.algorithm.ERROR ?
              '存在归档异常' : '还需复判 '+batch.remaining+' 条'}</div>
            <progress max={batch.size} value={batch.size-batch.remaining} aria-label="已接受或驳回"/>
            <div>算法　NG {batch.algorithm.NG} · OK {batch.algorithm.OK} · REVIEW {batch.algorithm.REVIEW}</div>
            {!!batch.algorithm.ERROR && <div className="bad">归档异常 ERROR {batch.algorithm.ERROR}</div>}
            <div>人工　接受 {batch.human.accept} · 驳回 {batch.human.reject}</div>
            <div>　　　未复判 {batch.human.unreviewed} · 待复判 {batch.human.pending}</div>
          </> : <div role="status">{uncertain.length?'有未确认的复判，请重读或刷新汇总':'等待核实检测和复判状态'}</div>}
        </div>
        <div className="batch-filters">
          <select aria-label="状态筛选" value={status} onChange={e=>setStatus(e.target.value)}>
            <option value="">全部状态</option>
            <optgroup label="人工">{Object.entries(states).map(([v,label])=>
              <option key={v} value={v}>{label}</option>)}</optgroup>
            <optgroup label="算法">{verdicts.map(v=><option key={v}>{v}</option>)}</optgroup>
          </select>
          <select aria-label="来源筛选" value={source} onChange={e=>setSource(e.target.value)}>
            <option value="">全部来源</option>
            {Object.entries(sources).map(([v,label])=><option key={v} value={v}>{label}</option>)}
          </select>
          <label>检测日<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
        </div>
        <div className="batch-line steps">
          <button aria-keyshortcuts="[" disabled={!previous} onClick={()=>go(previous)}>[ 上一条</button>
          <span>{position<0?'–':position+1} / {visible.length}</span>
          <button aria-keyshortcuts="]" disabled={!next} onClick={()=>go(next)}>下一条 ]</button>
        </div>
        {position<0 && <button className="reset" onClick={()=>{setSource('');setStatus('');setDate('')}}>
          {visible.length?'当前项已隐藏':'无匹配检测'} · 清空筛选</button>}
        <div className="batch-list">
          {visible.map(row=>
            <Row key={row.id} item={row} current={item===row} open={()=>go(row)}
              verified={!!usable && !uncertain.includes(row.id)} number={batch.items.indexOf(row)+1}/>)}
        </div>
      </>}
      {(error || item?.error) && <button className="reset" onClick={()=>location.reload()}>重试读取</button>}
    </div>
    <main className="inspection">
      <div className="bar"><b>批次 {item && id.slice(0,8)+' · #'+(index+1)}</b>
        {item && <span className="tag">{sources[item.source_type]}{result?.declared_seed!=null?' · '+result.declared_seed:''}</span>}
        {focusButton}</div>
      {result ? <Viewer key={result.id} result={result} selected={selected} choose={select} onReady={setReady}/> :
        <div className="stage">{error || item?.error ?
          <div className="bad" role="alert">ERROR · {error || item?.error}</div> : '正在读取批次…'}</div>}
      <footer>{item && <>{item.id.slice(0,8)} · 阈值 {item.threshold}</>}<span>未配准</span></footer>
    </main>
    <aside aria-label="信息面板">
      {result && <Reviews key={result.id} id={result.id} active={ready && online} onHistory={sync} onLock={lock}>
        <Summary result={result} selected={selected} choose={select}/>
      </Reviews>}
      {service}
    </aside>
  </>
}
