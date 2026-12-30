import type {Experiment} from './measurement'

export const scales=['阵列','圆孔','边缘']
export const labLink='?lab=clean&hole=4'

export function specimen(run:Experiment) {
  const frame=run.frames[0]
  const {fit,reason,contour}=frame.holes[4]
  const truth=run.truth[4]
  if (!fit || reason || truth.shape!=='circle' || !truth.diameter || frame.errors[4]===null) throw Error()
  const [x,y,r]=fit.circle
  // Keep this fixed example and its explanation consistent with the returned contour.
  const sum=contour.reduce((n,[u,v])=>n+(Math.hypot(u-x,v-y)-r)**2,0)
  if (frame.errors[4]>=0 || truth.diameter<=0 || fit.area<=0 ||
      Math.abs(2*Math.sqrt(fit.area/Math.PI)-fit.diameter)>1e-6 ||
      Math.abs(Math.sqrt(sum/contour.length)-fit.circle_rms)>1e-6) throw Error()
  // The upper-right contour sample is the endpoint of the radius guide.
  const tip=contour.reduce((best,p)=>p[0]-p[1]>best[0]-best[1]?p:best)
  return {x,y,r,tip,contour,fit,diameter:truth.diameter,seed:frame.seed}
}

export type Specimen=ReturnType<typeof specimen>

// Camera coordinates are pixel centres. The viewport is 6:5 at every scale.
export function camera(s:Specimen, step:number) {
  const [u,v]=s.tip
  const views=[[239.5,159.5,480],[s.x,s.y,190],[u,v,24]]
  const i=Math.min(1,Math.floor(step))
  const [x,y,width]=views[i], [endX,endY,endWidth]=views[i+1]
  const span=width*(endWidth/width)**(step-i)
  // Interpolate in field width so the target moves steadily across the viewport.
  const t=(width-span)/(width-endWidth)
  return {cx:x+(endX-x)*t,cy:y+(endY-y)*t,span}
}
