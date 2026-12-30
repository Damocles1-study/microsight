"use strict"
const data=globalThis.MicroSightReplay
const anchors=['shift','rotation','faint','glare','aligned']
function route(){
  idx=Math.max(0,anchors.indexOf(location.hash.slice(1)))
  mode=0
  render()
}

const scenes=[
['01　平移','4101-shift-pair','同一张图，为什么会从 45 个框变成 2 个？','待测图向右平移 7 px，向上平移 5 px。先看橙框，再切到灰度差分，观察走线边缘。','直接相减把错位的边缘也圈了出来。另一组先对齐模板，两处预测都与标注重合。这一对成功了，但平移组 16 对里仍有 4 个误报框和 4 处漏检。'],
['02　旋转','4101-rotation-pair','配准后没有框，能放行吗？','同一模板换成 2° 旋转。整张图只允许平移校正，检查配准流程的判定。','不能。平移后残差仍超限，程序停止检测并请求复核。旋转组 16 对全部转交人工，12 个标注目标在自动定位统计中全部漏掉。'],
['03　弱变化','3101-aligned-faint','把阈值降到 17，就更好吗？','仅用开发集。两边都是直接差分，局部灰度降低了 18，只有阈值不同。','这一次找回了目标。但看完 48 对开发图，直接差分的命中从 18 降到 12，待复核从 4 对增到 20 对。整图亮度变化也会越过低阈值。'],
['04　反光','4101-aligned-glare','位置找对了，为什么仍是误报？','合成器人为加入一处亮斑来模拟反光，该样本没有缺陷标注。可切换模板和待测图观察。','差分能说明亮度发生了变化，无法判断原因。两路各给了一个误报框。实际场景应核对照明条件、复拍并请熟悉工艺的人确认。'],
['05　对齐','4101-aligned-pair','如果本来就对齐了呢？','两处合成变化，一处变暗，一处变亮。这里用对齐图作为对照。','两路都命中两处。只有在输入条件发生变化时，才能判断多加的配准步骤解决了什么问题。']
];
const $=s=>document.getElementById(s),modes=['待测图与预测','灰度差分','原始模板','整板与预测'],reviews={};
let idx=0,mode=0,version=0;
function buttons(id,items,select){items.forEach((t,i)=>{let b=document.createElement('button');b.textContent=t;b.onclick=()=>select(i);$(id).append(b)})}
buttons('nav',scenes.map(s=>s[0]),i=>{location.hash=anchors[i];route()});buttons('modes',modes,i=>{mode=i;render()});
$('truth').onchange=render;$('choice').onchange=()=>reviews[scenes[idx][1]]=$('choice').value;
function methods(){return idx===2?['A-default','A-threshold17']:['A-default','B-default']}
$('save').onclick=()=>{let id=scenes[idx][1],a=document.createElement('a'),r=methods()[1],{diff,...original}=data[id].runs[r];a.href=URL.createObjectURL(new Blob([JSON.stringify({source:'A2-local-01 synthetic',id,method:r,original,opinion:$('choice').value},null,2)],{type:'application/json'}));a.download=id+'-review.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)};
function render(){
let v=++version,[,key,q,desc,info]=scenes[idx],d=data[key];
for(let [id,active] of [['nav',idx],['modes',mode]])Array.from($(id).children).forEach((b,i)=>b.setAttribute('aria-pressed',i===active));
$('id').textContent=(idx===2?'DEV':'TEST')+' / '+key;$('choice').value=reviews[key]||'待复核';$('q').textContent=q;$('desc').textContent=desc;$('info').textContent=info;$('pair').replaceChildren();
methods().forEach((m,j)=>{
let a=d.runs[m],card=document.createElement('article'),title=(idx===2?['直接差分　阈值 35','直接差分　阈值 17']:['直接差分','平移配准与质量检查'])[j];
card.innerHTML='<div class="row"><b>'+title+'</b><em>'+a.verdict+'</em></div><canvas></canvas><div class="row"><b>'+a.boxes.length+' 框</b><span>命中 '+a.tp+'</span><span>误报 '+a.fp+'</span><span>漏检 '+a.fn+'</span></div>';$('pair').append(card);
let c=card.querySelector('canvas'),g=c.getContext('2d'),[x,y,w,h]=mode===3?[0,0,640,640]:idx===3?[19,382,218,124]:idx===2?[38,137,218,124]:[10,111,441,406];
c.width=w*2;c.height=h*2;c.setAttribute('aria-label',title+' '+modes[mode]);g.scale(2,2);g.imageSmoothingEnabled=false;
let img=new Image();img.onload=()=>{if(v!==version)return;g.drawImage(img,x,y,w,h,0,0,w,h);g.translate(-x,-y);
function rect(box,color,pad,dash){let [l,t,r,b]=box;g.strokeStyle=color;g.lineWidth=w/220;g.setLineDash(dash);g.strokeRect(l-pad,t-pad,r-l+2*pad,b-t+2*pad)}
if(mode!==2){for(let box of a.boxes)rect(box,'#ffab41',0,[]);if($('truth').checked)for(let box of d.truth)rect(box,'#43ffe9',w/125,[w/90,w/150])}};
if(mode===1&&!a.diff){g.fillStyle='white';g.textAlign='center';g.font='16px sans-serif';g.fillText('残差超限，未生成差分图',w/2,h/2)}else img.src=mode===2?d.ref:mode===1?a.diff:d.sample;
})}
window.addEventListener('hashchange',route)
route()
