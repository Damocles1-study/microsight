import { useLayoutEffect, useRef, useState } from 'react'
import type { Frame, Hole } from '../lib/measurement'

function rays(hole:Hole) {
  const circle=hole.fit?.circle
  if (!circle) return []
  const [cx,cy,r]=circle
  return hole.contour.map(([x,y])=>{
    const length=Math.hypot(x-cx,y-cy)
    const factor=length ? r/length : 0
    return {x,y,u:cx+(x-cx)*factor,v:cy+(y-cy)*factor,delta:Math.abs(length-r)}
  })
}

function draw(canvas:HTMLCanvasElement, source:ImageBitmap, frame:Frame, selected:number, detail:boolean, overlay:boolean) {
  const ctx=canvas.getContext('2d')!
  const width=canvas.clientWidth
  if (!width) return
  const dpr=window.devicePixelRatio
  canvas.width=Math.round(width*dpr)
  canvas.height=Math.round(width*dpr*2/3)
  const span=detail?48:480
  const scale=width/span
  const hole=frame.holes[selected]
  const tip=rays(hole).sort((a,b)=>b.delta-a.delta)[0]
  const [cx,cy]=tip?[tip.x,tip.y]:hole.contour[0]??[selected%3*160+80,Math.floor(selected/3)*160+80]
  const x0=detail?Math.max(0,Math.min(432,cx-24)):0
  const y0=detail?Math.max(0,Math.min(288,cy-16)):0
  ctx.setTransform(canvas.width/span,0,0,canvas.height/(span*2/3),0,0)
  ctx.imageSmoothingEnabled=false
  ctx.drawImage(source,-x0,-y0)
  if (detail) {
    ctx.fillStyle='rgba(95,140,120,.55)'
    for(let x=0;x<48;x++) ctx.fillRect(x,0,.7/scale,32)
    for(let y=0;y<32;y++) ctx.fillRect(0,y,48,.7/scale)
  }
  if (!overlay) return
  // OpenCV integer coordinates denote pixel centres.
  ctx.translate(.5-x0,.5-y0)
  frame.holes.forEach((item,i)=>{
    if (detail && i!==selected) return
    const chosen=selected===i
    function stroke(color:string, thickness:number) {
      ctx.lineWidth=(thickness+1.8)/scale
      ctx.strokeStyle='#10251e'
      ctx.stroke()
      ctx.lineWidth=thickness/scale
      ctx.strokeStyle=color
      ctx.stroke()
    }
    if (item.fit) {
      const [x,y,r]=item.fit.circle
      ctx.beginPath()
      ctx.arc(x,y,r,0,Math.PI*2)
      stroke('#75ffce',chosen?2:1.25)
      if (chosen) {
        ctx.beginPath()
        rays(item).forEach(({x,y,u,v},j)=>{
          if (detail || j%6===0) { ctx.moveTo(u,v);ctx.lineTo(x,y) }
        })
        stroke('#ffac69',1.5)
      }
    }
    if (chosen || item.reason) {
      const size=(detail?4:2.2)/scale
      item.contour.forEach(([x,y],j)=>{
        if (!detail && j%4) return
        ctx.fillStyle='#261f15'
        ctx.fillRect(x-size*.8,y-size*.8,size*1.6,size*1.6)
        ctx.fillStyle='#ffed92'
        ctx.fillRect(x-size/2,y-size/2,size,size)
      })
    }
    if (!detail) {
      const x=i%3*160, y=Math.floor(i/3)*160
      const font=Math.min(18,Math.max(12,scale*9))/scale
      const label=(item.reason?'× ':'')+'0'+(i+1)
      ctx.font='bold '+font+'px monospace'
      ctx.fillStyle=item.reason?'#852e23':'#18382f'
      ctx.fillRect(x+5,y+5,ctx.measureText(label).width+font*.85,font*1.55)
      ctx.fillStyle='white'
      ctx.fillText(label,x+5+.4*font,y+5+1.11*font)
      if (chosen) {
        ctx.strokeStyle='#175742'
        ctx.lineWidth=3/scale
        ctx.strokeRect(x+1.5,y+1.5,156,156)
      }
    }
  })
}

export function HoleCanvas({image,frame,selected,choose}:{
  image:ImageBitmap,frame:Frame,selected:number,choose:(i:number)=>void
}) {
  const ref=useRef<HTMLCanvasElement>(null)
  const [detail,zoom]=useState(false)
  const [overlay,show]=useState(true)
  useLayoutEffect(()=>{
    const canvas=ref.current!
    const paint=()=>draw(canvas,image,frame,selected,detail,overlay)
    const observer=new ResizeObserver(paint)
    observer.observe(canvas)
    paint()
    return ()=>observer.disconnect()
  },[image,frame,selected,detail,overlay])
  return <div className="hole-view">
    <div className="lab-tools">
      <span>{detail?'48 × 32 px · 像素网格':'480 × 320 px'}</span>
      <button aria-pressed={overlay} onClick={()=>show(!overlay)}>叠加层</button>
      <button aria-pressed={detail} onClick={()=>zoom(!detail)}>{detail?'返回阵列':'边缘放大'}</button>
    </div>
    <div className="hole-stage">
      <canvas ref={ref} aria-label={'合成阵列，选中孔位 '+(selected+1)} onClick={e=>{
        if (detail) return
        const rect=e.currentTarget.getBoundingClientRect()
        choose(Math.floor((e.clientX-rect.left)*3/rect.width)+3*Math.floor((e.clientY-rect.top)*2/rect.height))
      }}/>
    </div>
    <div className="lab-key">{overlay?'绿线 拟合圆　黄点 轮廓　橙线 径向残差　× 无效':'合成原图 · 已隐藏量测叠加'}</div>
  </div>
}
