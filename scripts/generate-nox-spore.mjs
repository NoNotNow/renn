/** Sculpt the floating Nox Hollow spore organism as an original Y-up GLB. */
import * as T from 'three'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { writeFile } from 'node:fs/promises'
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(r=>{this.result=r;this.onloadend?.()}) }
}
const V=(x,y,z)=>new T.Vector3(x,y,z), tau=Math.PI*2
const mats={
  shell:new T.MeshStandardMaterial({color:0xffffff,vertexColors:true,metalness:.35,roughness:.31,side:T.DoubleSide}),
  plate:new T.MeshStandardMaterial({color:0x65486f,metalness:.42,roughness:.34,side:T.DoubleSide}),
  flesh:new T.MeshStandardMaterial({color:0x49365d,metalness:.22,roughness:.44,side:T.DoubleSide}),
  dark:new T.MeshStandardMaterial({color:0x171c30,metalness:.5,roughness:.26}),
  gold:new T.MeshStandardMaterial({color:0xc89965,metalness:.7,roughness:.29}),
  teal:new T.MeshStandardMaterial({color:0x48d8c8,emissive:0x157e7c,emissiveIntensity:1.05,metalness:.3,roughness:.24}),
  pink:new T.MeshStandardMaterial({color:0xe98bc1,emissive:0x842c72,emissiveIntensity:.75,metalness:.25,roughness:.3}),
  lens:new T.MeshStandardMaterial({color:0x55dfd5,emissive:0x166d77,emissiveIntensity:.65,metalness:.58,roughness:.16}),
}
const parts=Object.fromEntries(Object.keys(mats).map(k=>[k,[]]))
function add(k,g,p=V(0,0,0),scale=V(1,1,1),q=new T.Quaternion()){
  g.applyMatrix4(new T.Matrix4().compose(p,q,scale))
  if(g.index)g=g.toNonIndexed()
  for(const a of Object.keys(g.attributes))if(!['position','normal','color'].includes(a))g.deleteAttribute(a)
  parts[k].push(g)
}
function oval(k,p,s,detail=2){add(k,new T.IcosahedronGeometry(1,detail),p,V(...s))}
function smooth(k,p,s){add(k,new T.SphereGeometry(1,32,20),p,V(...s))}
function tube(k,points,r){
  add(k,new T.TubeGeometry(new T.CatmullRomCurve3(points),Math.max(16,points.length*2),r,7,false))
}
function tapered(k,points,radius){
  const curve=new T.CatmullRomCurve3(points),n=44,sides=8,frames=curve.computeFrenetFrames(n,false)
  const p=[],idx=[]
  for(let i=0;i<=n;i++){
    const t=i/n,c=curve.getPointAt(t),r=radius(t)
    for(let j=0;j<sides;j++){
      const a=j*tau/sides,v=c.clone().addScaledVector(frames.normals[i],r*Math.cos(a))
        .addScaledVector(frames.binormals[i],r*Math.sin(a))
      p.push(...v.toArray())
      if(i<n){const u=i*sides+j,w=i*sides+(j+1)%sides;idx.push(u,w,u+sides,w,w+sides,u+sides)}
    }
  }
  const g=new T.BufferGeometry();g.setIndex(idx);g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.computeVertexNormals();add(k,g)
}
function ring(k,p,r,t,rot=[0,0,0],scale=[1,1,1]){
  add(k,new T.TorusGeometry(r,t,8,72),p,V(...scale),new T.Quaternion().setFromEuler(new T.Euler(...rot)))
}
// Scalloped, asymmetric cap with spiral ridges and a vertex-colored mantle.
function cap(a,t,offset=0){
  const wave=Math.cos(12*a-2.5*t), scallop=(.30*wave+.15*Math.sin(5*a+.7))*(1-t)**2
  const r=(5.65+scallop)*Math.pow(Math.cos(t*Math.PI/2),.82)+offset
  const y=8.15+6.65*Math.sin(t*Math.PI/2)+(.28*wave+.22*Math.sin(3*a))*(1-t)**2
  return V(r*Math.cos(a)+.32*t*t,y,r*Math.sin(a)-.22*t*t)
}
{
  const p=[],idx=[],col=[],low=new T.Color(0x30243e),high=new T.Color(0x876194),ridge=new T.Color(0x566785)
  const n=128,m=32
  for(let i=0;i<=m;i++)for(let j=0;j<=n;j++){
    const t=i/m,a=j*tau/n,v=cap(a,t);p.push(...v.toArray())
    const c=low.clone().lerp(high,.25+.65*t).lerp(ridge,.15*(1+Math.cos(12*a-2.5*t)))
    col.push(c.r,c.g,c.b)
    if(i<m&&j<n){const u=i*(n+1)+j;idx.push(u,u+1,u+n+1,u+1,u+n+2,u+n+1)}
  }
  const g=new T.BufferGeometry();g.setIndex(idx)
  g.setAttribute('position',new T.Float32BufferAttribute(p,3))
  g.setAttribute('color',new T.Float32BufferAttribute(col,3));g.computeVertexNormals();add('shell',g)
}
// Overlapping mantle scutes follow the dome and catch grazing light.
for(let row=0;row<3;row++){
  const count=16-row*2
  for(let j=0;j<count;j++){
    const a=j*tau/count+row*.21, lo=.055+row*.235, hi=lo+.25
    const points=[],indices=[],edges=[[],[]]
    for(let i=0;i<=12;i++){
      const u=i/12,t=lo+(hi-lo)*u,spread=.13*Math.sin(Math.PI*u)**.8
      for(let k=0;k<5;k++){
        const v=(k-2)/2,angle=a+.10*u+v*spread
        const p=cap(angle,t,.035+.13*(1-v*v)*Math.sin(Math.PI*u))
        p.y+=.045*Math.sin(Math.PI*u)
        points.push(...p.toArray())
        if(k===0)edges[0].push(p)
        if(k===4)edges[1].push(p)
        if(i<12&&k<4){const n=i*5+k;indices.push(n,n+1,n+5,n+1,n+6,n+5)}
      }
    }
    const g=new T.BufferGeometry();g.setIndex(indices)
    g.setAttribute('position',new T.Float32BufferAttribute(points,3));g.computeVertexNormals();add('plate',g)
    if(j%2===0)tube('gold',edges[0].slice(1,-1),.018)
  }
}
for(let j=0;j<24;j++){
  const a=j*tau/24,pts=[]
  for(let i=0;i<=18;i++){const t=i/19;pts.push(cap(a+.19*t,t,.035))}
  tapered(j%3===0?'teal':'gold',pts,t=>(j%3===0?.049:.035)*(1-.8*t))
}
const rim=[]
for(let j=0;j<=144;j++)rim.push(cap(j*tau/144,0,.015))
tube('pink',rim,.115)
// Concentric gills underneath the cap and radial luminous lamellae.
{
  const p=[],idx=[],n=96,m=12
  for(let i=0;i<=m;i++)for(let j=0;j<=n;j++){
    const t=i/m,a=j*tau/n,r=5.48*(1-t)+.34*t
    const y=8.12+1.45*Math.sin(t*Math.PI/2)+.18*Math.cos(12*a)*(1-t)
    p.push(r*Math.cos(a),y,r*Math.sin(a))
    if(i<m&&j<n){const u=i*(n+1)+j;idx.push(u,u+n+1,u+1,u+1,u+n+1,u+n+2)}
  }
  const g=new T.BufferGeometry();g.setIndex(idx);g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.computeVertexNormals();add('flesh',g)
}
for(let j=0;j<48;j++){
  const a=j*tau/48,pts=[]
  for(let i=0;i<=8;i++){
    const t=i/8,r=5.42*(1-t)+.5*t,b=a+.11*t
    pts.push(V(r*Math.cos(b),8.0+1.45*Math.sin(t*Math.PI/2),r*Math.sin(b)))
  }
  tapered(j%4===0?'teal':'pink',pts,t=>.065*(1-.65*t))
}
// Dotted mantle organs in small clusters, each set in a raised rim.
for(let j=0;j<18;j++){
  const a=j*tau/18+.08,t=.14+(j%3)*.10,p=cap(a,t,.07)
  oval(j%3===0?'teal':'pink',p,[.18,.16,.18])
  for(let k=0;k<3;k++){
    const q=cap(a+(k-1)*.035,t+.055,.07)
    oval('gold',q,[.063,.065,.063],1)
  }
}
// Hanging central organ with gold orbital ribs.
smooth('dark',V(0,7.9,0),[1.23,1.52,1.23])
add('lens',new T.OctahedronGeometry(1,1),V(0,6.85,0),V(.7,1.55,.7))
for(let j=0;j<3;j++)ring(j===1?'teal':'gold',V(0,7.1+j*.43,0),.88+j*.1,.065,[Math.PI/2,.12*j,0])
// Individually curling tentacles with tapered filaments and luminous tips.
for(let j=0;j<12;j++){
  const a=j*tau/12,c=Math.cos(a),s=Math.sin(a),h=2.15+(j%4)*.43
  const pts=[V(3.55*c,8.35,3.55*s),V(3.38*c,7.15,3.38*s),
    V(3.03*c+.34*s,5.75,3.03*s-.34*c),V(3.22*c+.55*s,h+.55,3.22*s-.55*c),
    V(3.43*c+.22*s,h,3.43*s-.22*c)]
  tapered('flesh',pts,t=>.23*(1-t)**.7+.035)
  const strand=pts.map(p=>p.clone().add(V(.06*c,0,.06*s)))
  tapered(j%2?'teal':'pink',strand,t=>.039*(1-.75*t))
  const tip=pts.at(-1)
  smooth('teal',tip,[.19,.32,.19])
  ring('gold',tip.clone().add(V(0,.18,0)),.15,.036,[Math.PI/2,0,0])
}
// Frontal eye, concentric iris plates and a dark vertical pupil.
smooth('dark',V(0,10.65,5.03),[1.7,1.47,.66])
ring('gold',V(0,10.65,5.49),1.18,.12,[0,0,0],[1.24,1,1])
smooth('lens',V(0,10.65,5.50),[1.26,1.03,.47])
for(let j=0;j<24;j++){
  const a=j*tau/24
  tube(j%3?'teal':'gold',[V(.51*Math.cos(a),10.65+.43*Math.sin(a),5.92),
    V(1.05*Math.cos(a),10.65+.87*Math.sin(a),5.77)],.027)
}
smooth('dark',V(0,10.65,5.96),[.25,.78,.13])
smooth('pink',V(-.34,11.02,5.99),[.14,.14,.08])
const scene=new T.Scene()
for(const [k,gs] of Object.entries(parts)){
  const mesh=new T.Mesh(mergeVertices(mergeGeometries(gs,false),1e-5),mats[k]);mesh.name=k;scene.add(mesh)
}
const bounds=new T.Box3().setFromObject(scene),center=bounds.getCenter(V(0,0,0))
for(const m of scene.children)m.geometry.translate(-center.x,-bounds.min.y,-center.z)
const size=new T.Box3().setFromObject(scene).getSize(V(0,0,0))
const glb=await new GLTFExporter().parseAsync(scene,{binary:true})
await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/nox-spore.glb',Buffer.from(glb))
console.log('Spore bounds',size.toArray(),'original center',center.toArray(),'bytes',glb.byteLength)
