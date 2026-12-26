/** Generate a sculpted flowering cherry tree for the Crossroads. */
import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { writeFile } from 'node:fs/promises'
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(r => { this.result=r; this.onloadend?.() }) }
}
let seed=312809
function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
const materials = {
  bark: new T.MeshStandardMaterial({color:0x684039,roughness:.92}),
  twig: new T.MeshStandardMaterial({color:0x88564a,roughness:.9}),
  leaf: new T.MeshStandardMaterial({color:0x62814a,roughness:.84,side:T.DoubleSide}),
  leafLight: new T.MeshStandardMaterial({color:0x8e9b55,roughness:.84,side:T.DoubleSide}),
  blush: new T.MeshStandardMaterial({color:0xe98eab,roughness:.72,side:T.DoubleSide}),
  pink: new T.MeshStandardMaterial({color:0xf3b5c5,roughness:.72,side:T.DoubleSide}),
  cream: new T.MeshStandardMaterial({color:0xf7d6d3,roughness:.72,side:T.DoubleSide}),
  pollen: new T.MeshStandardMaterial({color:0xe4b35e,roughness:.65}),
}
const parts=Object.fromEntries(Object.keys(materials).map(k=>[k,[]]))
const up=new T.Vector3(0,1,0)
const vec=(x,y,z)=>new T.Vector3(x,y,z)
function add(key,geometry,position,quaternion=new T.Quaternion(),scale=vec(1,1,1)) {
  const matrix=new T.Matrix4().compose(position,quaternion,scale)
  geometry.applyMatrix4(matrix)
  for(const name of Object.keys(geometry.attributes)) if(name!=='position'&&name!=='normal') geometry.deleteAttribute(name)
  if(geometry.index) geometry=geometry.toNonIndexed()
  parts[key].push(geometry)
}
function branch(a,b,r0,r1,key='twig'){
  const d=b.clone().sub(a), q=new T.Quaternion().setFromUnitVectors(up,d.clone().normalize())
  add(key,new T.CylinderGeometry(r1,r0,d.length(),8,1),a.clone().add(b).multiplyScalar(.5),q)
}
function petal(key,origin,dir,normal,length,width,bend){
  const side=new T.Vector3().crossVectors(normal,dir).normalize()
  const p=(u,v,h)=>origin.clone().addScaledVector(dir,length*u).addScaledVector(side,width*v).addScaledVector(normal,bend*h)
  const points=[p(0,0,0),p(.40,-.82,.22),p(.78,-.85,.60),p(1,0,1),p(.78,.85,.60),p(.40,.82,.22),p(.56,0,.60)]
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(points.flatMap(v=>v.toArray()),3))
  g.setIndex([0,1,6,1,2,6,2,3,6,3,4,6,4,5,6,5,0,6]);g.computeVertexNormals()
  add(key,g,vec(0,0,0))
}
function blossom(p){
  const normal=vec((random()-.5)*1.5,.4+random(),(random()-.5)*1.5).normalize()
  const axis=new T.Vector3().crossVectors(normal,vec(1,0,0)).normalize()
  const cross=new T.Vector3().crossVectors(normal,axis).normalize()
  const phase=random()*Math.PI*2, length=.12+random()*.05
  const key=['blush','pink','pink','cream'][Math.floor(random()*4)]
  for(let k=0;k<5;k++){
    const a=phase+k*Math.PI*2/5
    const dir=axis.clone().multiplyScalar(Math.cos(a)).addScaledVector(cross,Math.sin(a))
    petal(key,p,dir,normal,length,length*.40,length*.27)
  }
  add('pollen',new T.SphereGeometry(.027,6,4),p.clone().addScaledVector(normal,.025))
}
// The trunk bends gently into several forked limbs.
const trunk=[vec(0,0,0),vec(-.09,.65,.02),vec(.08,1.40,-.04),vec(.12,2.15,0)]
for(let i=0;i<3;i++) branch(trunk[i],trunk[i+1],.20-i*.036,.16-i*.036,'bark')
for(let i=0;i<10;i++){
  const a=i*Math.PI*2/10+.18*random()
  const start=vec(.05,1.25+random()*.75,0)
  const reach=1.02+random()*.40
  const elbow=vec(Math.cos(a)*reach*.53,2.12+random()*.40,Math.sin(a)*reach*.53)
  const tip=vec(Math.cos(a)*reach,2.62+random()*.72,Math.sin(a)*reach)
  branch(start,elbow,.085,.055,'bark');branch(elbow,tip,.055,.025)
  for(let j=0;j<3;j++){
    const b=a+(j-1)*.75
    const end=tip.clone().add(vec(Math.cos(b)*(.20+random()*.25),.12+random()*.34,Math.sin(b)*(.20+random()*.25)))
    branch(elbow.clone().lerp(tip,.66),end,.025,.009)
    for(let k=0;k<10;k++){
      const p=end.clone().add(vec((random()-.5)*.49,(random()-.5)*.36,(random()-.5)*.49))
      blossom(p)
    }
    for(let k=0;k<3;k++){
      const p=end.clone().add(vec((random()-.5)*.35,-.10-random()*.12,(random()-.5)*.35))
      const dir=vec(Math.cos(b+k*2),.2+random()*.6,Math.sin(b+k*2)).normalize()
      petal(k%2?'leaf':'leafLight',p,dir,up,.18+random()*.09,.052,.04)
    }
  }
}
for(let i=0;i<18;i++) blossom(vec((random()-.5)*.8,3.35+random()*.37,(random()-.5)*.8))
const scene=new T.Scene()
for(const [key,geometries] of Object.entries(parts)){
  const g=mergeGeometries(geometries,false)
  const m=new T.Mesh(g,materials[key]);m.name=key;scene.add(m)
}
const bounds=new T.Box3().setFromObject(scene), center=bounds.getCenter(new T.Vector3())
for(const m of scene.children) m.geometry.translate(-center.x,-bounds.min.y,-center.z)
const final=new T.Box3().setFromObject(scene), size=final.getSize(new T.Vector3())
const glb=await new GLTFExporter().parseAsync(scene,{binary:true})
await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/crossroads-cherry.glb',Buffer.from(glb))
console.log('Cherry size',size.toArray(),'max',Math.max(...size.toArray()))

// A narrow border of flowering azaleas, with curved leaves and stems.
for(const key of Object.keys(parts)) parts[key]=[]
for(let j=0;j<5;j++){
  const z=(j-2)*.58
  const root=vec(0,0,z)
  for(let k=0;k<8;k++){
    const a=k*Math.PI*2/8
    const dir=vec(Math.cos(a),.25+random()*.55,Math.sin(a)).normalize()
    petal(k%2?'leaf':'leafLight',root,dir,up,.21+random()*.10,.060,.055)
  }
  for(let k=0;k<3;k++){
    const p=vec((random()-.5)*.24,.32+random()*.18,z+(random()-.5)*.22)
    branch(root,p,.013,.008,'leaf')
    blossom(p)
  }
}
const bed=new T.Scene()
for(const [key,geometries] of Object.entries(parts)){
  if(!geometries.length)continue
  const m=new T.Mesh(mergeGeometries(geometries,false),materials[key]);m.name=key;bed.add(m)
}
const bb=new T.Box3().setFromObject(bed), bc=bb.getCenter(new T.Vector3())
for(const m of bed.children)m.geometry.translate(-bc.x,-bb.min.y,-bc.z)
const bs=new T.Box3().setFromObject(bed).getSize(new T.Vector3())
const border=await new GLTFExporter().parseAsync(bed,{binary:true})
await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/crossroads-azaleas.glb',Buffer.from(border))
console.log('Azalea border size',bs.toArray(),'max',Math.max(...bs.toArray()))
