import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { checkHealth, type Health } from '../lib/health'
import { Icon } from '../components/Icon'
import '../design/studio.css'
import { Measurement } from '../features/Measurement'
import { Gallery } from '../features/Gallery'
import { Batch } from '../features/Batch'
import { Inspection } from '../features/Inspection'

type Sample = { name: string, source: string, seed: number, width: number, height: number,
                mode: string, bytes: number, sha256: string }

function useService() {
  const [state, set] = useState<{data?: Health, pending?: boolean, time?: Date}>({pending:true})
  const active = useRef<AbortController | null>(null)
  async function check(manual = true) {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    if (manual) set({ pending: true })
    const timeout = window.setTimeout(() => controller.abort(), 4000)
    try {
      const data = await checkHealth(controller.signal)
      if (active.current === controller) set({ data, time: new Date(data.checked_at) })
    } catch {
      if (active.current === controller) set({ time: new Date() })
    } finally {
      clearTimeout(timeout)
    }
  }
  useEffect(() => {
    void check()
    const timer = setInterval(() => void check(false), 15000)
    const onVisible = () => { if (!document.hidden) void check() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      active.current?.abort()
      active.current = null
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return { ...state, check }
}

function Metadata({sample}: {sample: Sample}) {
  const [copy, setCopy] = useState('')
  async function copyHash() {
    try { await navigator.clipboard.writeText(sample.sha256); setCopy('已复制') }
    catch { setCopy('复制失败') }
    setTimeout(() => setCopy(''), 2200)
  }
  return <section>
    <h2><Icon name="layers"/>样本信息</h2>
    <dl>
      <dt>文件名</dt><dd>{sample.name}</dd>
      <dt>图像尺寸</dt><dd>{sample.width} × {sample.height} px</dd>
      <dt>颜色模式</dt><dd>{sample.mode}</dd>
      <dt>文件大小</dt><dd>{(sample.bytes/1048576).toFixed(2)} MiB</dd>
      <dt>生成种子</dt><dd>{sample.seed}</dd>
    </dl>
    <div className="hash"><span>SHA-256</span>
      <button onClick={copyHash} aria-label="复制 SHA-256" title="复制 SHA-256">
        <span role="status">{copy}</span><Icon name={copy==='已复制'?'check':'copy'}/>
      </button>
    </div>
    <code>{sample.sha256}</code>
  </section>
}

function Ruler({vertical, length}: {vertical?: boolean, length: number}) {
  const ticks = Array.from({ length: Math.ceil(length/20) }, (_,i) => i*20)
  return <svg aria-hidden="true" className={vertical?'vertical':'horizontal'}>
    {ticks.map(n => {
      const p = (n/length * 100) + '%'
      if (n % 100) return <line key={n} className="minor" x1={vertical?20:p}
        x2={vertical?24:p} y1={vertical?p:20} y2={vertical?p:24}/>
      return <g key={n}>
        <line x1={vertical?16:p} x2={vertical?24:p} y1={vertical?p:16} y2={vertical?p:24}/>
        <text x={vertical?12:p} y={vertical?p:11} dy={vertical?4:0}
          textAnchor={vertical?'end':'middle'}>{n}</text>
      </g>
    })}
  </svg>
}

const lab=new URLSearchParams(location.search).has('lab')

function App() {
  const [dark, theme] = useState(() => localStorage.theme ? localStorage.theme==='dark' :
    matchMedia('(prefers-color-scheme: dark)').matches)
  const [focus, setFocus] = useState(false)
  const [sample, setSample] = useState<Sample>()
  const [failed, fail] = useState(false)
  const [attempt, retry] = useState(0)
  const { data, pending, time, check } = useService()
  const label = data?'服务在线':pending || !time?'检查中':'服务不可用'
  const toggle = dark?'切换到浅色':'切换到深色'
  const zoom = focus?'退出专注模式':'专注模式'
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key==='Escape') setFocus(false) }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [])
  useEffect(() => {
    if (lab) return
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), 6000)
    async function load() {
      const response = await fetch('/specimen/asset_manifest.json', {signal: abort.signal})
      const info: Sample = await response.json()
      if (!response.ok || info.source !== 'synthetic' || info.name !== 'pcb-01.png'
        || info.width !== 960 || info.height !== 720 || !/^[a-f0-9]{64}$/.test(info.sha256)) throw Error()
      setSample(info)
    }
    load().catch(() => fail(true)).finally(() => clearTimeout(timer))
    return () => { clearTimeout(timer); abort.abort() }
  }, [attempt])
  const focusButton = <button title={zoom+' · Esc 退出'} aria-label={zoom} aria-pressed={focus}
          onClick={()=>setFocus(!focus)}><Icon name={focus?'shrink':'expand'}/></button>
  const service = <section>
          <h2><Icon name="pulse"/>本机服务</h2>
          <dl>
            <dt>服务版本</dt><dd>{data?'v'+data.version:'—'}</dd>
            <dt>最近检查</dt><dd>{time?.toLocaleTimeString('zh-CN',{hour12:false})??'—'}</dd>
          </dl>
          {!data && time && <p role="alert">健康检查失败。请确认本机服务已启动，再试一次。</p>}
          <button className="refresh" onClick={()=>check()} disabled={pending}>
            <Icon name="refresh"/>{pending?'正在检查…':'重新检查服务'}
          </button>
      </section>
  const batch = new URLSearchParams(location.search).get('batch')
  return <div className={'studio'+(focus?' focus':'')} data-theme={dark?'dark':'light'}>
    <header>
      <img width="30" height="30" src="/mark.svg" alt=""/>
      <strong>微鉴</strong><span className="wordmark">MicroSight</span>
      <h1>{lab?<>实验室 <span>Lab</span></>:<>工作台 <span>Studio</span></>}</h1>
      <div role="status" className={'health '+(data?'good':pending?'':'bad')}>
        {data?<i/>:<Icon name={pending?'pulse':'alert'}/>}{label}
      </div>
      <button title={toggle} aria-label={toggle} onClick={()=>{
        localStorage.theme=dark?'light':'dark'; theme(!dark)
      }}><Icon name={dark?'sun':'moon'}/></button>
      {lab?<a href="/">工作台</a>:<a href="?lab=clean" target="_blank" rel="noopener" title="新窗口打开几何量测实验室">量测 Lab ↗</a>}
      {!lab && <a className="gallery-link" href="?gallery" target="_blank" rel="noopener" title="新窗口打开尺度展厅">展厅 ↗</a>}
    </header>
    {lab ? <Measurement/> : batch!==null ? <Batch id={batch} focusButton={focusButton} online={!!data} service={service}/> :
    <Inspection focusButton={focusButton} online={!!data}
      preview={<main>
        <div className="bar">
          <Icon name="image"/><b>PCB 微孔阵列</b><span className="tag">合成样本</span>
          {focusButton}
        </div>
        <div className="stage">
          {failed ? <div role="alert">样本加载失败<button onClick={()=>{
            setSample(undefined); fail(false); retry(attempt+1)
          }}>重新加载</button></div> : sample ?
          <figure>
            <Ruler length={sample.width}/><Ruler vertical length={sample.height}/>
            <img alt="合成 PCB，深绿板面上的铜色微孔和走线" src="/specimen/pcb-01.png"
              onError={()=>fail(true)} onLoad={e=>{
                const img=e.currentTarget
                if(img.naturalWidth!==sample.width || img.naturalHeight!==sample.height) fail(true)
              }}/>
          </figure> : '正在读取样本…'}
        </div>
        <footer><Icon name="eye"/>说明图 · 仅供预览
          {sample && !failed && <span>坐标单位 px</span>}
        </footer>
      </main>}
      metadata={sample && !failed && <Metadata sample={sample}/>}
      service={service}/>}
  </div>
}

createRoot(document.getElementById('root')!).render(new URLSearchParams(location.search).has('gallery') ? <Gallery/> : <App/>)
