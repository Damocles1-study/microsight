import { useEffect, useRef, useState } from 'react'
import { createBatch, failure, library, sources, states, type Library } from '../lib/batches'
import { Icon } from '../components/Icon'
import '../design/batches.css'

export const stamp = (iso:string)=>new Date(iso).toLocaleString('zh-CN',{hour12:false})

export function BatchPicker() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [data,setData] = useState<Library>()
  const [ids,select] = useState<string[]>([])
  const [error,fail] = useState('')
  const [saving,setSaving] = useState(false)
  const key = useRef('')
  const current = useRef<AbortController|null>(null)
  useEffect(()=>()=>current.current?.abort(),[])

  async function load(save:boolean) {
    const controller = new AbortController()
    current.current?.abort()
    current.current=controller
    const timer = setTimeout(()=>controller.abort(),15000)
    fail('')
    setSaving(save)
    try {
      if (save) {
        key.current ||= crypto.randomUUID().replaceAll('-','')
        await createBatch(key.current,ids,controller.signal)
        location.assign('?batch='+key.current)
      } else {
        setData(undefined)
        select([])
        key.current=''
        const records = await library(controller.signal)
        if (current.current===controller) setData(records)
      }
    } catch (e) {
      if (current.current===controller) fail(failure(e))
    } finally {
      clearTimeout(timer)
      if (current.current===controller) setSaving(false)
    }
  }

  return <>
    <button className="batch-open" type="button" onClick={()=>{
      dialog.current?.showModal()
      void load(false)
    }}><Icon name="layers"/>批次复判</button>
    <dialog ref={dialog} className="batch-picker" aria-labelledby="batch-title"
      onCancel={e=>{if(saving) e.preventDefault()}}>
      <div className="batch-line">
        <h2 id="batch-title">批次复判</h2>
        <button type="button" onClick={()=>dialog.current?.close()} disabled={saving}>关闭</button>
      </div>
      {data && <>
        {!!data.batches.length && <label>最近批次
          <select value="" disabled={saving} onChange={e=>location.assign('?batch='+e.target.value)}>
            <option value="" disabled>选择已存批次</option>
            {data.batches.map(b=><option key={b.id} value={b.id}>
              {b.id.slice(0,8)} · {b.size} 条 · {stamp(b.created_at)}
            </option>)}
          </select>
        </label>}
        <small>最近 50 条已登记检测 · 按勾选顺序组批，共享原复判记录</small>
        <div className="batch-options">
          {data.inspections.map(item=>{
            const index = ids.indexOf(item.id)
            return <label key={item.id}>
              <input type="checkbox" aria-label={item.id} checked={index>=0}
                disabled={saving || (index<0 && ids.length>=12)}
                onChange={()=>{
                  key.current=''
                  select(index<0?[...ids,item.id]:ids.filter(id=>id!==item.id))
                }}/>
              <span><b>{item.id.slice(0,8)}</b> · {sources[item.source_type]} · 阈值 {item.threshold}
                <time>{stamp(item.created_at)}</time></span>
              <span>{states[item.latest_decision??'unreviewed']}</span>
              <b>{index<0?'':index+1}</b>
            </label>
          })}
          {!data.inspections.length && <small>暂无检测，请先运行单对检测。</small>}
        </div>
        <div className="batch-line">已选 {ids.length} 条 · 限 2–12 条
          <button type="button" className="refresh" disabled={saving || ids.length<2}
            onClick={()=>void load(true)}>{saving?'正在创建…':'创建批次'}</button>
        </div>
      </>}
      {error ? <p role="alert">{error}</p> : !data && <small>正在读取本机目录…</small>}
      {error && !data && <button type="button" onClick={()=>void load(false)}>重试读取</button>}
    </dialog>
  </>
}
