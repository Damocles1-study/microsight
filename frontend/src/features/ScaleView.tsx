import { useLayoutEffect, useRef } from 'react'
import { camera, scales, type Specimen } from '../lib/gallery'

// False colour is confined to this exhibit. The close-up uses the verified grayscale bitmap.
function tint(image:ImageBitmap) {
  const plate=document.createElement('canvas')
  plate.width=image.width
  plate.height=image.height
  const ctx=plate.getContext('2d')!
  ctx.drawImage(image,0,0)
  const pixels=ctx.getImageData(0,0,plate.width,plate.height)
  const data=pixels.data
  for (let i=0;i<data.length;i+=4) {
    const t=(data[i]-38)/180
    data[i]=5+66*t
    data[i+1]=13+106*t
    data[i+2]=12+94*t
  }
  ctx.putImageData(pixels,0,0)
  return plate
}

// An engraved scale drawn outside the measured circle, in source coordinates.
function dial(ctx:CanvasRenderingContext2D,r:number) {
  const opacity=ctx.globalAlpha
  const metal=ctx.createConicGradient(0,0,0)
  const colors=['#7e462a','#ffce91','#a85d36','#502d20','#b87043','#ffe3ac','#cf8756','#69351f','#7e462a']
  colors.forEach((color,i)=>metal.addColorStop(i/8,color))
  function ring(radius:number,width:number) {
    ctx.beginPath()
    ctx.arc(0,0,radius,0,2*Math.PI)
    ctx.lineWidth=width
    ctx.stroke()
  }
  ctx.strokeStyle=metal
  ring(r+5,8)
  ring(r+10,.4)
  ctx.strokeStyle='#26150e'
  for (let j=0;j<24;j++) {
    ctx.globalAlpha=opacity*(.12+.1*Math.cos(j*4))
    ring(r+1+j/3,.16)
  }
  ctx.globalAlpha=opacity
  for (let j=0;j<180;j++) {
    ctx.fillStyle=j%5?'#86a397':'#efd6ad'
    ctx.fillRect(-.1,r+12,.2,j%5?1.2:j%15?2.6:5)
    ctx.rotate(Math.PI/90)
  }
}

function draw(canvas:HTMLCanvasElement, image:ImageBitmap, plate:HTMLCanvasElement, s:Specimen, step:number) {
  const ctx=canvas.getContext('2d')!
  const {span,cx,cy}=camera(s,step)
  const w=canvas.width,h=canvas.height,k=w/span,px=canvas.clientWidth/span
  if (!px) return
  const detail=Math.max(0,(step-1.5)*2)
  ctx.resetTransform()
  ctx.clearRect(0,0,w,h)
  ctx.save()
  if (step>1) {
    ctx.beginPath()
    ctx.arc(w/2,h/2,h*(.8-.3*(step-1)),0,2*Math.PI)
    ctx.clip()
  }
  ctx.translate(w/2,h/2)
  ctx.scale(k,k)
  ctx.translate(-cx,-cy)
  ctx.imageSmoothingEnabled=false
  ctx.drawImage(plate,-.5,-.5)
  if (detail) {
    ctx.globalAlpha=detail
    ctx.drawImage(image,-.5,-.5)
    ctx.fillStyle='#50877566'
    for (let x=Math.floor(cx-span/2);x<=cx+span/2;x++) ctx.fillRect(x+.5,cy-span/2,.8/px,span)
    for (let y=Math.floor(cy-span/2);y<=cy+span/2;y++) ctx.fillRect(cx-span/2,y+.5,span,.8/px)
    ctx.globalAlpha=1
  }
  // Feather the tinted plate; the final circular aperture keeps the original greys.
  ctx.save()
  ctx.resetTransform()
  const zoom=Math.min(step,1)
  ctx.globalCompositeOperation='destination-in'
  const radius=h*(.8-.3*zoom)
  const fade=ctx.createRadialGradient(w/2,h/2,0,w/2,h/2,radius)
  fade.addColorStop(.7+.298*detail,'black')
  fade.addColorStop(1,'transparent')
  ctx.fillStyle=fade
  ctx.fillRect(0,0,w,h)
  ctx.restore()
  ctx.save()
  ctx.translate(s.x,s.y)
  ctx.globalAlpha=1-detail
  if (step<2) dial(ctx,s.r)
  ctx.restore()
  if (step<2) {
    ctx.save()
    ctx.globalAlpha=1-detail
    ctx.strokeStyle='#edd7bf'
    ctx.lineWidth=1/px
    ctx.beginPath()
    ctx.moveTo(s.x,s.y)
    ctx.lineTo(...s.tip)
    ctx.stroke()
    ctx.fillStyle='#f8dfc3'
    ctx.beginPath()
    ctx.arc(s.x,s.y,3/px,0,2*Math.PI)
    ctx.fill()
    if (step===1) {
      ctx.font='12px monospace'
      ctx.textAlign='center'
      ctx.scale(1/px,1/px)
      ctx.fillText('R '+s.r.toFixed(2)+' px',s.x*px,s.y*px+24)
    }
    ctx.restore()
  }
  ctx.beginPath()
  ctx.arc(s.x,s.y,s.r,0,Math.PI*2)
  ctx.lineWidth=3.5/px
  ctx.strokeStyle='#071b13'
  ctx.stroke()
  ctx.lineWidth=1.6/px
  ctx.strokeStyle='#82f7c8'
  ctx.stroke()
  const dots=detail?s.contour:[s.tip]
  for (const [x,y] of dots) {
    if (Math.abs(x-cx)>span/2 || Math.abs(y-cy)>span/2) continue
    ctx.beginPath()
    ctx.arc(x,y,(detail?Math.min(5,px*.24):4)/px,0,2*Math.PI)
    ctx.fillStyle='#ffbd75'
    ctx.fill()
    ctx.lineWidth=1.7/px
    ctx.strokeStyle='#221707'
    ctx.stroke()
  }
  ctx.restore()
}

export function ScaleView({s,image,step}:{s:Specimen,image:ImageBitmap,step:number}) {
  const ref=useRef<HTMLCanvasElement>(null)
  const position=useRef(step)
  const plate=useRef<HTMLCanvasElement|null>(null)
  useLayoutEffect(()=>{
    const canvas=ref.current!
    const source=plate.current??=tint(image)
    const paint=()=>draw(canvas,image,source,s,position.current)
    const resize=()=>{
      if (canvas.width===Math.round(canvas.clientWidth*devicePixelRatio) && canvas.height===Math.round(canvas.width*5/6)) return
      canvas.width=Math.round(canvas.clientWidth*devicePixelRatio)
      canvas.height=Math.round(canvas.width*5/6)
      paint()
    }
    const observer=new ResizeObserver(resize)
    observer.observe(canvas)
    const start=position.current
    const motion=matchMedia('(prefers-reduced-motion: reduce)')
    const began=performance.now()
    let id=0
    function frame(time:number) {
      const t=motion.matches || start===step?1:Math.min(1,Math.max(0,(time-began)/650))
      position.current=t===1?step:start+(step-start)*t*t*(3-2*t)
      paint()
      canvas.setAttribute('aria-busy',String(t<1))
      if (t<1) id=requestAnimationFrame(frame)
    }
    resize()
    frame(began)
    return ()=>{observer.disconnect();cancelAnimationFrame(id)}
  },[s,image,step])
  return <canvas ref={ref} aria-label={'合成孔位 05 · '+scales[step]+'，绿线为拟合圆，铜点为轮廓采样'}/>
}
