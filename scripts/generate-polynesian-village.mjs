/** Original Society Islands-inspired village and marae for Self Hunt Rebuild.
 * Run from the repository root. Sacred forms are kept architectural and restrained.
 */
import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { createCanvas, Canvas, Image, ImageData, loadImage } from 'canvas'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

globalThis.HTMLCanvasElement ??= Canvas
globalThis.HTMLImageElement ??= Image
globalThis.ImageData ??= ImageData
globalThis.document ??= {createElement(tag) {
  if(tag!=='canvas') throw new Error('Unsupported element '+tag)
  const c=createCanvas(1,1)
  c.toBlob=(cb,type='image/png')=>cb(new Blob([c.toBuffer(type)],{type}))
  return c
}}
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(r=>{this.result=r;this.onloadend?.()}) }
}
const root='public/exampleWorlds/self_hunt_rebuild'
let seed=87321
function random() { seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296 }
const V=(x,y,z)=>new T.Vector3(x,y,z), up=V(0,1,0)
function texture(canvas,repeat=[1,1]) {
  const t=new T.CanvasTexture(canvas)
  t.colorSpace=T.SRGBColorSpace;t.wrapS=t.wrapT=T.RepeatWrapping;t.repeat.set(...repeat)
  return t
}
function grain(base,kind) {
  const c=createCanvas(512,512),g=c.getContext('2d')
  g.fillStyle=base;g.fillRect(0,0,512,512)
  const count=kind==='stone'?26000:18000
  for(let i=0;i<count;i++){
    const x=random()*512,y=random()*512
    g.strokeStyle=random()<.5?'rgba(31,20,10,.18)':'rgba(255,230,167,.18)'
    g.lineWidth=kind==='stone'?1+random()*2:.5+random()
    g.beginPath();g.moveTo(x,y)
    if(kind==='thatch')g.lineTo(x+(random()-.5)*8,y+5+random()*32)
    else if(kind==='wood')g.lineTo(x+2+random()*24,y+(random()-.5)*3)
    else g.lineTo(x+random()*3,y+random()*3)
    g.stroke()
  }
  if(kind==='thatch')for(let y=0;y<512;y+=64){
    g.fillStyle='rgba(65,40,16,.22)';g.fillRect(0,y,512,3)
    g.fillStyle='rgba(255,224,153,.22)';g.fillRect(0,y+3,512,2)
  }
  return c
}
const pattern=await loadImage(root+'/assets/cultures/polynesian-pattern.png')
const pc=createCanvas(512,512);pc.getContext('2d').drawImage(pattern,0,0,512,512)
const mats={}
function material(key,color,opts={}) {
  mats[key]=new T.MeshStandardMaterial({color,roughness:.88,side:T.DoubleSide,...opts})
}
material('thatch',0xffffff,{map:texture(grain('#b18a4d','thatch'),[5,1])})
material('wood',0xffffff,{map:texture(grain('#73472c','wood'))})
material('stone',0xffffff,{map:texture(grain('#53524b','stone'))})
material('stoneLight',0xffffff,{map:texture(grain('#77746a','stone'))})
material('paving',0xffffff,{map:texture(grain('#aaa18a','stone'))})
material('paver',0xffffff,{map:texture(grain('#9e9682','stone'))})
material('pattern',0xffffff,{map:texture(pc)})
material('rope',0xc6a76c)
material('reed',0x99713e)
material('leaf',0x407747)
material('leafLight',0x669149)
material('leafDark',0x28543a)
material('soil',0x554331)
function waterTexture(){
  const c=createCanvas(512,512),g=c.getContext('2d')
  g.fillStyle='#387d80';g.fillRect(0,0,512,512)
  for(let i=0;i<3300;i++){
    const x=random()*512,y=random()*512
    g.strokeStyle=i%3?'rgba(130,192,177,.19)':'rgba(24,78,87,.22)'
    g.lineWidth=.6+random()*1.4
    g.beginPath();g.moveTo(x,y)
    g.quadraticCurveTo(x+7,y-1.6,x+12+random()*21,y);g.stroke()
  }
  return c
}
material('water',0xffffff,{map:texture(waterTexture()),roughness:.28})
material('flower',0xc65b35)
function meadowTexture(){
  const c=createCanvas(1024,1024),g=c.getContext('2d')
  g.fillStyle='#677e43';g.fillRect(0,0,1024,1024)
  for(let i=0;i<110000;i++){
    const x=random()*1024,y=random()*1024
    g.strokeStyle=['#80924e','#526e39','#738b45','#a3a45d'][i%4]
    g.globalAlpha=.30+random()*.35;g.lineWidth=.6+random()*1.7
    g.beginPath();g.moveTo(x,y);g.lineTo(x+random()*3-1.5,y-2-random()*5);g.stroke()
  }
  g.globalAlpha=1;g.globalCompositeOperation='destination-in'
  const fade=g.createRadialGradient(512,512,330,512,512,508)
  fade.addColorStop(0,'rgba(255,255,255,1)');fade.addColorStop(1,'rgba(255,255,255,0)')
  g.fillStyle=fade;g.fillRect(0,0,1024,1024)
  return c
}
material('meadow',0xffffff,{map:texture(meadowTexture()),transparent:true,depthWrite:false})
material('charcoal',0x383735)
material('shell',0xe4cf9e)
let parts
function put(key,g,p=V(0,0,0),q=new T.Quaternion(),s=V(1,1,1)) {
  g.applyMatrix4(new T.Matrix4().compose(p,q,s))
  if(g.index)g=g.toNonIndexed()
  for(const a of Object.keys(g.attributes))if(!['position','normal','uv'].includes(a))g.deleteAttribute(a)
  if(!g.getAttribute('normal'))g.computeVertexNormals()
  const normal=g.getAttribute('normal')
  for(let i=0;i<normal.count;i++){
    const x=normal.getX(i),y=normal.getY(i),z=normal.getZ(i),length=Math.hypot(x,y,z)
    if(length<1e-8)normal.setXYZ(i,0,1,0)
    else normal.setXYZ(i,x/length,y/length,z/length)
  }
  if(!g.getAttribute('uv'))g.setAttribute('uv',new T.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count*2),2))
  ;(parts[key]??=[]).push(g)
}
const quat=(x,y,z)=>new T.Quaternion().setFromEuler(new T.Euler(x,y,z))
const box=(p,s,k,q)=>put(k,new T.BoxGeometry(...s),V(...p),q)
function rod(a,b,r,k='wood',r2=r,n=8){
  const u=V(...a),d=V(...b).sub(u)
  put(k,new T.CylinderGeometry(r2,r,d.length(),n),u.addScaledVector(d,.5),
    new T.Quaternion().setFromUnitVectors(up,d.normalize()))
}
function curve(points,r,k,closed=false){
  const c=new T.CatmullRomCurve3(points.map(p=>V(...p)),closed,'centripetal')
  put(k,new T.TubeGeometry(c,Math.max(12,points.length*2),r,6,closed))
}
function wrapPost(x,y,z,r){
  for(let i=0;i<4;i++)put('rope',new T.TorusGeometry(r,.025,5,12),V(x,y+i*.065,z),quat(Math.PI/2,0,0))
}
function outline(l,w,a){
  // Rounded rectangular plan, with broad hips and a continuous eave.
  const c=Math.cos(a),s=Math.sin(a),pow=v=>Math.sign(v)*Math.pow(Math.abs(v),.63)
  return [l*pow(c),w*pow(s)]
}
function roof(l,w,eave,h){
  const pos=[],uv=[],idx=[],N=80,R=12
  function point(t,a){
    const [x,z]=outline(l-w*.78*t,Math.max(.018,w*Math.pow(1-t,.88)),a)
    return [x,eave+h*(.85*t+.15*Math.sin(t*Math.PI/2)),z]
  }
  for(let j=0;j<=R;j++)for(let i=0;i<=N;i++){
    const t=j/R,a=i/N*Math.PI*2
    pos.push(...point(t,a));uv.push(i/N,t)
    if(j&&i){const n=j*(N+1)+i;idx.push(n-N-2,n-1,n,n-N-2,n,n-N-1)}
  }
  const g=new T.BufferGeometry();g.setIndex(idx)
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeVertexNormals();put('thatch',g)
  // Overlapping thatch courses and a bundled ridge cap.
  for(const t of [0,.27,.54,.79]){
    const p=Array.from({length:64},(_,i)=>point(t,i*Math.PI*2/64))
    curve(p,t===0?.085:.034,'reed',true)
  }
  rod([-l+w*.78,eave+h+.02,0],[l-w*.78,eave+h+.02,0],.17,'reed')
  for(let i=0;i<160;i++){
    const a=i/160*Math.PI*2,p=point(0,a)
    const len=.13+random()*.22
    rod(p,[p[0]*1.005,p[1]-len,p[2]*1.012],.025+random()*.015,'reed',.012,5)
  }
}
function foundation(l,w){
  box([0,.17,0],[l*2,.34,w*2],'stone')
  // Individually laid courses along the exposed platform edges.
  for(const side of [-1,1]){
    for(let x=-l+.45;x<l;x+=.9)
      box([x,.32,side*(w-.12)],[.84,.22,.3],random()<.3?'stoneLight':'stone')
    for(let z=-w+.5;z<w;z+=.9)
      box([side*(l-.12),.32,z],[.3,.22,.84],random()<.3?'stoneLight':'stone')
  }
  box([0,.36,0],[l*2-.45,.12,w*2-.45],'paving')
}
function screen(x,y,z,w,h){
  box([x,y,z],[w,h,.065],'pattern')
  for(const d of [-1,1]){
    rod([x+d*w/2,y-h/2,z],[x+d*w/2,y+h/2,z],.065)
    rod([x-w/2,y+d*h/2,z],[x+w/2,y+d*h/2,z],.065)
  }
}
function house(l,w,eave,h,meeting=false){
  h*=1.25
  foundation(l+.35,w+.35)
  const xs=[-l*.77,-l*.28,l*.28,l*.77]
  for(const x of xs)for(const z of [-w*.73,w*.73]){
    rod([x,.4,z],[x,eave+.18,z],.16,'wood',.12,10)
    wrapPost(x,eave-.35,z,.16)
    rod([x,eave-.65,z],[x*.87,eave+.14,z*.72],.075)
  }
  for(const z of [-w*.73,w*.73])
    rod([-l*.88,eave,z],[l*.88,eave,z],.14)
  rod([-l*.78,eave+h-.18,0],[l*.78,eave+h-.18,0],.16)
  for(const x of [-l*.64,0,l*.64]){
    rod([x,.4,0],[x,eave+h-.18,0],.18,'wood',.13,10)
    for(const z of [-w*.94,w*.94])
      rod([x,eave-.09,z],[x,eave+h-.15,0],.09)
  }
  // Woven screens close the rear bays while the front remains open.
  for(let i=0;i<xs.length-1;i++){
    const x=(xs[i]+xs[i+1])/2
    if(!meeting || i!==1)screen(x,1.43,-w*.73,xs[i+1]-xs[i]-.24,1.8)
  }
  if(!meeting)screen(-l*.52,1.43,w*.73,l*.43,1.8)
  // Woven floor mats and low timber seating beneath the open veranda.
  box([0,.44,w*.22],[l*.72,.045,w*.55],'pattern')
  for(const x of [-l*.58,l*.58]){
    box([x,.92,0],[l*.30,.12,.52],'wood')
    for(const dx of [-l*.10,l*.10])rod([x+dx,.43,0],[x+dx,.90,0],.09)
  }
  roof(l+.7,w+.7,eave+.12,h)
  // Patterned woven fascia panels sit under the eave.
  for(const x of [-l*.55,l*.55])screen(x,eave-.20,w*.78,l*.36,.32)
}
function marae(){
  // Open stone court and a stepped ahu at its northern end.
  box([0,.09,0],[24,.18,35],'stone')
  for(let row=0;row<25;row++){
    const z=-16.8+row*1.35
    let x=-11.6
    while(x<11.3){
      const w=Math.min(1.15+random()*1.1,11.6-x)
      if(w<.15)break
      box([x+w/2,.205+random()*.014,z],[w-.045,.09,1.30],
        random()<.3?'paver':'paving')
      x+=w
    }
  }
  for(const s of [-1,1]){
    for(let i=0;i<20;i++){
      const z=-16.5+i*1.7
      box([s*11.85,.29,z],[.53,.5+random()*.16,1.63],i%4?'stone':'stoneLight')
    }
    for(let i=0;i<5;i++){
      const x=s*(2.5+i*1.9)
      box([x,.28,-17.2],[1.83,.5,.55],'stone')
    }
  }
  for(let level=0;level<3;level++){
    const w=21-level*1.3,d=5.8-level*.7,y=.34+level*.55
    box([0,y+.275,13.4],[w,.55,d],'stone')
    for(let x=-w/2+.5;x<w/2;x+=1.02)
      box([x,y+.27,13.4-d/2-.015],[.95,.47,.19],random()<.3?'stoneLight':'stone')
    box([0,y+.55,13.4],[w+.08,.11,d+.06],'stoneLight')
  }
  // A low approach stair and a restrained row of upright stones.
  for(let i=0;i<3;i++)
    box([0,.27+i*.15,9.0+i*.52],[5.3,.25,.8],'stoneLight')
  for(const x of [-7,-3.5,0,3.5,7]){
    const h=1.5+random()*.65
    const shape=new T.Shape()
    shape.moveTo(-.43,0);shape.lineTo(.41,0);shape.lineTo(.36,h*.67)
    shape.lineTo(.08,h);shape.lineTo(-.29,h*.87);shape.closePath()
    put('stone',new T.ExtrudeGeometry(shape,{depth:.38,bevelEnabled:true,
      bevelThickness:.045,bevelSize:.04,bevelSegments:1}),V(x,2.1,14.2),
      quat((random()-.5)*.04,(random()-.5)*.13,(random()-.5)*.04))
  }
}
function oven(){
  foundation(3.4,2.8)
  put('charcoal',new T.CylinderGeometry(1.65,1.65,.08,32),V(0,.45,0))
  for(let i=0;i<18;i++){
    const a=i/18*Math.PI*2
    put(i%3?'stone':'stoneLight',new T.DodecahedronGeometry(1),V(1.7*Math.cos(a),.62,1.7*Math.sin(a)),
      quat(0,a,0),V(.42,.3,.38))
  }
  // Timber cooking shelter beside the earth oven.
  for(const x of [-2.7,2.7])for(const z of [-2.1,2.1]){
    rod([x,.4,z],[x,2.9,z],.13);wrapPost(x,2.5,z,.14)
  }
  for(const z of [-2.1,2.1])rod([-2.8,2.8,z],[2.8,2.8,z],.13)
  roof(3.6,2.9,2.9,1.5)
}
function leaf(start,end,width,key,curveHeight=.1,lobes=0){
  const a=V(...start),b=V(...end),d=b.clone().sub(a)
  let side=V(-d.z,0,d.x).normalize()
  if(side.lengthSq()<.01)side=V(1,0,0)
  const p=[],uv=[],idx=[],N=10
  for(let i=0;i<=N;i++){
    const t=i/N,mid=a.clone().lerp(b,t)
    mid.y+=Math.sin(Math.PI*t)*curveHeight
    const w=width*Math.pow(Math.sin(Math.PI*t),.65)*(lobes?(.72+.28*Math.cos(t*Math.PI*lobes*2)):1)
    for(let j=0;j<3;j++){
      const v=mid.clone().addScaledVector(side,(j-1)*w)
      if(j!==1)v.y-=w*.34
      p.push(...v.toArray());uv.push(j/2,t)
      if(i<N&&j<2){const n=i*3+j;idx.push(n,n+3,n+1,n+1,n+3,n+4)}
    }
  }
  const g=new T.BufferGeometry();g.setIndex(idx)
  g.setAttribute('position',new T.Float32BufferAttribute(p,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeVertexNormals();put(key,g)
}
function palm(){
  const trunk=[]
  for(let i=0;i<=14;i++){
    const t=i/14
    trunk.push([.85*t*t,7.6*t, .26*Math.sin(t*2)])
    if(i){
      rod(trunk[i-1],trunk[i],.24-.10*(i-1)/14,'wood',.24-.10*t,10)
      if(i<14)put('reed',new T.TorusGeometry(.24-.10*t,.025,5,12),
        V(...trunk[i]),quat(Math.PI/2,0,0))
    }
  }
  const top=V(...trunk.at(-1))
  for(let i=0;i<12;i++){
    const a=i*Math.PI*2/12,dir=V(Math.cos(a),0,Math.sin(a)),side=V(-dir.z,0,dir.x)
    const length=2.7+random()*.7,pts=[]
    for(let j=0;j<=8;j++){
      const t=j/8,p=top.clone().addScaledVector(dir,length*t)
      p.y+=1.25*Math.sin(t*Math.PI*.85)-1.0*t*t
      pts.push(p.toArray())
    }
    curve(pts,.035,'leafLight')
    for(let j=1;j<8;j++){
      const t=j/8,p=V(...pts[j]),spread=.78*Math.sin(Math.PI*t)+.18
      for(const s of [-1,1]){
        const end=p.clone().addScaledVector(side,s*spread).addScaledVector(dir,.48)
        end.y-=.40+ t*.25
        leaf(p.toArray(),end.toArray(),.12*(1-t*.48),i%3?'leaf':'leafLight',.08)
      }
    }
  }
  for(let i=0;i<5;i++){
    const a=i*Math.PI*2/5
    put('reed',new T.SphereGeometry(1,10,8),top.clone().add(V(.28*Math.cos(a),-.25,.28*Math.sin(a))),
      new T.Quaternion(),V(.17,.22,.17))
  }
}
function breadfruit(){
  rod([0,0,0],[.22,3.8,0],.37,'wood',.20,10)
  for(let i=0;i<8;i++){
    const a=i*Math.PI*2/8,dx=Math.cos(a),dz=Math.sin(a)
    const tip=[dx*(1.9+random()*.6),4.6+random()*1.3,dz*(1.9+random()*.6)]
    rod([.15,2.8,0],tip,.14,'wood',.055)
    for(let fork=0;fork<3;fork++){
      const b=a+(fork-1)*1.25
      const end=[tip[0]+Math.cos(b)*.72,tip[1]+.25+random()*.4,tip[2]+Math.sin(b)*.72]
      rod(tip,end,.055,'wood',.025)
      for(let j=0;j<7;j++){
        const c=j*Math.PI*2/7
        const leafEnd=[end[0]+Math.cos(c)*.85,end[1]+.08-random()*.55,end[2]+Math.sin(c)*.85]
        leaf(end,leafEnd,.34,j%3?'leafDark':'leafLight',.20,3)
      }
    }
    put('leafLight',new T.SphereGeometry(.23,10,8),V(tip[0]*.85,tip[1]-.45,tip[2]*.85))
  }
}
function garden(){
  for(const x of [-2.2,0,2.2]){
    box([x,.10,0],[1.75,.2,6.6],'soil')
    for(const s of [-1,1])rod([x+s*.9,.18,-3.4],[x+s*.9,.18,3.4],.10,'reed')
    for(let z=-2.7;z<=2.7;z+=1.35){
      rod([x,.2,z],[x,.75,z],.055,'leafLight')
      for(let j=0;j<4;j++){
        const a=j*Math.PI/2+random()*.4
        leaf([x,.62,z],[x+.67*Math.cos(a),1.0+random()*.28,z+.67*Math.sin(a)],.32,
          j%2?'leaf':'leafLight',.22)
      }
    }
  }
}
function tropical(){
  // A layered understory of broad, arching leaves and flowering stems.
  for(let i=0;i<5;i++){
    const a=i*Math.PI*2/5, x=1.35*Math.cos(a),z=1.35*Math.sin(a)
    const h=1.45+random()*.85
    rod([x,0,z],[x+.09,h,z],.085,'leafDark',.04)
    for(let j=0;j<5;j++){
      const b=j*Math.PI*2/5+a,dx=Math.cos(b),dz=Math.sin(b)
      const base=[x+.09,h*.70,z],end=[x+dx*1.1,h+.25+random()*.5,z+dz*1.1]
      leaf(base,end,.26,j%2?'leaf':'leafLight',.30,5)
      curve([base,[(base[0]+end[0])/2,h+.12,(base[2]+end[2])/2],end],.018,'leafLight')
    }
    if(i%2===0){
      rod([x,h*.7,z],[x,h+.55,z],.035,'leafLight')
      for(let j=0;j<5;j++){
        const b=j*2.4
        put('flower',new T.SphereGeometry(1,8,6),
          V(x+.09*Math.cos(b),h+.08+j*.10,z+.09*Math.sin(b)),
          quat(0,b,.3),V(.11,.15,.11))
      }
    }
  }
}
function canoe(){
  function hull(z0,len){
    const p=[],uv=[],idx=[],N=28,K=10
    for(let i=0;i<=N;i++){
      const t=i/N,x=(t-.5)*len,full=Math.pow(Math.sin(t*Math.PI),.68)
      const rise=.22+Math.pow(Math.abs(t-.5)*2,4)*1.0
      for(let j=0;j<=K;j++){
        const a=j/K*Math.PI
        p.push(x,rise-.68*full*Math.sin(a),z0+.50*full*Math.cos(a))
        uv.push(t*3,j/K)
        if(i&&j){const n=i*(K+1)+j;idx.push(n-K-2,n-1,n,n-K-2,n,n-K-1)}
      }
    }
    const g=new T.BufferGeometry();g.setIndex(idx)
    g.setAttribute('position',new T.Float32BufferAttribute(p,3))
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeVertexNormals();put('wood',g)
    for(const s of [-1,1]){
      const pts=[]
      for(let i=0;i<=20;i++){
        const t=i/20
        pts.push([(t-.5)*len,.22+Math.pow(Math.abs(t-.5)*2,4),
          z0+s*.50*Math.pow(Math.sin(t*Math.PI),.68)])
      }
      curve(pts,.07,'reed')
    }
  }
  hull(-1.5,9.8);hull(1.5,9.8)
  for(const x of [-2.8,-1.2,1.2,2.8]){
    rod([x,.35,-1.8],[x,.35,1.8],.12)
    for(const z of [-1.5,1.5])wrapPost(x,.36,z,.13)
  }
  for(let x=-1.4;x<1.5;x+=.25)box([x,.51,0],[.18,.10,3.2],'reed')
  rod([-.4,.5,0],[-.4,5.6,0],.10,'wood',.065)
  rod([-.4,5.35,0],[3.6,1.2,0],.065)
  rod([-.4,1.05,0],[3.6,1.2,0],.065)
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute([
    -.35,5.28,.01, -.35,1.15,.01, 3.42,1.28,.01
  ],3))
  g.setAttribute('uv',new T.Float32BufferAttribute([0,1,0,0,1,0],2));g.computeVertexNormals();put('pattern',g)
  rod([-3.8,.5,-2.1],[-2.2,1.0,-2.7],.07)
  box([-4, .45,-2.15],[.65,.10,.26],'wood')
}
function lagoon(){
  function disc(rx,rz,y,key,phase=0){
    const p=[0,y,0],uv=[.5,.5],idx=[]
    for(let i=0;i<=96;i++){
      const a=i/96*Math.PI*2,r=1+.045*Math.sin(a*5+phase)+.025*Math.cos(a*9)
      p.push(rx*r*Math.cos(a),y,rz*r*Math.sin(a))
      uv.push(.5+.5*Math.cos(a),.5+.5*Math.sin(a))
      if(i)idx.push(0,i,i+1)
    }
    const g=new T.BufferGeometry();g.setIndex(idx)
    g.setAttribute('position',new T.Float32BufferAttribute(p,3))
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeVertexNormals();put(key,g)
  }
  disc(15,20,.045,'paving');disc(13.9,18.7,.075,'water')
  for(let i=0;i<70;i++){
    const a=i*Math.PI*2/70,r=.99+random()*.06
    put(i%3?'stone':'stoneLight',new T.DodecahedronGeometry(1),
      V(14.1*r*Math.cos(a),.12,19*r*Math.sin(a)),quat(0,a,0),
      V(.32+random()*.35,.17+random()*.22,.3+random()*.35))
  }
}
function pathStrip(points,width,startHeight=.055){
  const c=new T.CatmullRomCurve3(points.map(([x,z],i)=>V(x,i===0?startHeight:.055,z)))
  const N=60,p=[],uv=[],idx=[]
  for(let i=0;i<=N;i++){
    const t=i/N,at=c.getPoint(t),d=c.getTangent(t),side=V(-d.z,0,d.x)
    at.y=Math.max(.055,at.y)
    for(const s of [-1,1]){
      const v=at.clone().addScaledVector(side,s*(width/2+.07*Math.sin(i*1.8)))
      p.push(...v.toArray());uv.push(s<0?0:1,t*8)
    }
    if(i){const n=i*2;idx.push(n-2,n-1,n,n-1,n+1,n)}
  }
  const g=new T.BufferGeometry();g.setIndex(idx)
  g.setAttribute('position',new T.Float32BufferAttribute(p,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeVertexNormals();put('paving',g)
  const count=Math.floor(c.getLength()/1.25)
  for(let i=0;i<=count;i++){
    const t=i/count,p=c.getPoint(t),d=c.getTangent(t),a=Math.atan2(d.x,d.z)
    p.y=Math.max(.055,p.y)
    for(const s of [-1,1]){
      const x=p.x+s*(-d.z)*(width/2+.12),z=p.z+s*d.x*(width/2+.12)
      put(i%3?'stone':'stoneLight',new T.DodecahedronGeometry(1),V(x,p.y+.065,z),
        quat(0,a,0),V(.18,.13,.24))
    }
  }
}
function grasses(){
  for(let i=0;i<38;i++){
    const a=random()*Math.PI*2,r=Math.sqrt(random())*2.7
    const x=r*Math.cos(a),z=r*Math.sin(a)
    for(let j=0;j<4;j++){
      const b=j*Math.PI/2+random()*.6
      leaf([x,0,z],[x+.30*Math.cos(b),.35+random()*.48,z+.30*Math.sin(b)],.058,
        j%2?'leaf':'leafLight',.08)
    }
  }
}
function meadow(){
  put('meadow',new T.PlaneGeometry(125,130),V(0,.026,0),quat(-Math.PI/2,0,0))
}
async function exportModel(id,build){
  parts={}
  build()
  const scene=new T.Scene()
  for(const [key,gs] of Object.entries(parts)){
    const mesh=new T.Mesh(mergeGeometries(gs,false),mats[key])
    mesh.name=key;scene.add(mesh)
  }
  const bounds=new T.Box3().setFromObject(scene)
  const center=bounds.getCenter(new T.Vector3()),size=bounds.getSize(new T.Vector3())
  const zUp=size.z>=size.x && size.z>=size.y
  for(const mesh of scene.children){
    mesh.geometry.translate(-center.x,-center.y,-center.z)
    if(zUp)mesh.geometry.rotateX(Math.PI/2)
  }
  const glb=await new GLTFExporter().parseAsync(scene,{binary:true})
  const file='assets/polynesia-'+id+'.glb'
  await writeFile(root+'/'+file,Buffer.from(glb))
  return {file,center:center.toArray(),size:Math.max(...size.toArray()),zUp}
}
const models={}
for(const [id,build] of Object.entries({
  marae, dwelling:()=>house(4.5,2.7,2.55,2.8),
  meeting:()=>house(7,4.2,3.3,4.0,true),
  'canoe-house':()=>house(6,3.2,3.0,3.3,true),
  oven,palm,breadfruit,garden,canoe,lagoon,grasses,tropical,meadow
})) models[id]=await exportModel(id,build)

const worldFile=root+'/world.json'
let text=await readFile(worldFile,'utf8')
// Replace just this village's previously generated entries on subsequent runs.
text=text.replace(/^    \{\n      "id": "polynesia-[^"]+",[\s\S]*?^    \},?\n/gm,'')
text=text.replace(/,\n  \],\n  "scripts":/,'\n  ],\n  "scripts":')
text=text.replace(/^    "polynesia-[^"]+": \{"type":"model","path":"assets\/polynesia-[^"]+"\},\n/gm,'')
const world=JSON.parse(text)
const assets=Object.fromEntries(Object.entries(models).map(([id,m])=>
  ['polynesia-'+id,{type:'model',path:m.file}]))
for(const id of Object.keys(assets))if(world.assets[id])throw new Error('Asset collision '+id)
const entries=[]
const origin=[195,365]
function place(id,x,z,yaw=0,y=0,label=id,factor=1){
  const m=models[id],q=new T.Quaternion().setFromAxisAngle(up,yaw)
  const c=V(...m.center).multiplyScalar(factor).applyQuaternion(q)
  entries.push({
    id:'polynesia-'+entries.length.toString().padStart(3,'0'),name:'Village • '+label,
    bodyType:'static',shape:{type:'box',width:.01,height:.01,depth:.01},
    position:[origin[0]+x+c.x,y+c.y,origin[1]+z+c.z],
    rotation:[0,yaw,0],model:'polynesia-'+id,modelScale:Array(3).fill(m.size*factor),
    ...(m.zUp?{modelRotation:[-Math.PI/2,0,0]}:{}),colliderEnabled:false
  })
}
function proxy(x,z,yaw,w,h,d,y=0,label='Foundation collision'){
  entries.push({id:'polynesia-'+entries.length.toString().padStart(3,'0'),
    name:'Village • '+label,bodyType:'static',visible:false,
    shape:{type:'box',width:w,height:h,depth:d},
    position:[origin[0]+x,y+h/2,origin[1]+z],rotation:[0,yaw,0]})
}
function building(id,x,z,yaw,w,d,label){
  place(id,x,z,yaw,0,label)
  proxy(x,z,yaw,w,.42,d)
  const local=(u,v)=>[x+Math.cos(yaw)*u+Math.sin(yaw)*v,
    z-Math.sin(yaw)*u+Math.cos(yaw)*v]
  if(id==='marae'){
    for(const side of [-1,1]){
      const [px,pz]=local(side*11.85,0)
      proxy(px,pz,yaw,.53,.60,33,0,'Courtyard wall collision')
    }
    return
  }
  const dimensions={dwelling:[4.5,2.7,2.55],meeting:[7,4.2,3.3],'canoe-house':[6,3.2,3]}
  const [l,halfWidth,eave]=dimensions[id]
  for(const u of [-l*.77,-l*.28,l*.28,l*.77])for(const v of [-halfWidth*.73,halfWidth*.73]){
    const [px,pz]=local(u,v)
    proxy(px,pz,yaw,.28,eave-.4,.28,.4,'Timber post collision')
  }
  const [px,pz]=local(0,-halfWidth*.73)
  proxy(px,pz,yaw,l*1.5,1.8,.12,.43,'Woven screen collision')
}
place('meadow',0,0,0,0,'Village meadow')
building('marae',-5,26,0,24,35,'Marae courtyard')
proxy(-5,39.4,0,21,1.9,5.8,0,'Ahu platform collision')
building('meeting',-27,-1,Math.PI/2,14.5,8.8,'Community fare')
for(const [x,z,a] of [[-35,-23,.35],[-17,-31,-.15],[4,-33,.05],
  [24,-27,-.32],[-22,-12,.2]])
  building('dwelling',x,z,a,9.3,5.7,'Family fare')
building('canoe-house',25,-6,Math.PI/2,12.4,6.6,'Canoe house')
place('oven',-7,-11,0,0,'Earth oven shelter')
proxy(-7,-11,0,6.8,.42,5.6)
place('lagoon',43,15,0,0,'Canoe landing lagoon')
place('canoe',43,15,.55,.42,'Double-hulled voyaging canoe')
for(const [x,z,a] of [[-33,18,.1],[-33,29,.1],[17,-41,Math.PI/2],[32,-21,0]])
  place('garden',x,z,a,0,'Cultivated taro beds')
for(const [x,z,a] of [[-48,-26,.1],[-45,-10,1],[-43,7,2],[-46,24,.4],
  [-41,39,2],[-28,46,1],[-15,51,2],[9,49,.5],[28,44,1],[49,39,2],
  [57,26,1],[59,5,.3],[49,-10,2],[37,-29,1],[29,-42,2],[4,-46,.6],
  [-14,-44,2],[-31,-40,1]])
  {
    const factor=.85+random()*.28
    place('palm',x,z,a,0,'Coconut palm',factor)
    proxy(x,z,a,.40*factor,2.5*factor,.40*factor,0,'Palm trunk collision')
  }
for(const [x,z,a] of [[-43,-35,1],[-41,14,.2],[-23,13,2],[-24,41,1],
  [15,39,.2],[18,10,1],[8,-17,2],[17,-29,.5],[36,-37,1]])
  {
    place('breadfruit',x,z,a,0,'Breadfruit tree')
    proxy(x,z,a,.65,2.8,.65,0,'Breadfruit trunk collision')
  }
for(const [x,z] of [[-45,-34],[-48,-17],[-47,1],[-48,18],[-44,33],[-35,44],
  [-21,48],[-4,53],[13,50],[34,47],[51,37],[59,18],[60,-2],[49,-14],[40,-33],
  [24,-41],[7,-44],[-11,-43],[-29,-39],[-38,-15],[-37,9],[-27,17],
  [13,21],[14,34],[32,-14],[30,-34],[-10,-4],[7,-10]])
  place('tropical',x,z,random()*Math.PI*2,0,'Flowering tropical understory',1.0+random()*.45)
for(let i=0;i<38;i++){
  const a=i/38*Math.PI*2,r=51+random()*5
  place('grasses',r*Math.cos(a),r*Math.sin(a),random()*Math.PI,0,'Groundcover')
}
// Footpaths use a single mesh in world coordinates relative to the village.
parts={}
pathStrip([[-50,-87],[-43,-67],[-23,-48],[-4,-30],[3,-12],[-5,7],[-5,9]],2.6,1.54)
pathStrip([[-38,-23],[-22,-19],[-6,-20],[10,-20],[24,-18],[31,-9],[35,0]],1.8)
pathStrip([[-27,-2],[-20,1],[-11,3],[-5,7]],2.0)
const pathScene=new T.Scene()
for(const [key,gs] of Object.entries(parts))pathScene.add(new T.Mesh(mergeGeometries(gs,false),mats[key]))
const pb=new T.Box3().setFromObject(pathScene),pcenter=pb.getCenter(new T.Vector3()),psz=pb.getSize(new T.Vector3())
for(const mesh of pathScene.children){
  mesh.geometry.translate(-pcenter.x,-pcenter.y,-pcenter.z)
  if(psz.z>=Math.max(psz.x,psz.y))mesh.geometry.rotateX(Math.PI/2)
}
const pathGlb=await new GLTFExporter().parseAsync(pathScene,{binary:true})
await writeFile(root+'/assets/polynesia-paths.glb',Buffer.from(pathGlb))
assets['polynesia-paths']={type:'model',path:'assets/polynesia-paths.glb'}
entries.push({
  id:'polynesia-paths',name:'Village • Stone footpaths',bodyType:'static',
  shape:{type:'box',width:.01,height:.01,depth:.01},
  position:[origin[0]+pcenter.x,pcenter.y,origin[1]+pcenter.z],
  model:'polynesia-paths',modelScale:Array(3).fill(Math.max(...psz.toArray())),
  ...(psz.z>=Math.max(psz.x,psz.y)?{modelRotation:[-Math.PI/2,0,0]}:{}),colliderEnabled:false
})
// A thin ramp collider follows the approach from the elevated road.
{
  const a=V(145,1.54,278),b=V(152,.055,298),d=b.clone().sub(a)
  const q=new T.Quaternion().setFromUnitVectors(V(0,0,1),d.clone().normalize())
  const rotation=new T.Euler().setFromQuaternion(q)
  entries.push({id:'polynesia-approach-ramp',name:'Village • Approach ramp collision',
    bodyType:'static',visible:false,shape:{type:'box',width:2.6,height:.12,depth:d.length()},
    position:a.clone().addScaledVector(d,.5).add(V(0,-.06,0)).toArray(),
    rotation:[rotation.x,rotation.y,rotation.z]})
}
const assetLines=Object.entries(assets).map(([id,a])=>'    "'+id+'": '+JSON.stringify(a)+',').join('\n')
const assetMarker='  "assets": {'
if(!text.includes(assetMarker))throw new Error('Missing assets')
text=text.replace(assetMarker,assetMarker+'\n'+assetLines)
const marker='\n  ],\n  "scripts":'
if(!text.includes(marker))throw new Error('Missing entities end')
const body=entries.map(e=>'    '+JSON.stringify(e,null,2).replaceAll('\n','\n    ')).join(',\n')
text=text.replace(marker,',\n'+body+marker)
JSON.parse(text)
await writeFile(worldFile,text)
console.log('Installed',entries.length,'village entities and',Object.keys(assets).length,'models')
