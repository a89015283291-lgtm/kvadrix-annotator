/* Kvadrix image-pixel verification.
   Checks annotated wall edges and room boundaries against the pixels of the ORIGINAL floor-plan image.
   Pure JS, no network. Works in the browser (ImageData from Canvas 2D) and in Node (tests decode PNG/JPEG themselves).
   Method: for every straight edge (>= MIN_LEN px) of walls and rooms, sample the grey profile across the edge
   (perpendicular, -28..+28 px) at points along the edge; average the absolute gradient across samples; find gradient
   peaks. If a strong peak lies within NEAR px of the annotated line -> aligned. If not, but a strong peak lies
   3.5..25 px away -> the line is shifted off the drawn line -> blocking image-alignment error.
   Skipped: door spans of room edges (boundary crosses the opening), wall seams shared by two wall polygons,
   room edges shared by two rooms (open-zone / virtual boundaries), outer edges of balconies/terraces (-> note). */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.KvadrixImageCheck=api})(typeof globalThis!=='undefined'?globalThis:this,()=>{
"use strict";
const NEAR=3.5, FAR=25, STEP_OFF=0.5, MIN_LEN=20, MIN_SAMPLES=8, PEAK_MIN=6, PEAK_REL=0.35;
const OFFS=[];for(let o=-28;o<=28.0001;o+=STEP_OFF)OFFS.push(Math.round(o*10)/10);
const OUTER_ZONE=/балкон|лоджи|террас|переход|проход|галере/i;

function grayFromRGBA(data,w,h){
 const g=new Float32Array(w*h);
 for(let i=0,p=0;i<w*h;i++,p+=4){const a=data[p+3]/255;const v=0.299*data[p]+0.587*data[p+1]+0.114*data[p+2];g[i]=v*a+255*(1-a)}
 return g;
}
function polyOf(s){let p=s.points;if(s.shape_type==="rectangle"&&p.length===2){const[[a,b],[c,d]]=p;return[[a,b],[c,b],[c,d],[a,d]]}return p}
function segD(px,py,a,b){const dx=b[0]-a[0],dy=b[1]-a[1],l=dx*dx+dy*dy;let t=l?((px-a[0])*dx+(py-a[1])*dy)/l:0;t=Math.max(0,Math.min(1,t));return Math.hypot(px-a[0]-t*dx,py-a[1]-t*dy)}
function dPoly(x,y,q){let m=Infinity;for(let i=0;i<q.length;i++){const d=segD(x,y,q[i],q[(i+1)%q.length]);if(d<m)m=d}return m}
function inside(x,y,q){let c=false;for(let i=0,j=q.length-1;i<q.length;j=i++){const xi=q[i][0],yi=q[i][1],xj=q[j][0],yj=q[j][1];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)c=!c}return c}
function bilinear(g,W,H,x,y){
 if(x<0)x=0;if(y<0)y=0;if(x>W-1.001)x=W-1.001;if(y>H-1.001)y=H-1.001;
 const x0=Math.floor(x),y0=Math.floor(y),fx=x-x0,fy=y-y0;
 return g[y0*W+x0]*(1-fx)*(1-fy)+g[y0*W+x0+1]*fx*(1-fy)+g[(y0+1)*W+x0]*(1-fx)*fy+g[(y0+1)*W+x0+1]*fx*fy;
}
/* image: {width,height,gray:Float32Array} in source-image pixels. Coordinates of JSON are scaled by sx,sy if sizes differ. */
function makeImage(width,height,rgba){return {width,height,gray:grayFromRGBA(rgba,width,height)}}

/* Architectural lines: a room boundary farther than 6 px from any annotated wall that nevertheless lies ON a drawn
   line of the original plan (stair edge, railing, glazing, level change...) is an ambiguous architectural case,
   not a proven markup error -> non-blocking note. Only uses the image, so it lives here. */
function inkFraction(img,a,b){
 const W=img.width,H=img.height,g=img.gray;
 const L=Math.hypot(b[0]-a[0],b[1]-a[1]);if(L<4)return null;
 const ux=(b[0]-a[0])/L,uy=(b[1]-a[1])/L,nx=-uy,ny=ux;let dark=0,n=0;
 for(let t=1;t<=L-1;t+=1){let m=255;for(let o=-1.5;o<=1.5;o+=0.5){const v=bilinear(g,W,H,a[0]+ux*t+nx*o,a[1]+uy*t+ny*o);if(v<m)m=v}n++;if(m<140)dark++}
 return n?dark/n:null;
}
function refineArchitecturalLines(j,issues,img){
 if(!img||!img.gray||!j||!Array.isArray(issues))return issues;
 const sx=j.imageWidth>0?img.width/j.imageWidth:1, sy=j.imageHeight>0?img.height/j.imageHeight:1;
 return issues.map(it=>{
  if(it.code!=="ROOM_WALL"||it.severity!=="error"||!(it.deviationPx>6)||!Array.isArray(it.segment))return it;
  const [a,b]=it.segment;const f=inkFraction(img,[a[0]*sx,a[1]*sy],[b[0]*sx,b[1]*sy]);
  if(f===null||f<0.7)return it;
  const o=Object.assign({},it);o.severity="review";o.code="ARCH_LINE";o.geometryCode="ROOM_WALL";o.inkFraction=Math.round(f*100)/100;
  const room=j.shapes[it.shape];
  o.message="Граница «"+((room&&room.description)||"помещение")+"» идёт по линии чертежа, но рядом нет размеченной стены (например, край лестницы, ограждение или перепад). Возможно, это особенность плана — сверьте с картинкой; не переносите границу, если она проведена верно.";
  return o;
 });
}
function checkImage(j,img){
 const t0=Date.now();
 const issues=[];
 if(!img||!img.gray)return {issues:[{severity:"error",code:"NO_IMAGE",message:"Нет исходной картинки плана: сверка с чертежом невозможна. Откройте картинку плана вместе с JSON."}],stats:{}};
 if(!j||!Array.isArray(j.shapes))return {issues:[],stats:{}};
 const W=img.width,H=img.height,g=img.gray;
 const sx=j.imageWidth>0?W/j.imageWidth:1, sy=j.imageHeight>0?H/j.imageHeight:1;
 const shapes=[];
 j.shapes.forEach((s,i)=>{
  if(!s||!["wall","door","window","room"].includes(s.label)||!Array.isArray(s.points)||s.points.length<2)return;
  let p;try{p=polyOf(s)}catch(e){return}
  if(!Array.isArray(p)||p.length<3||!p.every(q=>Array.isArray(q)&&q.length===2&&Number.isFinite(q[0])&&Number.isFinite(q[1])))return;
  shapes.push({i,label:s.label,desc:s.description||"",p:p.map(q=>[q[0]*sx,q[1]*sy])});
 });
 const rooms=shapes.filter(s=>s.label==="room"), doors=shapes.filter(s=>s.label==="door"), walls=shapes.filter(s=>s.label==="wall");
 const stats={checked:0,aligned:0,shifted:0,skippedDoor:0,skippedSeam:0,skippedOpenZone:0,skippedShort:0,noEdge:0,terrace:0};
 const nO=OFFS.length;
 for(const s of shapes){
  if(s.label!=="wall"&&s.label!=="room")continue;
  const p=s.p;
  for(let e=0;e<p.length;e++){
   const a=p[e],b=p[(e+1)%p.length],L=Math.hypot(b[0]-a[0],b[1]-a[1]);
   if(L<MIN_LEN){stats.skippedShort++;continue}
   const ux=(b[0]-a[0])/L,uy=(b[1]-a[1])/L,nx=-uy,ny=ux;
   let pts=[];
   for(let t=2;t<=L-2;t+=1)pts.push([a[0]+ux*t,a[1]+uy*t]);
   if(s.label==="room"){
    const before=pts.length;
    pts=pts.filter(c=>!doors.some(d=>inside(c[0],c[1],d.p)||dPoly(c[0],c[1],d.p)<=2));
    if(pts.length<before&&pts.length<MIN_SAMPLES){stats.skippedDoor++;continue}
   }
   if(pts.length<MIN_SAMPLES){stats.skippedShort++;continue}
   if(s.label==="wall"){
    const seam=walls.some(o=>o.i!==s.i&&pts.filter(c=>dPoly(c[0],c[1],o.p)<=2).length>=0.8*pts.length);
    if(seam){stats.skippedSeam++;continue}
   }
   let shared=false;
   if(s.label==="room")shared=rooms.some(o=>o.i!==s.i&&pts.filter(c=>dPoly(c[0],c[1],o.p)<=3).length>=0.8*pts.length);
   if(shared){stats.skippedOpenZone++;continue}
   stats.checked++;
   const magg=new Float64Array(nO);
   const prof=new Float64Array(pts.length*nO);
   for(let k=0;k<pts.length;k++){const c=pts[k];for(let o=0;o<nO;o++)prof[k*nO+o]=bilinear(g,W,H,c[0]+nx*OFFS[o],c[1]+ny*OFFS[o])}
   for(let o=2;o<nO-2;o++){let ssum=0;for(let k=0;k<pts.length;k++)ssum+=Math.abs(prof[k*nO+o+2]-prof[k*nO+o-2])/2;magg[o]=ssum/pts.length}
   const peaks=[];
   for(let o=3;o<nO-3;o++)if(magg[o]>=magg[o-1]&&magg[o]>=magg[o+1]&&magg[o]>0)peaks.push(o);
   let gmax=0;for(const o of peaks)if(magg[o]>gmax)gmax=magg[o];
   if(!peaks.length||gmax<PEAK_MIN){stats.noEdge++;continue}
   const strong=peaks.filter(o=>magg[o]>=PEAK_REL*gmax&&magg[o]>=PEAK_MIN);
   if(strong.some(o=>Math.abs(OFFS[o])<=NEAR)){stats.aligned++;continue}
   const cand=strong.filter(o=>Math.abs(OFFS[o])>NEAR&&Math.abs(OFFS[o])<=FAR);
   if(!cand.length){stats.noEdge++;continue}
   let kb=cand[0];for(const o of cand)if(magg[o]>magg[kb])kb=o;
   const off=OFFS[kb];
   const midx=(a[0]+b[0])/2,midy=(a[1]+b[1])/2;
   const seg=[[a[0]/sx,a[1]/sy],[b[0]/sx,b[1]/sy]];
   const target=[[(a[0]+nx*off)/sx,(a[1]+ny*off)/sy],[(b[0]+nx*off)/sx,(b[1]+ny*off)/sy]];
   const terrace=s.label==="room"&&OUTER_ZONE.test(s.desc);
   const what=s.label==="wall"?"Край стены":"Граница «"+(s.desc||"помещение")+"»";
   const base={shape:s.i,edge:e,segment:seg,point:seg[0],target:target[0],axis:target,imageOffsetPx:Math.round(off*10)/10,deviationPx:Math.round(Math.abs(off)*10)/10};
   if(terrace){stats.terrace++;issues.push(Object.assign({severity:"review",code:"IMG_OUTER_EDGE",message:what+" не совпадает с линией на чертеже (ближайшая линия в "+Math.abs(off).toFixed(1)+" px). Для балкона/террасы это может быть ограждение — сверьте с картинкой."},base))}
   else{stats.shifted++;issues.push(Object.assign({severity:"error",code:"IMG_SHIFT",message:what+" не лежит на линии чертежа: настоящая линия на картинке в "+Math.abs(off).toFixed(1)+" px (синяя). Передвиньте оранжевую линию на синюю."},base))}
  }
 }
 stats.ms=Date.now()-t0;
 return {issues,stats};
}
return {checkImage,makeImage,grayFromRGBA,refineArchitecturalLines,NEAR,FAR};
});
