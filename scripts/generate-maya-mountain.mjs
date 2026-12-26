/** Build a drivable mountain from the bundled Chiapas elevation sample.
 * The fictional summit complex draws on Classic Maya architecture at Palenque.
 * See scripts/data/chiapas-elevation.json for terrain attribution.
 */
import * as T from 'three'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { createCanvas, Canvas, Image, ImageData, loadImage } from 'canvas'
import { readFile, writeFile } from 'node:fs/promises'

globalThis.HTMLCanvasElement ??= Canvas
globalThis.HTMLImageElement ??= Image
globalThis.ImageData ??= ImageData
globalThis.document ??= {createElement(tag){
  if(tag!=='canvas')throw new Error('Unsupported element '+tag)
  const c=createCanvas(1,1)
  c.toBlob=(cb,type='image/png')=>cb(new Blob([c.toBuffer(type)],{type}))
  return c
}}
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob){blob.arrayBuffer().then(r=>{this.result=r;this.onloadend?.()})}
}
const root='public/exampleWorlds/self_hunt_rebuild'
const meta=JSON.parse(await readFile('scripts/data/chiapas-elevation.json','utf8'))
const raw=await readFile('scripts/data/chiapas-elevation.i16')
const N=meta.width,mid=(N-1)/2,spacing=meta.pixelSizeMetres,R=mid*spacing
if(raw.length!==N*N*2)throw new Error('Invalid elevation sample')
const elevation=Array.from({length:N*N},(_,i)=>raw.readInt16LE(i*2)/10)
const V=(x,y,z)=>new T.Vector3(x,y,z),up=V(0,1,0)
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x))
function smooth(a,b,x){const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t)}
let seed=17327
function rand(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
function hash(x,z){const v=Math.sin(x*127.1+z*311.7)*43758.5453;return v-Math.floor(v)}
function noise(x,z){
  const i=Math.floor(x),j=Math.floor(z),u=smooth(0,1,x-i),v=smooth(0,1,z-j)
  return T.MathUtils.lerp(T.MathUtils.lerp(hash(i,j),hash(i+1,j),u),
    T.MathUtils.lerp(hash(i,j+1),hash(i+1,j+1),u),v)
}
function sample(x,z){
  const u=clamp(x/spacing+mid,0,N-1.00001),v=clamp(z/spacing+mid,0,N-1.00001)
  const i=Math.floor(u),j=Math.floor(v),a=u-i,b=v-j
  return T.MathUtils.lerp(T.MathUtils.lerp(elevation[j*N+i],elevation[j*N+i+1],a),
    T.MathUtils.lerp(elevation[(j+1)*N+i],elevation[(j+1)*N+i+1],a),b)
}
const summit=elevation[mid*N+mid]-340
function natural(x,z){
  const r=Math.hypot(x,z)
  if(r>=R)return -2
  let h=Math.max(0,sample(x,z)-340)
  h=T.MathUtils.lerp(summit,h,smooth(130,210,r))
  const erosion=(noise(x/72,z/72)-.5)*22+(noise(x/27,z/27)-.5)*9
  h+=erosion*smooth(155,260,r)*(1-smooth(R*.83,R,r))
  const edge=R*(.94+.05*noise(x/240,z/240))
  return T.MathUtils.lerp(h,-2,smooth(R*.28,edge,r))
}
// A three-turn contour road. Its vertical profile is limited to 9 percent.
const road=[]
function point(x,z){road.push({x,z,y:Math.max(.18,natural(x,z)),distance:0})}
function bezier(a,b,c,d,steps,includeEnd=false){
  for(let i=0;i<steps+(includeEnd?1:0);i++){
    const t=i/steps,u=1-t
    point(u*u*u*a[0]+3*u*u*t*b[0]+3*u*t*t*c[0]+t*t*t*d[0],
      u*u*u*a[1]+3*u*u*t*b[1]+3*u*t*t*c[1]+t*t*t*d[1])
  }
}
const startZ=-R
bezier([0,494-1750],[0,-1120],[-90,startZ-5],[0,startZ],60)
for(let i=0;i<=1800;i++){
  const t=i/1800,a=t*Math.PI*6,r=T.MathUtils.lerp(R,140,t)
  point(Math.sin(a)*r,-Math.cos(a)*r)
}
// Begin the connector after the final spiral sample.
road.pop()
bezier([0,-140],[22,-139],[0,-108],[0,-85],40,true)
for(let i=1;i<road.length;i++)
  road[i].distance=road[i-1].distance+Math.hypot(road[i].x-road[i-1].x,road[i].z-road[i-1].z)
const total=road.at(-1).distance,grade=.09
let heights=road.map(p=>p.y)
for(let pass=0;pass<5;pass++){
  const old=heights.slice()
  for(let i=1;i<heights.length-1;i++){
    let sum=0,count=0
    for(let j=Math.max(0,i-5);j<=Math.min(old.length-1,i+5);j++){sum+=old[j];count++}
    heights[i]=sum/count
  }
}
heights[0]=.18;heights[heights.length-1]=summit+.18
for(let i=1;i<heights.length;i++){
  const d=road[i].distance-road[i-1].distance
  heights[i]=clamp(heights[i],heights[i-1]-grade*d,heights[i-1]+grade*d)
}
heights[heights.length-1]=summit+.18
for(let i=heights.length-2;i>=0;i--){
  const d=road[i+1].distance-road[i].distance
  heights[i]=clamp(heights[i],heights[i+1]-grade*d,heights[i+1]+grade*d)
}
for(let i=0;i<road.length;i++)road[i].y=heights[i]
// Spatial index for the road cut and fill.
const bins=new Map(),cell=80
const binKey=(x,z)=>Math.floor(x/cell)+','+Math.floor(z/cell)
for(let i=0;i<road.length-1;i++){
  const p=road[i],key=binKey(p.x,p.z)
  if(!bins.has(key))bins.set(key,[])
  bins.get(key).push(i)
}
function nearestRoad(x,z){
  let best=Infinity,y=0
  const ix=Math.floor(x/cell),iz=Math.floor(z/cell)
  for(let a=-2;a<=2;a++)for(let b=-2;b<=2;b++){
    for(const i of bins.get((ix+a)+','+(iz+b))??[]){
      const p=road[i],q=road[i+1],dx=q.x-p.x,dz=q.z-p.z
      const t=clamp(((x-p.x)*dx+(z-p.z)*dz)/(dx*dx+dz*dz),0,1)
      const dist=(x-p.x-t*dx)**2+(z-p.z-t*dz)**2
      if(dist<best){best=dist;y=T.MathUtils.lerp(p.y,q.y,t)}
    }
  }
  return {distance:Math.sqrt(best),y}
}
function ground(x,z){
  const h=natural(x,z),near=nearestRoad(x,z)
  if(near.distance>110)return h
  const width=clamp(30+Math.abs(h-near.y)*.65,38,105)
  return T.MathUtils.lerp(near.y-.5,h,smooth(16,width,near.distance))
}
function texture(canvas,repeat=1){
  const t=new T.CanvasTexture(canvas);t.colorSpace=T.SRGBColorSpace
  t.wrapS=t.wrapT=T.RepeatWrapping;t.repeat.set(repeat,repeat);return t
}
function grain(base,kind){
  const c=createCanvas(512,512),g=c.getContext('2d')
  g.fillStyle=base;g.fillRect(0,0,512,512)
  for(let i=0;i<38000;i++){
    const x=rand()*512,y=rand()*512
    g.fillStyle=rand()<.5?'rgba(30,31,20,.14)':'rgba(255,244,209,.17)'
    g.fillRect(x,y,1+rand()*4,kind==='rock'?1+rand()*3:1+rand()*6)
  }
  if(kind==='rock')for(let i=0;i<100;i++){
    g.fillStyle='rgba(62,55,43,.12)'
    g.fillRect(rand()*512,rand()*512,5+rand()*30,1+rand()*2)
  }
  return c
}
const stoneMap=texture(grain('#c0b49a','rock'))
// Periodic, multiscale limestone with pores, mineral flecks and weathering.
// The same height field supplies a tangent-space normal map for glTF.
function limestoneMaps(){
  const n=512,canvas=createCanvas(n,n),ctx=canvas.getContext('2d')
  const image=ctx.createImageData(n,n),normalCanvas=createCanvas(n,n)
  const nc=normalCanvas.getContext('2d'),norm=nc.createImageData(n,n),height=new Float32Array(n*n)
  function periodic(x,y,f){
    const u=x*f/n,v=y*f/n,i=Math.floor(u),j=Math.floor(v)
    const a=smooth(0,1,u-i),b=smooth(0,1,v-j)
    const h=(dx,dy)=>hash((i+dx)%f,(j+dy)%f)
    return T.MathUtils.lerp(T.MathUtils.lerp(h(0,0),h(1,0),a),
      T.MathUtils.lerp(h(0,1),h(1,1),a),b)
  }
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const broad=periodic(x,y,4),mottle=periodic(x,y,16),fine=periodic(x,y,64)
    const speck=hash(x+230,y+74),pore=Math.max(0,(speck-.965)/.035)
    const lichen=smooth(.66,.88,broad)*smooth(.40,.75,mottle)
    const vein=Math.sin(y/n*Math.PI*16+3*broad+1.5*mottle)*.5
    const value=(broad-.5)*24+(mottle-.5)*17+(fine-.5)*12+(speck-.5)*9+vein*4-pore*30
    const k=(y*n+x)*4
    image.data.set([207+value-lichen*23,195+value-lichen*14,170+value-lichen*21,255],k)
    height[y*n+x]=fine*.20+mottle*.16+speck*.05+vein*.04-pore*.25
  }
  const H=(x,y)=>height[((y+n)%n)*n+(x+n)%n]
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const v=V((H(x-1,y)-H(x+1,y))*2,(H(x,y-1)-H(x,y+1))*2,1).normalize()
    norm.data.set([(v.x*.5+.5)*255,(v.y*.5+.5)*255,(v.z*.5+.5)*255,255],(y*n+x)*4)
  }
  ctx.putImageData(image,0,0);nc.putImageData(norm,0,0)
  const normal=new T.CanvasTexture(normalCanvas)
  normal.wrapS=normal.wrapT=T.RepeatWrapping
  return {map:texture(canvas),normalMap:normal,normalScale:new T.Vector2(.65,.65)}
}
const masonry=limestoneMaps()
const groundMap=texture(grain('#dedcc9','soil'),90)
const roadMap=texture(grain('#ad9b7c','rock'))
roadMap.repeat.set(2,1200)
const pattern=await loadImage(root+'/assets/cultures/mesoamerican-stone-pattern.png')
const pc=createCanvas(768,768);pc.getContext('2d').drawImage(pattern,0,0,768,768)
function labelMap(title,lines){
  const c=createCanvas(768,384),g=c.getContext('2d')
  g.fillStyle='#302b23';g.fillRect(0,0,768,384)
  g.strokeStyle='#bba47c';g.lineWidth=5;g.strokeRect(17,17,734,350)
  g.fillStyle='#f0d7a7';g.font='bold 43px Georgia';g.fillText(title,42,82)
  g.fillStyle='#e3d3b6';g.font='27px Georgia'
  lines.forEach((line,i)=>g.fillText(line,42,145+i*43))
  return texture(c)
}
const mats={
  terrain:new T.MeshStandardMaterial({map:groundMap,vertexColors:true,roughness:1}),
  road:new T.MeshStandardMaterial({map:roadMap,vertexColors:true,roughness:.98}),
  limestone:new T.MeshStandardMaterial({...masonry,color:0xe9d9ba,roughness:.93}),
  light:new T.MeshStandardMaterial({...masonry,color:0xffe6c1,roughness:.88}),
  shade:new T.MeshStandardMaterial({...masonry,color:0xb5ab96,roughness:.95}),
  red:new T.MeshStandardMaterial({...masonry,color:0xc57955,roughness:.92}),
  pavingA:new T.MeshStandardMaterial({...masonry,color:0xe8d8ba,roughness:.97}),
  pavingB:new T.MeshStandardMaterial({...masonry,color:0xe0d0b4,roughness:.98}),
  pavingC:new T.MeshStandardMaterial({...masonry,color:0xeadcbe,roughness:.96}),
  ceramic:new T.MeshStandardMaterial({...masonry,color:0xb75f40,roughness:.86}),
  pigment:new T.MeshStandardMaterial({...masonry,color:0x983f2c,roughness:.92}),
  jade:new T.MeshStandardMaterial({color:0x39765d,roughness:.43,metalness:.05}),
  darkStone:new T.MeshStandardMaterial({...masonry,color:0x514b42,roughness:.84}),
  labelStela:new T.MeshStandardMaterial({map:labelMap('Stone monuments',[
    'Maya stelae could commemorate rulers',
    'and important events. These carved',
    'figures are original interpretations.']),roughness:.85}),
  labelVessel:new T.MeshStandardMaterial({map:labelMap('Ceramic censers',[
    'Incense burners held burning resin',
    'in Maya ceremonial settings.',
    'These vessels are interpretive designs.']),roughness:.85}),
  labelCourt:new T.MeshStandardMaterial({map:labelMap('The ballcourt',[
    'Ballcourts were important spaces',
    'in many Mesoamerican cities.',
    'This court is a fictional example.']),roughness:.85}),
  pattern:new T.MeshStandardMaterial({map:texture(pc),roughness:.88}),
  foliage:new T.MeshStandardMaterial({vertexColors:true,flatShading:true,roughness:1}),
  bark:new T.MeshStandardMaterial({color:0x68513a,roughness:1}),
}
async function exportScene(id,scene){
  const bounds=new T.Box3().setFromObject(scene),center=bounds.getCenter(new T.Vector3())
  const size=bounds.getSize(new T.Vector3()),zUp=size.z>=size.x&&size.z>=size.y
  scene.traverse(o=>{
    if(!o.isMesh)return
    o.geometry.translate(-center.x,-center.y,-center.z)
    if(zUp)o.geometry.rotateX(Math.PI/2)
  })
  const bytes=await new GLTFExporter().parseAsync(scene,{binary:true})
  const file='assets/meso-'+id+'.glb'
  await writeFile(root+'/'+file,Buffer.from(bytes))
  return {file,center:center.toArray(),size:Math.max(...size.toArray()),zUp}
}
function gridGeometry(pos,uv,colors,indices){
  const g=new T.BufferGeometry()
  g.setIndex(indices);g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  if(colors)g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  g.computeVertexNormals();return g
}
function terrainScene(){
  const p=[],uv=[],col=[],idx=[]
  const forest=new T.Color(0x52753c),high=new T.Color(0x78844c),rock=new T.Color(0xa1977d)
  const hs=[]
  for(let j=0;j<N;j++)for(let i=0;i<N;i++)
    hs.push(ground((i-mid)*spacing,(j-mid)*spacing))
  for(let j=0;j<N;j++)for(let i=0;i<N;i++){
    const x=(i-mid)*spacing,z=(j-mid)*spacing,y=hs[j*N+i]
    const dx=(hs[j*N+Math.min(N-1,i+1)]-hs[j*N+Math.max(0,i-1)])/(2*spacing)
    const dz=(hs[Math.min(N-1,j+1)*N+i]-hs[Math.max(0,j-1)*N+i])/(2*spacing)
    const slope=Math.hypot(dx,dz),c=forest.clone().lerp(high,noise(x/95,z/95)*.7)
    c.lerp(rock,clamp(smooth(.65,1.35,slope)*(.55+.35*noise(x/24,z/24))+noise(x/42,z/42)*.08,0,1))
    const strata=.5+.5*Math.sin(y*.46+noise(x/35,z/35)*4)
    c.multiplyScalar(.75+noise(x/32,z/32)*.26+noise(x/12,z/12)*.10+strata*smooth(.8,1.6,slope)*.10)
    p.push(x,y,z);uv.push(i/(N-1),j/(N-1));col.push(c.r,c.g,c.b)
    if(i&&j){const k=j*N+i;idx.push(k-N-1,k-1,k,k-N-1,k,k-N)}
  }
  const scene=new T.Scene()
  scene.add(new T.Mesh(gridGeometry(p,uv,col,idx),mats.terrain))
  return scene
}
function roadScene(){
  const p=[],uv=[],col=[],idx=[],base=new T.Color(0xd0b992),edge=new T.Color(0xa28c69)
  const offsets=[-8,-6.5,-5.7,0,5.7,6.5,8]
  for(let i=0;i<road.length;i++){
    const a=road[Math.max(0,i-1)],b=road[Math.min(road.length-1,i+1)]
    const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz),sx=-dz/len,sz=dx/len
    const q=road[i]
    for(let j=0;j<offsets.length;j++){
      const d=offsets[j],c=base.clone().lerp(edge,Math.abs(d)>6?.9:.05)
      c.multiplyScalar(.92+hash(i,j)*.12)
      p.push(q.x+sx*d,q.y+.12-Math.max(0,Math.abs(d)-6)*.035,q.z+sz*d)
      uv.push(j/(offsets.length-1),q.distance/total)
      col.push(c.r,c.g,c.b)
      if(i&&j){const k=i*offsets.length+j;idx.push(k-offsets.length-1,k-offsets.length,k,k-offsets.length-1,k,k-1)}
    }
  }
  const scene=new T.Scene()
  scene.add(new T.Mesh(gridGeometry(p,uv,col,idx),mats.road));return scene
}
const stelaPositions=[-28,28].flatMap(x=>[-33,-15,3].map(z=>[x,z]))
const vesselPositions=[-18,18].flatMap(x=>[-46,-35].map(z=>[x,z]))
const seatedPositions=[[-13,6],[13,6]]
const labelPositions=[[-13,-28,'labelStela'],[13,-28,'labelVessel'],[-23,-53,'labelCourt']]
function complexScene(){
  const parts=new Map()
  function add(key,g,x,y,z){
    g.translate(x,y,z)
    if(g.index)g=g.toNonIndexed()
    for(const a of Object.keys(g.attributes))if(!['position','normal','uv'].includes(a))g.deleteAttribute(a)
    if(!g.getAttribute('uv'))g.setAttribute('uv',new T.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count*2),2))
    // World-space projection keeps stone grain at a consistent scale on each course.
    if(key!=='pattern'&&!key.startsWith('label')){
      const p=g.getAttribute('position'),n=g.getAttribute('normal'),uv=g.getAttribute('uv')
      for(let i=0;i<p.count;i++){
        const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
        const nx=Math.abs(n.getX(i)),ny=Math.abs(n.getY(i)),nz=Math.abs(n.getZ(i))
        if(ny>=nx&&ny>=nz)uv.setXY(i,x/3.6,z/3.6)
        else if(nx>=nz)uv.setXY(i,z/3.6,y/3.6)
        else uv.setXY(i,x/3.6,y/3.6)
      }
    }
    if(!parts.has(key))parts.set(key,[])
    parts.get(key).push(g)
  }
  function box(x,y,z,w,h,d,key='limestone'){add(key,new T.BoxGeometry(w,h,d),x,y,z)}
  function oval(x,y,z,rx,ry,rz,key){
    const g=new T.SphereGeometry(1,14,10)
    g.scale(rx,ry,rz);add(key,g,x,y,z)
  }
  function rod(a,b,r,key){
    const start=V(...a),end=V(...b),delta=end.clone().sub(start)
    const g=new T.CylinderGeometry(r*.88,r,delta.length(),9)
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(up,delta.normalize()))
    const p=start.add(end).multiplyScalar(.5);add(key,g,p.x,p.y,p.z)
  }
  function ring(x,y,z,r,t,key,front=false){
    const g=new T.TorusGeometry(r,t,7,24)
    if(!front)g.rotateX(Math.PI/2)
    add(key,g,x,y,z)
  }
  function stoneKey(){const t=rand();return t<.16?'shade':t<.39?'light':'limestone'}
  // A low limestone terrace, with individually laid paving.
  box(0,.01,0,176,.38,176,'shade')
  for(let j=0;j<44;j++){
    const z=-86+4*j
    let x=-86
    while(x<85.8){
      const w=Math.min(3.0+rand()*2.5,86-x)
      if(w<.18)break
      const tone=rand()
      box(x+w/2,.235,z,w-.045,.12,3.94,tone<.25?'pavingB':tone<.65?'pavingA':'pavingC');x+=w
    }
  }
  // Retaining courses and projecting moldings around a stepped platform.
  function platform(x,z,w,d,levels,levelHeight,shrink,decorated=false){
    for(let k=0;k<levels;k++){
      const W=w-k*shrink*2,D=d-k*shrink*2,y=.30+k*levelHeight
      box(x,y+levelHeight/2,z,W,levelHeight,D,'limestone')
      box(x,y+.13,z,W+.36,.26,D+.36,'shade')
      box(x,y+levelHeight-.15,z,W+.6,.30,D+.6,'light')
      for(const s of [-1,1]){
        const courses=Math.max(2,Math.round(levelHeight/.85)),ch=(levelHeight-.55)/courses
        for(let row=0;row<courses;row++){
          const cy=y+.26+(row+.5)*ch
          for(let u=-W/2;u<W/2-.1;){
            const bw=Math.min(1.3+rand()*1.1,W/2-u)
            box(x+u+bw/2,cy,z+s*(D/2+.025),bw-.045,ch-.045,.10,stoneKey());u+=bw
          }
          for(let v=-D/2;v<D/2-.1;){
            const bw=Math.min(1.3+rand()*1.1,D/2-v)
            box(x+s*(W/2+.025),cy,z+v+bw/2,.10,ch-.045,bw-.045,stoneKey());v+=bw
          }
        }
      }
      if(decorated&&[0,2,5,6].includes(k)){
        // Framed remnants of painted stucco along the front of the terraces.
        const face=z-D/2-.16,cy=y+levelHeight*.51
        for(const s of [-1,1]){
          const available=W/2-7.5,n=Math.max(1,Math.floor(available/4.5))
          for(let j=0;j<n;j++){
            if((j+2*k+(s>0?1:0))%4===0)continue
            const xx=x+s*(7.1+available*(j+.5)/n),pw=Math.min(3.4,available/n-.45)
            if(pw<.8)continue
            box(xx,cy,face,pw,levelHeight*.48,.18,'red')
            box(xx,cy-levelHeight*.24,face-.04,pw+.20,.14,.24,'light')
            box(xx,cy+levelHeight*.24,face-.04,pw+.20,.14,.24,'light')
            for(const e of [-1,1])box(xx+e*pw/2,cy,face-.04,.13,levelHeight*.48,.24,'light')
            if((j+k)%2===0)fret(xx,cy,face-.17,pw*.88,levelHeight*.32)
            else for(const offset of [-.25,0,.25]){
              const diamond=new T.BoxGeometry(.37,.37,.13)
              diamond.rotateZ(Math.PI/4)
              add('light',diamond,xx+offset*pw,cy,face-.19)
            }
          }
        }
      }
    }
    return .30+levels*levelHeight
  }
  // Rectilinear stepped-fret relief, built from cut stone strips.
  function fret(x,y,z,w,h,sign=-1){
    const t=h*.11,depth=.17
    box(x,y-h/2,z,w,t,depth,'light');box(x,y+h/2,z,w,t,depth,'light')
    for(let n=0;n<3;n++){
      const cx=x-w/2+w*(n+.5)/3,sw=w/3*.80
      const points=[[-.5,-.35],[-.5,.25],[.10,.25],[.10,-.02],[.48,-.02],[.48,.35]]
      for(let j=1;j<points.length;j++){
        const [ax,ay]=points[j-1],[bx,by]=points[j]
        box(cx+(ax+bx)*sw/2,y+(ay+by)*h/2,z+sign*.05,
          Math.abs(bx-ax)*sw+t,Math.abs(by-ay)*h+t,depth,'light')
      }
    }
  }
  function sanctuary(x,z,y,w,d,h,comb){
    // Two parallel vaulted chambers with a central dividing wall and doorways.
    const wall=1.0,door=w*.24
    box(x-w/2+wall/2,y+h/2,z,wall,h,d)
    box(x+w/2-wall/2,y+h/2,z,wall,h,d)
    box(x,y+h/2,z+d/2-wall/2,w,h,wall)
    for(const zz of [z-d/2+wall/2,z]){
      const ww=(w-door)/2
      box(x-(door+ww)/2,y+h/2,zz,ww,h,wall)
      box(x+(door+ww)/2,y+h/2,zz,ww,h,wall)
      box(x,y+h-.45,zz,door,.9,wall,'light')
    }
    box(x,y+.10,z,w,.20,d,'shade')
    // Narrow surviving bands of red stucco below the cornice.
    for(const s of [-1,1]){
      box(x,y+h-.42,z+s*(d/2+.035),w,.22,.11,'red')
      box(x+s*(w/2+.035),y+h-.42,z,.11,.22,d,'red')
      box(x+s*(w/2+.06),y+.40,z,.14,.18,d,'light')
      // Recessed side panels and their projecting frames.
      for(const zz of [z-d*.26,z+d*.26]){
        const xx=x+s*(w/2+.07)
        box(xx,y+h*.54,zz,.12,h*.43,d*.30,'pattern')
        for(const sy of [-1,1])
          box(xx+s*.04,y+h*.54+sy*h*.215,zz,.19,.15,d*.32,'light')
        for(const sz of [-1,1])
          box(xx+s*.04,y+h*.54,zz+sz*d*.15,.19,h*.43,.14,'light')
      }
    }
    // Corbel courses narrow the span towards the vault crown.
    for(let k=0;k<5;k++){
      const yy=y+h+k*.36,depth=d+.25-k*(d-.7)/5
      box(x,yy+.18,z,w+.45,.36,depth,'light')
    }
    const roof=y+h+1.8
    box(x,roof+.10,z,w+.9,.25,d+.55,'shade')
    // Patterned relief panels are framed with modeled masonry.
    for(const xx of [x-w*.34,x+w*.34]){
      const pw=w*.25,ph=h*.42,py=y+h*.66,pz=z-d/2-.12
      box(xx,py,pz,pw,ph,.14,'pattern')
      box(xx,py-ph/2,pz-.04,pw+.25,.16,.22,'light')
      box(xx,py+ph/2,pz-.04,pw+.25,.16,.22,'light')
      for(const s of [-1,1])box(xx+s*pw/2,py,pz-.04,.16,ph,.22,'light')
    }
    fret(x,y+h+.42,z-d/2-.25,w*.78,.60)
    if(comb){
      const cw=w*.78,base=roof+.25,ch=comb
      box(x,base+.25,z+.15,cw+.7,.5,1.7,'shade')
      // Openings and stepped shoulders keep the roof comb light and pierced.
      const posts=5
      for(let i=0;i<posts;i++){
        const xx=x-cw/2+i*cw/(posts-1)
        const hh=ch*(.76+.24*Math.sin(i/(posts-1)*Math.PI))
        box(xx,base+.5+hh/2,z+.15,.72,hh,1.05,'limestone')
        box(xx,base+.5+hh-.12,z+.15,1.05,.24,1.3,'light')
      }
      for(let i=0;i<posts-1;i++){
        const xx=x-cw/2+(i+.5)*cw/(posts-1)
        const span=cw/(posts-1)
        for(let k=0;k<3;k++){
          const yy=base+ch*.67+k*.33
          box(xx,yy,z+.15,span-.45+k*.13,.34,1.05,'light')
        }
        for(let k=0;k<3;k++){
          const hh=ch*(.18-k*.045)
          box(xx,base+ch*.67+1.0+k*hh,z+.15,span*(.88-k*.20),hh,1.0,'limestone')
        }
        fret(xx,base+ch*.86,z-.43,span-.25,.46)
      }
    }
    return roof
  }
  function stairs(x,zStart,zEnd,base,top,width,count){
    const step=(zEnd-zStart)/count,rise=(top-base)/count
    for(let i=0;i<count;i++){
      const h=(i+1)*rise
      box(x,base+h/2,zStart+(i+.5)*step,width,h,Math.abs(step)+.035,
        i%5===0?'light':'limestone')
    }
    for(const s of [-1,1])for(let i=0;i<count;i++){
      const h=(i+1)*rise+.22
      box(x+s*(width/2+.38),base+h/2,zStart+(i+.5)*step,.72,h,Math.abs(step)+.04,'shade')
    }
  }
  const mainTop=platform(0,47,70,70,7,3.1,3,true)
  stairs(0,-3,30,.30,mainTop,11,48)
  sanctuary(0,47,mainTop,19,10.5,5.4,6.1)
  for(const x of [-57,57]){
    const top=platform(x,-7,31,34,4,1.7,1.8)
    stairs(x,-33,-17,.30,top,6.2,20)
    sanctuary(x,-7,top,13,7.5,4.0,2.7)
  }
  // Ballcourt, low parallel banks and a clear playing alley.
  for(const x of [-9,9]){
    box(x,1.0,-61,5,1.4,38,'shade')
    box(x,1.78,-61,5.5,.22,38.5,'light')
    box(x+Math.sign(x)*.8,2.2,-61,2.4,.8,37,'limestone')
  }
  box(0,.35,-61,13,.10,38,'light')
  // Freestanding carved monuments. Figures are original relief studies,
  // with textile bands and ear ornaments, without invented inscriptions.
  function stela(x,z,variant){
    box(x,.49,z,3.8,.38,1.9,'shade')
    box(x,.75,z,3.35,.20,1.58,'light')
    const outline=new T.Shape()
    outline.moveTo(-1.36,0);outline.lineTo(1.36,0);outline.lineTo(1.36,4.30)
    outline.quadraticCurveTo(1.34,4.92,0,5.08)
    outline.quadraticCurveTo(-1.34,4.92,-1.36,4.30);outline.closePath()
    const slab=new T.ExtrudeGeometry(outline,{depth:.65,bevelEnabled:true,
      bevelThickness:.07,bevelSize:.06,bevelSegments:2,steps:1,curveSegments:12})
    add('limestone',slab,x,.85,z-.30)
    const face=z-.40
    for(const s of [-1,1]){
      box(x+s*1.17,3.02,face,.12,3.95,.14,'light')
      box(x+s*1.04,3.02,face-.015,.035,3.95,.12,'pigment')
    }
    box(x,1.22,face-.02,2.18,.20,.18,'red')
    // Garment, belt, legs and feet.
    oval(x,2.75,face-.10,.54,.72,.24,'red')
    box(x,2.34,face-.26,.92,.17,.22,'light')
    for(let i=-2;i<=2;i++)box(x+i*.17,2.02,face-.18,.12,.52,.13,i%2?'light':'red')
    for(const s of [-1,1]){
      rod([x+s*.24,1.92,face-.14],[x+s*.30,1.48,face-.19],.13,'limestone')
      oval(x+s*.30,1.42,face-.25,.20,.10,.26,'light')
      const hy=variant%3===1&&s===1?2.36:2.94
      rod([x+s*.43,3.13,face-.13],[x+s*.66,2.72,face-.22],.15,'limestone')
      rod([x+s*.66,2.72,face-.22],[x+s*.20,hy,face-.40],.13,'limestone')
      oval(x+s*.18,hy,face-.43,.15,.13,.12,'light')
    }
    oval(x,3.59,face-.20,.35,.45,.25,'limestone')
    oval(x,3.54,face-.43,.085,.19,.14,'limestone')
    oval(x,3.39,face-.40,.16,.048,.075,'shade')
    for(const s of [-1,1]){
      oval(x+s*.15,3.68,face-.41,.10,.028,.045,'shade')
      oval(x+s*.15,3.75,face-.40,.13,.048,.060,'light')
      oval(x+s*.22,3.53,face-.38,.11,.08,.07,'limestone')
      oval(x+s*.36,3.54,face-.23,.11,.16,.11,'limestone')
      ring(x+s*.43,3.43,face-.25,.12,.044,'jade',true)
    }
    box(x,3.19,face-.29,.59,.12,.16,'red')
    for(let i=-2;i<=2;i++)oval(x+i*.11,3.16,face-.38,.06,.085,.05,'jade')
    box(x,3.99,face-.24,.86,.20,.27,'red')
    const feathers=variant%2?3:2
    for(let i=-feathers;i<=feathers;i++){
      const a=i*.19,g=new T.SphereGeometry(1,10,8)
      g.scale(.11,.52-Math.abs(i)*.045,.13);g.rotateZ(-a)
      add(i%2?'light':'red',g,x+i*.16,4.38-Math.abs(i)*.055,face-.18)
      rod([x+i*.16,4.17,face-.29],[x+i*.22,4.64-Math.abs(i)*.055,face-.28],.022,'light')
    }
    for(let i=-3;i<=3;i++)oval(x+i*.13,3.10-Math.cos(i*.38)*.13,face-.36,.065,.075,.065,'jade')
    // Narrow incised bands continue around the reverse of each monument.
    for(let i=0;i<5;i++){
      const yy=1.48+i*.79
      box(x,yy,z+.39,2.1,.07,.09,'shade')
      for(const s of [-1,1])box(x+s*.91,yy+.28,z+.39,.08,.48,.09,'light')
    }
  }
  stelaPositions.forEach(([x,z],i)=>stela(x,z,i))
  // Ceramic incense vessels on low display plinths.
  for(const [x,z] of vesselPositions){
    box(x,.48,z,1.95,.32,1.95,'shade')
    box(x,.71,z,2.10,.18,2.10,'light')
    const profile=[[.31,0],[.37,.07],[.32,.17],[.48,.29],[.57,.53],
      [.56,.69],[.45,.78],[.51,.83],[.51,.92],[.42,.92],[.40,.82],[.43,.68],[.40,.42],[.25,.25],[0,.25]]
    const g=new T.LatheGeometry(profile.map(([r,y])=>new T.Vector2(r,y)),32)
    add('ceramic',g,x,.81,z)
    for(const [r,y] of [[.35,.12],[.54,.50],[.51,.88]])ring(x,.81+y,z,r,.032,'light')
    for(const s of [-1,1]){
      ring(x+s*.57,1.35,z,.18,.065,'red',true)
      oval(x+s*.51,1.30,z-.09,.10,.13,.10,'light')
    }
    for(let i=0;i<16;i++){
      const a=i*Math.PI*2/16
      oval(x+Math.sin(a)*.56,1.48,z+Math.cos(a)*.56,.055,.095,.055,'pigment')
    }
  }
  // Seated stone figures beside the main stair.
  for(const [x,z] of seatedPositions){
    box(x,.52,z,3.0,.44,2.55,'shade')
    box(x,.83,z,2.78,.22,2.32,'light')
    box(x,1.30,z+.30,1.72,.80,1.35,'limestone')
    oval(x,2.20,z+.08,.65,.85,.39,'limestone')
    oval(x,3.14,z-.05,.43,.54,.39,'limestone')
    oval(x,3.12,z-.42,.11,.18,.16,'light')
    for(const s of [-1,1]){
      oval(x+s*.18,3.24,z-.38,.11,.046,.048,'darkStone')
      ring(x+s*.48,3.05,z-.15,.19,.064,'light',true)
      rod([x+s*.48,2.54,z],[x+s*.70,2.02,z-.30],.18,'limestone')
      rod([x+s*.70,2.02,z-.30],[x+s*.42,1.87,z-.75],.16,'limestone')
      oval(x+s*.39,1.87,z-.79,.18,.13,.16,'light')
      oval(x+s*.40,1.56,z-.46,.36,.33,.51,'limestone')
      oval(x+s*.40,1.06,z-.74,.25,.16,.41,'light')
    }
    box(x,2.57,z-.26,.83,.14,.21,'red')
    box(x,3.57,z-.04,1.01,.22,.82,'red')
    for(let i=-2;i<=2;i++){
      const g=new T.SphereGeometry(1,12,8)
      g.scale(.13,.41-Math.abs(i)*.04,.17);g.rotateZ(-i*.19)
      add(i%2?'light':'limestone',g,x+i*.20,3.87-Math.abs(i)*.035,z)
    }
  }
  for(const [x,z,key] of labelPositions){
    box(x,.49,z,2.05,.38,1.12,'shade')
    box(x,1.05,z,.63,.88,.62,'limestone')
    box(x,1.57,z,2.15,1.02,.30,'shade')
    box(x,1.57,z-.17,1.96,.89,.06,key)
  }
  const scene=new T.Scene()
  for(const [key,gs] of parts)
    scene.add(new T.Mesh(mergeVertices(mergeGeometries(gs,false)),mats[key]))
  return scene
}
function forestTile(x0,z0,x1,z1){
  const gs=[]
  function part(g,p,s,color,angle=0){
    const q=new T.Quaternion().setFromAxisAngle(up,angle)
    g.applyMatrix4(new T.Matrix4().compose(p,q,s))
    if(g.index)g=g.toNonIndexed()
    for(const a of Object.keys(g.attributes))if(!['position','normal','uv'].includes(a))g.deleteAttribute(a)
    if(!g.getAttribute('uv'))g.setAttribute('uv',new T.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count*2),2))
    const n=g.getAttribute('position').count,c=new T.Color(color),colors=[]
    for(let i=0;i<n;i++)colors.push(c.r,c.g,c.b)
    g.setAttribute('color',new T.Float32BufferAttribute(colors,3));gs.push(g)
  }
  const greens=[0x476c37,0x537b40,0x608145,0x385d35,0x69864b]
  // Jittered canopy patches leave the road and the summit clear.
  for(let z=z0+7;z<z1;z+=14)for(let x=x0+7;x<x1;x+=14){
    const xx=x+(rand()-.5)*11,zz=z+(rand()-.5)*11,r=Math.hypot(xx,zz)
    if(r>R*.96 || r<155 || rand()<.15 || nearestRoad(xx,zz).distance<23)continue
    const y=ground(xx,zz)
    if(y<.3)continue
    const slope=Math.hypot(ground(xx+4,zz)-ground(xx-4,zz),ground(xx,zz+4)-ground(xx,zz-4))/8
    if(slope>1.55)continue
    const h=8+rand()*9,spread=5+rand()*4
    part(new T.CylinderGeometry(.28,.65,h*.76,5),V(xx,y+h*.35-1,zz),V(1,1,1),0x6b5138)
    const color=greens[Math.floor(rand()*greens.length)]
    part(new T.IcosahedronGeometry(1,1),V(xx,y+h*.86,zz),V(spread,h*.28,spread*.83),color,rand()*6.28)
    for(let k=0;k<3;k++){
      const a=k*2.094+rand()*.5
      part(new T.IcosahedronGeometry(1,0),
        V(xx+Math.cos(a)*spread*.58,y+h*(.68+rand()*.14),zz+Math.sin(a)*spread*.58),
        V(spread*.68,h*.23,spread*.65),greens[Math.floor(rand()*greens.length)],a)
    }
  }
  if(!gs.length)return null
  const scene=new T.Scene()
  const merged=mergeGeometries(gs,false)
  merged.deleteAttribute('normal');merged.deleteAttribute('uv')
  const indexed=mergeVertices(merged)
  indexed.computeVertexNormals()
  scene.add(new T.Mesh(indexed,mats.foliage))
  return scene
}

const models={}
models.terrain=await exportScene('terrain',terrainScene())
models.road=await exportScene('road',roadScene())
models.complex=await exportScene('complex',complexScene())
for(let j=0;j<4;j++)for(let i=0;i<4;i++){
  const x0=-R+i*(2*R/4),z0=-R+j*(2*R/4)
  const scene=forestTile(x0,z0,x0+R/2,z0+R/2)
  if(scene)models['forest-'+i+'-'+j]=await exportScene('forest-'+i+'-'+j,scene)
}

const worldFile=root+'/world.json'
let text=await readFile(worldFile,'utf8')
text=text.replace(/^    \{\n      "id": "maya-mountain-[^"]+",[\s\S]*?^    \},?\n/gm,'')
text=text.replace(/,\n  \],\n  "scripts":/,'\n  ],\n  "scripts":')
text=text.replace(/^    "maya-mountain-[^"]+": \{"type":"model","path":"assets\/meso-[^"]+"\},\n/gm,'')
const world=JSON.parse(text),assets={},entities=[],origin=V(45,0,1750)
for(const [id,m] of Object.entries(models)){
  const aid='maya-mountain-'+id
  if(world.assets[aid])throw new Error('Asset collision '+aid)
  assets[aid]={type:'model',path:m.file}
  const p=V(...m.center).add(origin)
  if(id==='complex')p.y+=summit
  const collidable=id==='terrain'||id==='road'
  entities.push({
    id:'maya-mountain-'+id,name:id==='terrain'?'Chiapas mountain • terrain':
      id==='road'?'Mountain access road':id==='complex'?'Maya summit complex':'Mountain forest • '+id,
    bodyType:'static',position:p.toArray(),shape:collidable?{type:'trimesh',model:aid}:
      {type:'box',width:.01,height:.01,depth:.01},
    ...(!collidable?{model:aid,colliderEnabled:false}:{}),
    modelScale:Array(3).fill(m.size),...(m.zUp?{modelRotation:[-Math.PI/2,0,0]}:{})
  })
}
function collider(id,x,y,z,w,h,d,rotation=[0,0,0]){
  entities.push({id:'maya-mountain-proxy-'+id,name:'Summit • '+id+' collision',
    bodyType:'static',visible:false,shape:{type:'box',width:w,height:h,depth:d},
    position:[origin.x+x,summit+y,origin.z+z],rotation})
}
collider('terrace',0,.12,0,176,.36,176)
function platformProxy(id,x,z,w,d,levels,h,shrink){
  for(let k=0;k<levels;k++)
    collider(id+'-tier-'+k,x,.30+(k+.5)*h,z,w-2*k*shrink,h,d-2*k*shrink)
}
platformProxy('main',0,47,70,70,7,3.1,3)
for(const x of [-57,57])platformProxy('side-'+x,x,-7,31,34,4,1.7,1.8)
function ramp(id,x,z1,z2,y1,y2,width){
  const a=V(x,y1,z1),b=V(x,y2,z2),delta=b.clone().sub(a)
  const q=new T.Quaternion().setFromUnitVectors(V(0,0,1),delta.clone().normalize())
  const n=up.clone().applyQuaternion(q),p=a.clone().addScaledVector(delta,.5).addScaledVector(n,-.12)
  const e=new T.Euler().setFromQuaternion(q)
  collider(id,p.x,p.y,p.z,width,.24,delta.length(),[e.x,e.y,e.z])
}
ramp('main-stair',0,-3,30,.30,.30+7*3.1,11)
for(const x of [-57,57])ramp('side-stair-'+x,x,-33,-17,.30,.30+4*1.7,6.2)
function room(id,x,z,y,w,d,h){
  collider(id+'-back',x,y+h/2,z+d/2-.5,w,h,1)
  for(const s of [-1,1]){
    collider(id+'-side-'+s,x+s*(w/2-.5),y+h/2,z,1,h,d)
    const door=w*.24,ww=(w-door)/2
    collider(id+'-front-'+s,x+s*(door+ww)/2,y+h/2,z-d/2+.5,ww,h,1)
  }
}
room('main-room',0,47,.30+7*3.1,19,10.5,5.4)
for(const x of [-57,57])room('side-room-'+x,x,-7,.30+4*1.7,13,7.5,4)
for(const x of [-9,9])collider('ballcourt-'+x,x,1,-61,5,1.5,38)
for(const [i,[x,z]] of stelaPositions.entries()){
  collider('stela-base-'+i,x,.60,z,3.8,.60,1.9)
  collider('stela-'+i,x,3.25,z,2.72,4.9,.75)
}
for(const [i,[x,z]] of vesselPositions.entries())
  collider('vessel-'+i,x,1.26,z,2.1,1.58,2.1)
for(const [i,[x,z]] of seatedPositions.entries())
  collider('seated-figure-'+i,x,2.35,z,2.9,3.5,2.5)
for(const [i,[x,z]] of labelPositions.entries())
  collider('label-'+i,x,1.1,z,2.15,1.8,1.12)
const assetMarker='  "assets": {'
if(!text.includes(assetMarker))throw new Error('Missing assets')
const lines=Object.entries(assets).map(([id,a])=>'    "'+id+'": '+JSON.stringify(a)+',').join('\n')
text=text.replace(assetMarker,assetMarker+'\n'+lines)
const marker='\n  ],\n  "scripts":'
if(!text.includes(marker))throw new Error('Missing entities end')
const body=entities.map(e=>'    '+JSON.stringify(e,null,2).replaceAll('\n','\n    ')).join(',\n')
text=text.replace(marker,',\n'+body+marker)
JSON.parse(text)
await writeFile(worldFile,text)
const stats={source:meta.centerLatitude+','+meta.centerLongitude,radius:R,summit,
  roadLength:total,maxGrade:Math.max(...road.slice(1).map((p,i)=>Math.abs(p.y-road[i].y)/(p.distance-road[i].distance))),
  entities:entities.length,models:Object.keys(models).length}
await writeFile('scripts/data/chiapas-mountain-build.json',JSON.stringify(stats,null,2)+'\n')
console.log(stats)
