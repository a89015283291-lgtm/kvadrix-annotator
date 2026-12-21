/* Kvadrix local geometry controller. Pure functions, no I/O or mutation. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.KvadrixGeometry=api})(typeof globalThis!=='undefined'?globalThis:this,()=>{
"use strict";
const EPS=1e-7,TOL=2,STEP=1;
const add=(a,b)=>[a[0]+b[0],a[1]+b[1]], sub=(a,b)=>[a[0]-b[0],a[1]-b[1]], mul=(a,k)=>[a[0]*k,a[1]*k], dot=(a,b)=>a[0]*b[0]+a[1]*b[1], cross=(a,b)=>a[0]*b[1]-a[1]*b[0], norm=a=>Math.hypot(...a), unit=a=>mul(a,1/norm(a)), dist=(a,b)=>norm(sub(a,b)), mix=(a,b,t)=>add(a,mul(sub(b,a),t)), mid=(a,b)=>mix(a,b,.5);
const edges=p=>p.map((a,i)=>[a,p[(i+1)%p.length]]);
const segment=(p,a,b)=>{let d=sub(b,a),t=Math.max(0,Math.min(1,dot(sub(p,a),d)/(dot(d,d)||1))),q=add(a,mul(d,t));return {distance:dist(p,q),point:q}};
const nearest=(p,poly)=>edges(poly).reduce((min,[a,b])=>{const r=segment(p,a,b);return r.distance<min.distance?r:min},{distance:Infinity,point:null});
function inside(p,poly){let z=false; for(const [a,b] of edges(poly))if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])z=!z;return z}
function intersects(a,b,c,d){
 const v=sub(b,a),w=sub(d,c),z=cross(v,w),q=sub(c,a);
 if(Math.abs(z)<EPS)return Math.abs(cross(q,v))<EPS&&(segment(c,a,b).distance<EPS||segment(d,a,b).distance<EPS||segment(a,c,d).distance<EPS||segment(b,c,d).distance<EPS);
 const t=cross(q,w)/z,u=cross(q,v)/z;return t>=-EPS&&t<=1+EPS&&u>=-EPS&&u<=1+EPS;
}
const polygonArea=p=>edges(p).reduce((s,[a,b])=>s+cross(a,b),0)/2;
function validate(j){
 const issues=[],shapes=[];
 const issue=(code,message,index=null,point=null)=>issues.push({severity:"error",code,message,shape:index,point});
 if(!j||typeof j!=="object"||Array.isArray(j))return {issues:[{severity:"error",code:"JSON",message:"Нужен объект JSON."}],shapes};
 const {imageWidth:W,imageHeight:H}=j;
 if(!Number.isInteger(W)||!Number.isInteger(H)||W<=0||H<=0)issue("DIMENSIONS","Некорректные размеры исходного изображения.");
 if(typeof j.imagePath!=="string"||!j.imagePath.trim())issue("IMAGE_PATH","Нет имени исходного изображения.");
 if(!Array.isArray(j.shapes)){issue("SHAPES","Нет массива shapes.");return {issues,shapes}}
 if(!j.shapes.length)issue("SHAPES","Пустая разметка.");
 for(const [index,s] of j.shapes.entries()){
  if(!s||!["wall","door","window","room"].includes(s.label)){issue("LABEL","Неизвестная метка фигуры.",index);continue}
  const p=s.points;
  if(!Array.isArray(p)||!p.every(q=>Array.isArray(q)&&q.length===2&&q.every(Number.isFinite))){issue("COORDINATE","Координаты должны быть конечными числами x, y.",index);continue}
  let poly=p.map(q=>[...q]);
  if(s.shape_type==="rectangle"&&p.length===2){const [[a,b],[c,d]]=poly;poly=[[a,b],[c,b],[c,d],[a,d]]}
  else if(s.shape_type!=="polygon"||p.length<3){issue("SHAPE_TYPE","Нужен многоугольник или прямоугольник из двух точек.",index);continue}
  let invalid=false;
  for(const q of poly)if(q[0]<-EPS||q[0]>W+EPS||q[1]<-EPS||q[1]>H+EPS){issue("BOUNDS","Вершина за пределами исходного изображения.",index,q);invalid=true}
  if(edges(poly).some(([a,b])=>dist(a,b)<EPS)){issue("ZERO_EDGE","Две соседние вершины совпадают.",index);invalid=true}
  const es=edges(poly);
  for(let a=0;a<es.length;a++)for(let b=a+2;b<es.length;b++){if(a===0&&b===es.length-1)continue;if(intersects(...es[a],...es[b])){issue("SELF_INTERSECTION","Контур самопересекается или касается сам себя.",index,mid(...es[a]));invalid=true;a=es.length;break}}
  if(Math.abs(polygonArea(poly))<EPS){issue("ZERO_AREA","Контур имеет нулевую площадь.",index);invalid=true}
  if(!invalid)shapes.push({index,label:s.label,description:s.description||"",poly,edges:edges(poly)});
 }
 // Exact duplicates independent of vertex order and direction.
 const canonical=p=>[p,[...p].reverse()].flatMap(q=>q.map((_,i)=>JSON.stringify([...q.slice(i),...q.slice(0,i)]))).sort()[0];
 const seen=new Map();
 for(const s of shapes){const k=s.label+":"+canonical(s.poly);if(seen.has(k))issues.push({severity:"error",code:"DUPLICATE_SHAPE",message:"Фигура дублирует другой контур.",shape:s.index,other:seen.get(k),point:s.poly[0]});else seen.set(k,s.index)}
 return {issues,shapes}
}
function doorAxis(p){
 if(p.length!==4)return null;
 const es=edges(p),lengths=es.map(e=>dist(...e));
 const i=lengths[0]+lengths[2]<lengths[1]+lengths[3]?0:1;
 const a=es[i],b=es[(i+2)%4],jamb=(lengths[i]+lengths[(i+2)%4])/2,wide=(lengths[(i+1)%4]+lengths[(i+3)%4])/2;
 if(wide<1.2*jamb||jamb<EPS)return null;
 const A=mid(...a),B=mid(...b),L=dist(A,B);
 if(L<2*TOL||Math.abs(dot(unit(sub(a[1],a[0])),unit(sub(b[1],b[0]))))<.8)return null;
 const u=unit(sub(B,A)),n=[-u[1],u[0]];
 if(Math.abs(dot(unit(sub(a[1],a[0])),u))>.35||Math.abs(dot(unit(sub(b[1],b[0])),u))>.35)return null;
 return {A,B,L,u,n,jambs:[a,b],thickness:jamb}
}
// Intersection of infinite cross-section p + k*n with polygon boundary. Collinear segments include endpoints.
function crossings(p,n,poly){
 const out=[];for(const [a,b] of edges(poly)){
  const v=sub(b,a),div=cross(n,v),q=sub(a,p);
  if(Math.abs(div)<EPS){if(Math.abs(cross(q,n))<EPS)out.push(dot(q,n),dot(sub(b,p),n));continue}
  const s=cross(q,n)/div;if(s>=-EPS&&s<=1+EPS)out.push(cross(q,v)/div);
 }
 return out.sort((a,b)=>a-b).filter((v,i,a)=>!i||Math.abs(v-a[i-1])>EPS)
}
const pt=(axis,t,k=0)=>add(add(axis.A,mul(axis.u,t)),mul(axis.n,k));
function samples(a,b,step=STEP){const count=Math.max(1,Math.ceil((b-a)/step));return Array.from({length:count+1},(_,i)=>a+(b-a)*i/count)}
function nearestShapes(p,shapes){let min={distance:Infinity,point:null,shape:null};for(const s of shapes){const v=nearest(p,s.poly);if(v.distance<min.distance)min={...v,shape:s.index}}return min}
function run(j,{tolerance=TOL}={}){
 if(tolerance!==TOL)throw Error("The prototype uses a fixed 2 source-pixel tolerance");
 const {issues,shapes}=validate(j), openingResults=[],roomResults=[],jambResults=[];
 const walls=shapes.filter(s=>s.label==="wall"),rooms=shapes.filter(s=>s.label==="room"),openings=shapes.filter(s=>["door","window"].includes(s.label));
 const addIssue=(severity,code,message,data={})=>issues.push({severity,code,message,...data});
 const fmt=x=>Number.isFinite(x)?x.toFixed(2):"не найдено";
 if(!walls.length)addIssue("error","NO_WALLS","На плане нет стен. Разметка неполная — в архив проверенных такой план попасть не может.");
 if(!rooms.length)addIssue("error","NO_ROOMS","На плане нет помещений. Разметка неполная — в архив проверенных такой план попасть не может.");
 if(!openings.some(s=>s.label==="door"))addIssue("error","NO_DOORS","На плане нет ни одной двери. У квартиры всегда есть хотя бы входная дверь — отметьте двери.");
 for(const d of openings){
  const ax=doorAxis(d.poly);
  if(!ax){addIssue("review","OPENING_AXIS","Нельзя надёжно определить косяки и середину проёма. Уточните форму.",{shape:d.index,point:d.poly[0]});continue}
  const {A,B,L,u,n,jambs}=ax;
  // Jamb seams: compare complete jamb sides (not only a centroid).
  for(const [side,[a,b]] of jambs.entries()){
   let worst={distance:-1};
   for(const k of samples(0,1,1/Math.max(1,dist(a,b)))){
    const p=mix(a,b,k),v=nearestShapes(p,walls);
    if(v.distance>worst.distance)worst={...v,actual:p};
   }
   jambResults.push({opening:d.index,label:d.label,jamb:side,maxPx:Number.isFinite(worst.distance)?worst.distance:null,wall:worst.shape,actual:worst.actual,expected:worst.point});
   if(worst.distance>TOL+EPS)addIssue("error","JAMB_WALL","Косяк не сопряжён со стеной: "+fmt(worst.distance)+" px. Совместите контуры по всей толщине.",{shape:d.index,other:worst.shape,point:worst.actual,target:worst.point,deviationPx:Number.isFinite(worst.distance)?worst.distance:null});
  }
  if(d.label!=="door")continue;
  // Ignore the 2px endpoint strip where the jamb and returning room edge are indistinguishable.
  // Add all projected room vertices and both sides of them to catch short local deviations.
  const pad=Math.min(TOL,L*.1), ts=samples(pad,L-pad);
  for(const r of rooms)for(const p of r.poly){
   const t=dot(sub(p,A),u),k=dot(sub(p,A),n);
   if(Math.abs(k)<ax.thickness*2+TOL&&t>=pad&&t<=L-pad)for(const dt of [-.01,0,.01])if(t+dt>=pad&&t+dt<=L-pad)ts.push(t+dt);
  }
  ts.sort((a,b)=>a-b);
  const data=ts.map(t=>{
   const c=pt(ax,t), dc=crossings(c,n,d.poly);
   if(dc.length<2)return null;
   const lo=dc[0],hi=dc[dc.length-1],expected=(lo+hi)/2;
   const adjacent=[[],[]];
   for(const r of rooms){
    // Room must reach the corresponding wall face, outside the door.
    for(let side=0;side<2;side++){
     const face=side?hi:lo,sign=side?1:-1;
     if(!inside(pt(ax,t,face+sign*3),r.poly))continue;
     // First boundary encountered walking inward from face+3, even if outside the opening.
     const ks=crossings(c,n,r.poly).filter(k=>side?k<=face+3+EPS:k>=face-3-EPS);
     const k=side?ks[ks.length-1]:ks[0];
     adjacent[side].push({room:r.index,k:Number.isFinite(k)?k:null});
    }
   }
   return {t,c,expected,lo,hi,adjacent}
  }).filter(Boolean);
  if(!data.length){addIssue("review","DOOR_SCAN","Не удалось просканировать дверь.",{shape:d.index,point:mid(A,B)});continue}
  const sides=[];
  for(let side=0;side<2;side++){
   const counts=new Map();let multi=0;for(const v of data){if(v.adjacent[side].length>1)multi++;for(const a of v.adjacent[side])counts.set(a.room,(counts.get(a.room)||0)+1)}
   if(!counts.size){sides.push(null);continue}
   const [room,count]=[...counts].sort((a,b)=>b[1]-a[1])[0],r=rooms.find(r=>r.index===room);
   let worst=null,missing=0,dual=0,min=Infinity,max=-Infinity;
   for(const v of data){
    const a=v.adjacent[side].find(x=>x.room===room);
    if(!a||a.k===null){missing++;continue}
    const signed=a.k-v.expected,deviation=Math.abs(signed);
    if(a.k<v.lo-TOL||a.k>v.hi+TOL)dual++;
    min=Math.min(min,signed);max=Math.max(max,signed);
    if(!worst||deviation>worst.deviationPx)worst={deviationPx:deviation,signedPx:signed,point:pt(ax,v.t,a.k),target:pt(ax,v.t,v.expected)};
   }
   const record={side,room,description:r.description,samples:data.length,coverage:count/data.length,missing,multiple:multi,crossesBeyondDoor:dual,minSignedPx:Number.isFinite(min)?min:null,maxSignedPx:Number.isFinite(max)?max:null,...worst};
   sides.push(record);
   if(missing||multi||counts.size>1||dual)addIssue("review","DOOR_SIDE_AMBIGUOUS","Неоднозначное примыкание помещения к двери. Проверьте всю ширину проёма.",{shape:d.index,other:room,point:worst?.point??mid(A,B),target:worst?.target,coverage:record.coverage});
   if(worst&&worst.deviationPx>TOL+EPS)addIssue("error","DOOR_MIDLINE","Граница «"+(r.description||"помещение")+"» отклонена от середины двери на "+fmt(worst.deviationPx)+" px. Перенесите только выделенный участок к синей линии.",{shape:d.index,other:room,...worst,axis:[A,B]});
  }
  const attached=sides.filter(Boolean);
  const same=attached.length===2&&attached[0].room===attached[1].room;
  if(!attached.length||same)addIssue("review","DOOR_TOPOLOGY",same?"Одна комната обнаружена по обе стороны двери.":"Не найдено ни одного примыкающего помещения.",{shape:d.index,point:mid(A,B)});
  if(attached.length===1)addIssue("review","ONE_SIDED_DOOR","Помещение найдено только с одной стороны. По оригиналу подтвердите, что это наружный вход.",{shape:d.index,other:attached[0].room,point:mid(A,B)});
  let mismatch=null;
  if(attached.length===2&&!same)for(const v of data){const l=v.adjacent[0].find(z=>z.room===sides[0].room),r=v.adjacent[1].find(z=>z.room===sides[1].room);if(l?.k==null||r?.k==null)continue;const delta=r.k-l.k;if(!mismatch||Math.abs(delta)>Math.abs(mismatch.signedPx))mismatch={signedPx:delta,deviationPx:Math.abs(delta),point:pt(ax,v.t,l.k),target:pt(ax,v.t,r.k)}}
  if(mismatch&&mismatch.deviationPx>TOL+EPS)addIssue("error","DOOR_PAIR","Границы двух помещений "+(mismatch.signedPx>0?"оставляют щель":"перекрываются")+" на "+fmt(mismatch.deviationPx)+" px.",{shape:d.index,other:sides[0].room,other2:sides[1].room,...mismatch,axis:[A,B]});
  openingResults.push({door:d.index,axis:[A,B],sampleCount:data.length,sides,pair:mismatch});
 }
 // Room boundary support: wall or window edge must be within 2px, except valid doorway zones.
 // A door polygon is only exempted as a geometric zone; its midline/adjacency is checked independently above.
 const supports=[...walls,...openings.filter(s=>s.label==="window")],doors=openings.filter(s=>s.label==="door");
 for(const r of rooms){
  let tested=0,exempt=0,worst=null,badRuns=[];
  for(const [edge,[a,b]] of r.edges.entries()){
   let run=null;
   for(const t of samples(0,1,1/Math.max(1,dist(a,b)))){
    const p=mix(a,b,t);
    if(doors.some(d=>inside(p,d.poly)||nearest(p,d.poly).distance<=TOL+EPS)){exempt++;if(run){badRuns.push(run);run=null}continue}
    tested++;const v=nearestShapes(p,supports);
    if(!worst||v.distance>worst.distance)worst={...v,actual:p,edge};
    if(v.distance>TOL+EPS){
     const reason=supports.some(s=>inside(p,s.poly)&&nearest(p,s.poly).distance>TOL)?"overlap":"gap";
     if(!run)run={edge,start:p,end:p,worst:{...v,actual:p},reason,count:0};
     run.end=p;run.count++;if(v.distance>run.worst.distance)run.worst={...v,actual:p};
    }else if(run){badRuns.push(run);run=null}
   }
   if(run)badRuns.push(run);
  }
  roomResults.push({room:r.index,description:r.description,tested,exempt,maxPx:worst&&Number.isFinite(worst.distance)?worst.distance:null,badRuns:badRuns.map(v=>({edge:v.edge,start:v.start,end:v.end,reason:v.reason,samples:v.count,deviationPx:Number.isFinite(v.worst.distance)?v.worst.distance:null,point:v.worst.actual,target:v.worst.point,other:v.worst.shape}))});
  if(!tested)addIssue("review","NO_ROOM_WALL_TEST","Нет проверенных участков сопряжения комнаты со стеной/окном.",{shape:r.index,point:r.poly[0]});
  for(const v of badRuns)addIssue("error","ROOM_WALL","Граница «"+(r.description||"помещение")+"» "+(v.reason==="overlap"?"заходит в стену":"не доходит до стены/окна")+" на "+fmt(v.worst.distance)+" px.",{shape:r.index,other:v.worst.shape,point:v.worst.actual,target:v.worst.point,deviationPx:Number.isFinite(v.worst.distance)?v.worst.distance:null,segment:[v.start,v.end]});
 }
 // Obstructions: a wall edge inside a room/opening by more than 2px, or vice versa.
 // An unmodelled column may be intentional; room/wall overlap still needs confirmation.
 for(const r of [...rooms,...openings]){
  let worst=null;
  for(const w of walls)for(const [a,b] of [[r,w],[w,r]])for(const [p,q] of a.edges){
   // Bounding box pruning for long wall edges (still sample at <=1 px if relevant).
   const xs=b.poly.map(z=>z[0]),ys=b.poly.map(z=>z[1]);
   if(Math.max(p[0],q[0])<Math.min(...xs)||Math.min(p[0],q[0])>Math.max(...xs)||Math.max(p[1],q[1])<Math.min(...ys)||Math.min(p[1],q[1])>Math.max(...ys))continue;
   for(const t of samples(0,1,1/Math.max(1,dist(p,q)))){
    const x=mix(p,q,t);if(!inside(x,b.poly))continue;
    const v=nearest(x,b.poly);if(!worst||v.distance>worst.distance)worst={...v,actual:x,wall:w.index};
   }
  }
  if(worst&&worst.distance>TOL+EPS)addIssue(r.label==="room"?"review":"error",r.label==="room"?"WALL_ROOM_OBSTRUCTION":"WALL_IN_OPENING",r.label==="room"?"Стена заходит в помещение или находится внутри него. Проверьте колонну/выступ по оригиналу.":"Стена перекрывает проём более чем на 2 px.",{shape:r.index,other:worst.wall,point:worst.actual,target:worst.point,deviationPx:worst.distance});
 }
 // Deep overlap of distinct rooms; near shared edges <=2px is tolerated.
 for(let i=0;i<rooms.length;i++)for(let k=i+1;k<rooms.length;k++){
  let worst=null;const a=rooms[i],b=rooms[k];
  for(const [r,s] of [[a,b],[b,a]])for(const [p,q] of r.edges)for(const t of samples(0,1,1/Math.max(1,dist(p,q)))){
   const x=mix(p,q,t);if(!inside(x,s.poly))continue;const v=nearest(x,s.poly);if(!worst||v.distance>worst.distance)worst={...v,actual:x,room:r.index,other:s.index};
  }
  if(worst&&worst.distance>TOL+EPS)addIssue("error","ROOM_OVERLAP","Помещения перекрываются более чем на 2 px.",{shape:worst.room,other:worst.other,point:worst.actual,target:worst.point,deviationPx:worst.distance});
 }
 const errors=issues.filter(x=>x.severity==="error").length,review=issues.length-errors;
 return {version:"0.1.0",tolerancePx:TOL,sampleStepPx:STEP,imagePath:j?.imagePath??null,checkedByHuman:j?.flags?.checked_by_human===true,geometryStatus:errors?"FAIL":review?"REVIEW":"PASS",eligibleForAutomaticExport:false,exportGate:errors?"BLOCK_ERROR":review?"BLOCK_REVIEW":j?.flags?.checked_by_human!==true?"BLOCK_HUMAN":"AWAIT_ORIGINAL_VERIFICATION",errors,review,issues,doors:openingResults,jambs:jambResults,rooms:roomResults};
}

/* ---- Open-zone / virtual boundaries and ambiguous architectural cases ----
   A ROOM_WALL issue means a room boundary is farther than 2 px from any wall/window.
   If that boundary runs along the boundary of ANOTHER room (two rooms share the edge, no wall between them),
   it is an open-zone (virtual) boundary: кухня/гостиная separated by a dashed line, спальня/гардеробная, etc.
   Pulling it to the nearest wall would corrupt the markup, so it becomes a non-blocking note.
   An unsupported outer boundary of a balcony/terrace/loggia (railing, parapet, glazing not annotated as wall)
   is an ambiguous architectural case: non-blocking note. */
function polyOf(s){let p=s.points;if(s.shape_type==="rectangle"&&p.length===2){const[[a,b],[c,d]]=p;return[[a,b],[c,b],[c,d],[a,d]]}return p}
function sharedWithOtherRoom(j,it){
 if(!Array.isArray(it.segment))return null;
 const [a,b]=it.segment,L=dist(a,b),n=Math.max(2,Math.ceil(L));
 let best=null;
 j.shapes.forEach((s,i)=>{
  if(i===it.shape||!s||s.label!=="room"||!Array.isArray(s.points)||s.points.length<3)return;
  const q=polyOf(s);let near=0;
  for(let k=0;k<=n;k++){const p=mix(a,b,k/n);if(nearest(p,q).distance<=3)near++}
  const frac=near/(n+1);if(!best||frac>best.frac)best={frac,room:i};
 });
 if(best&&best.frac>=0.8)return best;
 /* the shared edge may be split between several neighbouring rooms: count samples covered by ANY other room */
 let uni=0;
 for(let k=0;k<=n;k++){const p=mix(a,b,k/n);
  if(j.shapes.some((s,i)=>i!==it.shape&&s&&s.label==="room"&&Array.isArray(s.points)&&s.points.length>=3&&nearest(p,polyOf(s)).distance<=3))uni++}
 if(best&&uni/(n+1)>=0.8)return {frac:uni/(n+1),room:best.room};
 return null;
}
const OUTER_ZONE=/балкон|лоджи|террас|переход|проход|галере/i;
function refineArchitectural(j,issues){
 if(!j||!Array.isArray(j.shapes))return issues;
 return issues.map(it=>{
  if(it.code!=="ROOM_WALL"||!(it.severity==="error"||it.severity==="warning"))return it;
  if(!(it.deviationPx>6))return it;
  const o=Object.assign({},it),room=j.shapes[it.shape];
  const sh=sharedWithOtherRoom(j,it);
  if(sh){o.severity="review";o.code="OPEN_ZONE";o.other=sh.room;o.geometryCode="ROOM_WALL";
   const other=j.shapes[sh.room];
   o.message="Открытая граница между «"+((room&&room.description)||"помещение")+"» и «"+((other&&other.description)||"помещение")+"»: вдоль неё нет стены, помещения граничат напрямую (например, пунктир на плане). Это не ошибка — не переносите границу к стене.";
   return o}
  const [ca,cb]=it.segment;
  if(Math.hypot(cb[0]-ca[0],cb[1]-ca[1])<25){o.severity="review";o.code="CORNER_DETAIL";o.geometryCode="ROOM_WALL";
   o.message="Короткий участок границы «"+((room&&room.description)||"помещение")+"» у угла, проёма или стыка с наклонной наружной линией не лежит на стене. Обычно это деталь угла (сверьте с картинкой), а не сдвиг границы.";
   return o}
  if(room&&OUTER_ZONE.test(room.description||"")){o.severity="review";o.code="OUTER_EDGE";o.geometryCode="ROOM_WALL";
   o.message="Наружная граница «"+(room.description||"помещение")+"» идёт не по стене (перила, парапет или остекление). Сверьте с картинкой; если граница проведена по линии ограждения на чертеже — всё в порядке.";
   return o}
  return o;
 });
}
function refineJambs(j,issues){
 if(!j||!Array.isArray(j.shapes))return issues;
 const ops=j.shapes.map((s,i)=>({s,i})).filter(x=>x.s&&["door","window"].includes(x.s.label)&&Array.isArray(x.s.points)&&x.s.points.length>=3);
 return issues.map(it=>{
  if(it.code!=="JAMB_WALL"||it.severity!=="error"||!(it.deviationPx>6)||!Array.isArray(it.point))return it;
  const hit=ops.find(x=>x.i!==it.shape&&nearest(it.point,polyOf(x.s)).distance<=2.5);
  if(!hit)return it;
  const o=Object.assign({},it);o.severity="review";o.code="JAMB_OPENING";o.other=hit.i;o.geometryCode="JAMB_WALL";
  o.message="Косяк проёма примыкает не к стене, а к соседнему проёму ("+(hit.s.label==="window"?"окно":"дверь")+"), например дверь между окнами на балкон или террасу. Сверьте с картинкой.";
  return o;
 });
}
/* ---- Editor integration layer: severity bands, Russian texts, approval fingerprint ----
   TOL (2 px) stays the prototype tolerance. Distance-based deviations in (2; 2.5] px become
   non-blocking "warning"s; above 2.5 px they stay blocking "error"s. See README-geometry.md. */
const WARN_MAX=2.5;
const DISTANCE_CODES=new Set(["DOOR_MIDLINE","DOOR_PAIR","JAMB_WALL","ROOM_WALL","WALL_IN_OPENING"]);
const RU_REVIEW={ONE_SIDED_DOOR:"Помещение есть только с одной стороны двери. Если это наружный вход — всё в порядке; если нет — проверьте, не потеряно ли помещение.",
 OPENING_AXIS:"Не удалось надёжно определить косяки проёма (необычная форма). Проверьте проём по картинке.",
 DOOR_SIDE_AMBIGUOUS:"Неоднозначное примыкание помещения к двери. Проверьте всю ширину проёма.",
 DOOR_TOPOLOGY:"Не найдено помещений у двери или одна комната с обеих сторон. Проверьте по картинке.",
 DOOR_SCAN:"Не удалось проверить дверь. Проверьте её по картинке.",
 NO_WALLS:"На плане нет стен.",NO_ROOMS:"На плане нет помещений.",NO_DOORS:"На плане нет дверей. Проверьте по картинке.",
 NO_ROOM_WALL_TEST:"Не удалось проверить сопряжение помещения со стенами.",
 WALL_ROOM_OBSTRUCTION:"Стена заходит внутрь помещения. Если это колонна или выступ на плане — всё в порядке."};
function classify(rep){
 const issues=rep.issues.map(it=>{
  const o=Object.assign({},it);
  if(o.severity==="error"&&DISTANCE_CODES.has(o.code)&&Number.isFinite(o.deviationPx)&&o.deviationPx<=WARN_MAX+EPS)
   o.severity="warning";
  if(o.severity==="review"&&RU_REVIEW[o.code])o.message=RU_REVIEW[o.code];
  if(o.severity==="warning"&&Number.isFinite(o.deviationPx))o.message=o.message.replace(/\.$/,"")+" — пограничное отклонение: чуть больше допуска 2 px (не больше 2,5 px). Нужно разобрать предупреждение и подтвердить это галочкой под списком.";
  return o;
 });
 const errors=issues.filter(x=>x.severity==="error").length, warnings=issues.filter(x=>x.severity==="warning").length, review=issues.filter(x=>x.severity==="review").length;
 const order={error:0,warning:1,review:2};
 issues.sort((a,b)=>order[a.severity]-order[b.severity]);
 return {status:errors?"error":warnings?"warning":review?"review":"ok",errors,warnings,review,issues,tolerancePx:TOL,warnMaxPx:WARN_MAX};
}

/* ---- Missing enclosed rooms detector ----
   Rasterizes annotated walls, doors, and windows as barriers (dilated by ~3 px so 1-2 px tolerances
   do not leak), flood-fills the exterior from the image border, and finds enclosed interior cavities
   not covered by any room polygon. Catches deleted/unannotated rooms (e.g. a deleted 4.4 m² bathroom)
   without false positives on clean plans or tiny technical shafts. */
function _fillPolyGrid(grid,gw,gh,poly,val,scale){
 let minY=Infinity,maxY=-Infinity;
 const pts=poly.map(q=>[q[0]*scale,q[1]*scale]);
 for(const q of pts){if(q[1]<minY)minY=q[1];if(q[1]>maxY)maxY=q[1]}
 const y0=Math.max(0,Math.floor(minY)),y1=Math.min(gh-1,Math.ceil(maxY));
 for(let y=y0;y<=y1;y++){
  const cy=y+0.5,xs=[];
  for(let i=0,k=pts.length-1;i<pts.length;k=i++){
   const xi=pts[i][0],yi=pts[i][1],xk=pts[k][0],yk=pts[k][1];
   if((yi>cy)!==(yk>cy))xs.push(xi+(cy-yi)*(xk-xi)/(yk-yi));
  }
  xs.sort((a,b)=>a-b);
  for(let m=0;m+1<xs.length;m+=2){
   const x0=Math.max(0,Math.floor(xs[m])),x1=Math.min(gw-1,Math.ceil(xs[m+1]));
   const row=y*gw;for(let x=x0;x<=x1;x++)grid[row+x]|=val;
  }
 }
}
function _dilateGrid(grid,gw,gh,bit,outBit,r){
 const tmp=new Uint8Array(gw*gh);
 for(let y=0;y<gh;y++){const row=y*gw;for(let x=0;x<gw;x++)if(grid[row+x]&bit){
  const x0=Math.max(0,x-r),x1=Math.min(gw-1,x+r);for(let xx=x0;xx<=x1;xx++)tmp[row+xx]=1;
 }}
 for(let y=0;y<gh;y++)for(let x=0;x<gw;x++)if(tmp[y*gw+x]){
  const y0=Math.max(0,y-r),y1=Math.min(gh-1,y+r);for(let yy=y0;yy<=y1;yy++)grid[yy*gw+x]|=outBit;
 }
}
function detectMissingRooms(j){
 if(!j||!Array.isArray(j.shapes))return [];
 const shapes=j.shapes.filter(s=>s&&["wall","door","window","room"].includes(s.label)&&Array.isArray(s.points)&&s.points.length>=2);
 const hasRooms=shapes.some(s=>s.label==="room");
 const hasWalls=shapes.some(s=>s.label==="wall");
 if(!hasRooms||!hasWalls)return [];
 let maxX=j.imageWidth>0?j.imageWidth:0, maxY=j.imageHeight>0?j.imageHeight:0;
 for(const s of shapes)for(const q of polyOf(s))if(Array.isArray(q)&&q.length===2&&Number.isFinite(q[0])&&Number.isFinite(q[1])){if(q[0]>maxX)maxX=q[0];if(q[1]>maxY)maxY=q[1]}
 if(maxX<10||maxY<10)return [];
 const cell=Math.max(2,Math.ceil(Math.max(maxX,maxY)/480));
 const scale=1/cell;
 const gw=Math.ceil(maxX*scale)+2, gh=Math.ceil(maxY*scale)+2;
 const grid=new Uint8Array(gw*gh);
 // Bits: 1=barrier, 2=dilated barrier, 4=room, 8=door, 16=outside, 32=visited, 64=near door
 for(const s of shapes){
  let raw;try{raw=polyOf(s)}catch(e){continue}
  if(!Array.isArray(raw)||raw.length<3||!raw.every(q=>Array.isArray(q)&&q.length===2&&Number.isFinite(q[0])&&Number.isFinite(q[1])))continue;
  const p=raw.map(q=>[q[0]+cell,q[1]+cell]);
  if(s.label==="wall"||s.label==="door"||s.label==="window"){
   _fillPolyGrid(grid,gw,gh,p,1,scale);
   if(s.label==="door")_fillPolyGrid(grid,gw,gh,p,8,scale);
  }else if(s.label==="room"){
   _fillPolyGrid(grid,gw,gh,p,4,scale);
  }
 }
 let totalRoomPx2=0;
 for(let i=0;i<grid.length;i++)if(grid[i]&4)totalRoomPx2+=cell*cell;
 if(totalRoomPx2<=0)return [];
 _dilateGrid(grid,gw,gh,1,2,Math.max(1,Math.round(3/cell)));
 _dilateGrid(grid,gw,gh,8,64,Math.max(2,Math.round(8/cell)));
 const q=new Int32Array(gw*gh);let qh=0,qt=0;
 const push=idx=>{grid[idx]|=16;q[qt++]=idx};
 for(let x=0;x<gw;x++){if(!(grid[x]&2))push(x);const b=(gh-1)*gw+x;if(!(grid[b]&2))push(b)}
 for(let y=0;y<gh;y++){const l=y*gw;if(!(grid[l]&2)&&!(grid[l]&16))push(l);const r=y*gw+gw-1;if(!(grid[r]&2)&&!(grid[r]&16))push(r)}
 while(qh<qt){
  const idx=q[qh++],x=idx%gw,y=(idx-x)/gw;
  if(x>0&&!(grid[idx-1]&18))push(idx-1);
  if(x+1<gw&&!(grid[idx+1]&18))push(idx+1);
  if(y>0&&!(grid[idx-gw]&18))push(idx-gw);
  if(y+1<gh&&!(grid[idx+gw]&18))push(idx+gw);
 }
 const out=[];
 for(let i=0;i<grid.length;i++){
  if(grid[i]&(2|4|16|32))continue;
  qh=0;qt=0;grid[i]|=32;q[qt++]=i;
  let sx=0,sy=0,minX=gw,mx=0,minY=gh,my=0,dt=0;
  while(qh<qt){
   const idx=q[qh++],x=idx%gw,y=(idx-x)/gw;
   sx+=x;sy+=y;
   if(x<minX)minX=x;if(x>mx)mx=x;
   if(y<minY)minY=y;if(y>my)my=y;
   if(grid[idx]&64)dt++;
   if(x>0&&!(grid[idx-1]&54)){grid[idx-1]|=32;q[qt++]=idx-1}
   if(x+1<gw&&!(grid[idx+1]&54)){grid[idx+1]|=32;q[qt++]=idx+1}
   if(y>0&&!(grid[idx-gw]&54)){grid[idx-gw]|=32;q[qt++]=idx-gw}
   if(y+1<gh&&!(grid[idx+gw]&54)){grid[idx+gw]|=32;q[qt++]=idx+gw}
  }
  const areaPx2=qt*cell*cell, bw=(mx-minX+1)*cell, bh=(my-minY+1)*cell;
  const frac=areaPx2/totalRoomPx2;
  const touchesDoor=dt>0;
  const isMissing=(touchesDoor&&areaPx2>=1200&&frac>=0.008&&Math.min(bw,bh)>=24)||(areaPx2>=1500&&frac>=0.020&&Math.min(bw,bh)>=28);
  if(isMissing){
   const cx=Math.round((sx/qt)*cell-cell), cy=Math.round((sy/qt)*cell-cell);
   const pct=Math.round(frac*1000)/10;
   const x0=Math.max(0,minX*cell-cell), y0=Math.max(0,minY*cell-cell), x1=Math.min(maxX,(mx+1)*cell-cell), y1=Math.min(maxY,(my+1)*cell-cell);
   out.push({
    severity:"error",
    code:"MISSING_ROOM",
    point:[cx,cy],
    bbox:[[x0,y0],[x1,y1]],
    areaPx2,
    areaFrac:pct,
    touchesDoor,
    message:"Не размечено замкнутое помещение (площадь ~"+pct+"% от размеченных комнат"+(touchesDoor?", к нему ведёт дверь":"")+"). Обведите помещение или проверьте границы стен."
   });
  }
 }
 out.sort((a,b)=>b.areaPx2-a.areaPx2);
 return out;
}

/* ---- Room area check: stated area in room description vs. polygon area at the plan's own scale ---- */
const AREA_ERR=0.30, AREA_WARN=0.15, AREA_MAX=500, PAIR_RATIO=1.5;
/* Adaptive error threshold (PR #6). Plan noise = median |stated/expected - 1| over indoor rooms.
   Measured on 35 real plans (18 Liza + 17 Maxim): on very consistent plans (noise <= 0.55%) the largest real
   deviation is 5.4% (Maxim I), while +-10% / +0.5 m2 area edits on n01/n02 deviate by >= 8.5%.
   Plans with noise 0.55-3.5% contain real deviations up to 16.4% (Maxim M, прихожая 6.2), noisy plans up to 25.1% (Maxim K).
   So: noise <= 0.55% -> 8%; noise <= 3.5% -> 19%; noisier -> 30% (never above the old 30%). */
const AREA_TIGHT_NOISE=0.0055, AREA_TIGHT_ERR=0.08, AREA_MID_NOISE=0.035, AREA_MID_ERR=0.19;
function areaErrorThreshold(noise){
 if(noise<=AREA_TIGHT_NOISE+EPS)return AREA_TIGHT_ERR;
 if(noise<=AREA_MID_NOISE+EPS)return AREA_MID_ERR;
 return AREA_ERR;
}
const OUT_LO=0.22, OUT_HI=1.35; // plausible stated/real ratio for balconies, loggias, terraces (БТИ 0.3 / 0.5 / 1)
const OUTDOOR_RE=/балкон|лоджи|террас|веранд|patio|terrace|balcony|loggia/i;
const UNIT_RE=/^(?:м\s*[2²]|m\s*[2²]|кв\.?\s*м)/i;
function parseRoomArea(desc){
 if(typeof desc!=="string")return null;
 const d=desc.replace(/\s+/g," ").trim(); if(!d)return null;
 // "комната 1 (4.8)", "балкон 7 (2.9)": the area is the number in parentheses, the number before is a room index.
 const par=/\(\s*(\d+(?:[.,]\d+)?)\s*(?:(?:м|m)\s*[2²]|кв\.?\s*м\.?)?\s*\)/i.exec(d);
 const cands=[];
 if(par)cands.push({raw:par[1],unit:true,index:false});
 else{
  const re=/\d+(?:[.,]\d+)?/g; let m;
  while((m=re.exec(d))){
   const before=d.slice(0,m.index), after=d.slice(m.index+m[0].length);
   if(/[\d.,]$/.test(before))continue;                       // part of a longer token
   const neg=/[-−]\s*$/.test(before)&&!/[\d)]\s*[-−]\s*$/.test(before);
   if(/^\s*['’′"]/.test(after)||/['’′"]\s*$/.test(before))continue; // feet/inches: 22'0"
   if(!neg&&(/[-–xх×\/]\s*$/.test(before)||/^\s*[-–xх×\/]\s*\d/.test(after)))continue; // ranges / dimensions
   const unit=UNIT_RE.test(after.trim());
   const idx=/№\s*$/.test(before)||(!/[.,]/.test(m[0])&&+m[0]<=2&&!unit&&/^\s*\(/.test(after));
   cands.push({raw:(neg?"-":"")+m[0],unit,index:idx});
  }
 }
 if(!cands.length)return null;
 // Prefer a number with a unit, otherwise the first candidate (later numbers belong to notes).
 const c=cands.find(x=>x.unit)||cands[0];
 if(c.index)return null;
 const dec=/[.,]/.test(c.raw);
 // A bare integer 1 or 2 without unit or fraction is treated as a room number ("комната 1", "с/у 2"), not an area.
 if(!dec&&!c.unit&&+c.raw>=1&&+c.raw<=2&&/^\s*(комната|помещение|с\/у|су)\s*[12]\s*\.?\s*$/i.test(d))return null;
 return {value:parseFloat(c.raw.replace(",",".")),text:c.raw};
}
const fmtArea=v=>{const r=Math.round(v*10)/10;return (Number.isInteger(r)?r.toFixed(1):String(r)).replace(".",",")};
function roomPolys(j){
 const out=[];
 if(!j||!Array.isArray(j.shapes))return out;
 j.shapes.forEach((s,index)=>{
  if(!s||s.label!=="room"||!Array.isArray(s.points))return;
  const p=s.points; if(!p.every(q=>Array.isArray(q)&&q.length===2&&q.every(Number.isFinite)))return;
  let poly;
  if(s.shape_type==="rectangle"&&p.length===2){const [[a,b],[c,d]]=p;poly=[[a,b],[c,b],[c,d],[a,d]]}
  else if(p.length>=3)poly=p; else return;
  const A=Math.abs(polygonArea(poly)); if(!(A>EPS))return;
  out.push({index,desc:typeof s.description==="string"?s.description:"",poly,A});
 });
 return out;
}
const medianOf=a=>{const b=[...a].sort((x,y)=>x-y),n=b.length;return n?(n%2?b[(n-1)/2]:(b[n/2-1]+b[n/2])/2):null};
function bboxOf(poly){const xs=poly.map(q=>q[0]),ys=poly.map(q=>q[1]);return [[Math.min(...xs),Math.min(...ys)],[Math.max(...xs),Math.max(...ys)]]}
function checkRoomAreas(j){
 const out=[], rooms=roomPolys(j), items=[];
 for(const r of rooms){
  const pa=parseRoomArea(r.desc); if(!pa)continue;
  const name="«"+r.desc.replace(/\s+/g," ").trim()+"»";
  const base={shape:r.index,bbox:bboxOf(r.poly),statedM2:pa.value};
  if(!(pa.value>0)||pa.value>AREA_MAX){
   out.push({severity:"error",code:"ROOM_AREA_INVALID",...base,message:"Площадь "+name+" указана неверно: "+pa.text+" м². Площадь помещения должна быть больше 0 и не больше "+AREA_MAX+" м². Проверьте цифру на плане."});
   continue;
  }
  items.push({...r,stated:pa.value,outdoor:OUTDOOR_RE.test(r.desc),scale:r.A/pa.value,base,name});
 }
 const indoor=items.filter(x=>!x.outdoor);
 if(indoor.length<2)return out; // no reliable plan scale
 const scale=medianOf(indoor.map(x=>x.scale));
 if(!(scale>0))return out;
 const planNoise=medianOf(indoor.map(x=>Math.abs(x.stated/(x.A/scale)-1)));
 const errThr=indoor.length>=3?areaErrorThreshold(planNoise):AREA_ERR;
 if(indoor.length===2){
  const [a,b]=indoor, ratio=Math.max(a.scale,b.scale)/Math.min(a.scale,b.scale);
  if(ratio>PAIR_RATIO+EPS){
   for(const x of indoor)out.push({severity:"error",code:"ROOM_AREA_MISMATCH",...x.base,expectedM2:null,pairRatio:ratio,
    message:"Площади "+a.name+" и "+b.name+" не согласуются между собой: на плане всего два помещения с площадью, и их масштаб (пиксели на м²) различается в "+fmtArea(ratio)+" раза. Проверьте цифры площадей и контуры этих помещений."});
  }
  // outdoors are compared with the pair only if the pair agrees
  if(ratio>PAIR_RATIO+EPS)return out;
 }
 for(const x of items){
  if(indoor.length===2&&!x.outdoor)continue; // two indoor rooms: judged by the pair rule above
  const expected=x.A/scale, ratio=x.stated/expected;
  let dev=Math.abs(ratio-1), coef=1;
  if(x.outdoor){
   // Balconies/loggias/terraces may be written with a БТИ reduction coefficient: on real plans the stated
   // area is 1.0 (V, G, W), ~0.5 (Q, R) or ~0.4-0.6 (T, M) of the drawn contour. Any ratio in [0.22, 1.35] is accepted.
   if(ratio>=OUT_LO&&ratio<=OUT_HI)continue;
   for(const k of [0.5,0.3]){const dk=Math.abs(ratio/k-1);if(dk<dev){dev=dk;coef=k}}
  }
  const expText=coef===1?fmtArea(expected)+" м²":fmtArea(expected)+" м² (или около "+fmtArea(expected*coef)+" м² с понижающим коэффициентом "+String(coef).replace(".",",")+")";
  if(dev>errThr+EPS){
   out.push({severity:"error",code:"ROOM_AREA_MISMATCH",...x.base,expectedM2:expected*coef,deviation:dev,
    message:"Площадь "+x.name+" сильно расходится с размером контура (ожидается около "+expText+"). Проверьте цифру на плане."});
  }else if(dev>AREA_WARN+EPS){
   out.push({severity:"warning",code:"ROOM_AREA_MISMATCH",...x.base,expectedM2:expected*coef,deviation:dev,
    message:"Площадь "+x.name+" заметно расходится с размером контура (ожидается около "+expText+", отклонение "+Math.round(dev*100)+"%). Сверьте цифру и контур с планом."});
  }
 }
 return out;
}

/* ---- Plan scale check (PR #7): uniform area error (all areas x2, x0.5, ...) vs. door widths ----
   ROOM_AREA_MISMATCH compares rooms with each other (median scale), so a uniform factor on ALL stated areas
   keeps every proportion and is invisible to it. Doors are an independent physical anchor: ordinary doors are
   ~0.6-1.0 m wide. Implied door width = door width in px / sqrt(median polygon px area / stated area).
   Measured on 38 real annotated plans with areas (18 Liza incl. n01/n02, 17 Maxim, n01-n10 gt):
   median implied door width 0.719 m (O) .. 0.967 m (n08); with all areas x2: 1.017 .. 1.367 m;
   with all areas x0.5: 0.509 .. 0.684 m. Thresholds 0.985 m and 0.70 m separate them.
   Guards: needs >= 2 indoor rooms with area and >= 3 doors. Atypical doors are tolerated: the "too wide"
   verdict also requires that at most 1/4 of the doors look narrow (< 0.70 m), the "too narrow" verdict that at
   most 1/4 look wide (> 0.985 m) - so a plan dominated by double/wide doors or by narrow doors is not blocked. */
const SCALE_DOOR_HI=0.985, SCALE_DOOR_LO=0.70, SCALE_MIN_DOORS=3;
function doorWidthPx(p){
 if(p.length===4){const ax=doorAxis(p);if(ax)return ax.L}
 let best=null;
 for(let k=0;k<p.length;k++){
  const a=p[k],b=p[(k+1)%p.length],ang=Math.atan2(b[1]-a[1],b[0]-a[0]),c=Math.cos(ang),sn=Math.sin(ang);
  const xs=p.map(q=>q[0]*c+q[1]*sn),ys=p.map(q=>-q[0]*sn+q[1]*c);
  const dx=Math.max(...xs)-Math.min(...xs),dy=Math.max(...ys)-Math.min(...ys);
  if(!best||dx*dy<best[0])best=[dx*dy,Math.max(dx,dy)];
 }
 return best&&best[1]>EPS?best[1]:null;
}
const fmtCm=v=>String(Math.round(v*100));
function checkPlanScale(j){
 const out=[];
 if(!j||!Array.isArray(j.shapes))return out;
 const indoor=[];
 for(const r of roomPolys(j)){
  const pa=parseRoomArea(r.desc); if(!pa||!(pa.value>0)||pa.value>AREA_MAX)continue;
  if(OUTDOOR_RE.test(r.desc))continue;
  indoor.push({scale:r.A/pa.value,stated:pa.value});
 }
 if(indoor.length<2)return out;
 const scale=medianOf(indoor.map(x=>x.scale)); // px^2 per m^2
 if(!(scale>0))return out;
 const mPerPx=1/Math.sqrt(scale);
 const doors=[];
 j.shapes.forEach((s,index)=>{
  if(!s||s.label!=="door"||!Array.isArray(s.points))return;
  let p=s.points;
  if(!p.every(q=>Array.isArray(q)&&q.length===2&&q.every(Number.isFinite)))return;
  if(s.shape_type==="rectangle"&&p.length===2){const [[a,b],[c,d]]=p;p=[[a,b],[c,b],[c,d],[a,d]]}
  else if(p.length<3)return;
  const w=doorWidthPx(p); if(!(w>0))return;
  doors.push({index,poly:p,wm:w*mPerPx});
 });
 if(doors.length<SCALE_MIN_DOORS)return out;
 const n=doors.length, wm=doors.map(d=>d.wm), med=medianOf(wm);
 const narrow=wm.filter(w=>w<SCALE_DOOR_LO).length, wide=wm.filter(w=>w>SCALE_DOOR_HI).length;
 const total=indoor.reduce((t,x)=>t+x.stated,0);
 const common={code:"PLAN_SCALE_MISMATCH",shape:doors[0].index,bbox:bboxOf(doors[0].poly),medianDoorM:med,doors:n,
  doorWidthsM:wm.map(w=>Math.round(w*1000)/1000),statedTotalM2:total};
 const tail=" Общая площадь внутренних помещений по подписям — "+fmtArea(total)+" м². Сверьте площади всех помещений с цифрами на исходном плане: пропорции между комнатами при такой ошибке остаются правильными, поэтому обычная проверка площадей её не видит.";
 if(med>SCALE_DOOR_HI+EPS&&narrow<=n/4){
  out.push({severity:"error",...common,direction:"too_wide",
   message:"Общий масштаб площадей не сходится с шириной дверей: при указанных площадях типичная дверь получается шириной около "+fmtCm(med)+" см, а обычные двери бывают примерно 60–100 см. Похоже, площади всех помещений завышены в одно и то же число раз (например, вдвое)."+tail});
 }else if(med<SCALE_DOOR_LO-EPS&&wide<=n/4){
  out.push({severity:"error",...common,direction:"too_narrow",
   message:"Общий масштаб площадей не сходится с шириной дверей: при указанных площадях типичная дверь получается шириной около "+fmtCm(med)+" см, а обычные двери бывают примерно 60–100 см. Похоже, площади всех помещений занижены в одно и то же число раз (например, вдвое)."+tail});
 }
 return out;
}

function check(j){let rep;try{rep=run(j)}catch(e){rep={issues:[{severity:"error",code:"INTERNAL",message:"Проверка не смогла обработать файл: "+e.message}]}}
 const c=classify(rep);c.issues=refineJambs(j,refineArchitectural(j,c.issues)).concat(detectMissingRooms(j),checkRoomAreas(j),checkPlanScale(j));
 c.errors=c.issues.filter(x=>x.severity==="error").length;c.warnings=c.issues.filter(x=>x.severity==="warning").length;c.review=c.issues.filter(x=>x.severity==="review").length;
 const order={error:0,warning:1,review:2};c.issues=c.issues.map((x,i)=>[x,i]).sort((a,b)=>(order[a[0].severity]-order[b[0].severity])||(a[1]-b[1])).map(x=>x[0]);
 c.status=c.errors?"error":c.warnings?"warning":c.review?"review":"ok";return c}
// Deterministic 64-bit fingerprint (two FNV-1a streams) of everything except flags.checked_by_human and imageData.
function canonical(v){
 if(v===null||typeof v!=="object"){const s=JSON.stringify(v);return s===undefined?"null":s}
 if(Array.isArray(v))return "["+v.map(canonical).join(",")+"]";
 return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",")+"}";
}
function approvalContent(j){
 if(!j||typeof j!=="object"||Array.isArray(j))return canonical(j);
 const o={};for(const k of Object.keys(j)){if(k==="imageData")continue;
  if(k==="flags"){const f=j.flags;if(f&&typeof f==="object"&&!Array.isArray(f)){const g={};for(const q of Object.keys(f))if(q!=="checked_by_human")g[q]=f[q];o.flags=g}else o.flags=f}else o[k]=j[k]}
 return canonical(o);
}
function fnv(str,seed){let h=seed>>>0;for(let i=0;i<str.length;i++){const c=str.charCodeAt(i);h^=c&255;h=Math.imul(h,16777619)>>>0;h^=c>>>8;h=Math.imul(h,16777619)>>>0}return h>>>0}
function fingerprint(j){const s=approvalContent(j);return fnv(s,0x811c9dc5).toString(16).padStart(8,"0")+fnv(s,0x01000193^0x811c9dc5).toString(16).padStart(8,"0")}

return {run,validate,doorAxis,nearest,inside,segment,check,classify,detectMissingRooms,checkRoomAreas,checkPlanScale,parseRoomArea,fingerprint,TOL,WARN_MAX};
});
