/** Generate two lightweight, original forest tree models for the example world. */
import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { writeFile } from 'node:fs/promises'
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(r => { this.result=r; this.onloadend?.() }) }
}
const V=(x,y,z)=>new T.Vector3(x,y,z), up=V(0,1,0)
const materials={
  bark:new T.MeshStandardMaterial({color:0x684738,roughness:.94}),
  barkLight:new T.MeshStandardMaterial({color:0x94684c,roughness:.93}),
  needles:new T.MeshStandardMaterial({color:0x315e4d,roughness:.88,side:T.DoubleSide}),
  tips:new T.MeshStandardMaterial({color:0x527e59,roughness:.87,side:T.DoubleSide}),
  shade:new T.MeshStandardMaterial({color:0x244b42,roughness:.93,side:T.DoubleSide}),
}
function build(seed,compact){
  let state=seed
  const rand=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296}
  const parts=Object.fromEntries(Object.keys(materials).map(k=>[k,[]]))
  function add(k,g){if(g.index)g=g.toNonIndexed();for(const a of Object.keys(g.attributes))if(!['position','normal'].includes(a))g.deleteAttribute(a);parts[k].push(g)}
  function branch(k,a,b,r0,r1,sides=7){
    const d=b.clone().sub(a), q=new T.Quaternion().setFromUnitVectors(up,d.clone().normalize())
    const g=new T.CylinderGeometry(r1,r0,d.length(),sides)
    g.applyQuaternion(q);g.translate(...a.clone().add(b).multiplyScalar(.5).toArray());add(k,g)
  }
  // An irregular, folded spray, with a raised spine and pointed drooping tips.
  function spray(key,start,end,width){
    const along=end.clone().sub(start), side=V(-along.z,0,along.x).normalize()
    const pos=[],idx=[]
    for(let i=0;i<=4;i++){
      const t=i/4,p=start.clone().lerp(end,t)
      const w=width*Math.sin(Math.PI*(.03+.94*t))*(.82+.30*rand())
      for(let j=0;j<3;j++){
        const u=j-1, v=p.clone().addScaledVector(side,u*w)
        v.y+=(1-Math.abs(u))*width*.42*Math.sin(Math.PI*t)-Math.abs(u)*width*.20
        pos.push(...v.toArray())
        if(i<4&&j<2){const n=i*3+j;idx.push(n,n+1,n+3,n+1,n+4,n+3)}
      }
    }
    const g=new T.BufferGeometry();g.setIndex(idx);g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.computeVertexNormals();add(key,g)
  }
  const h=compact?5.8:7.3
  branch('bark',V(0,0,0),V(.04,h*.94,0),.30,.035,9)
  for(let i=0;i<5;i++){
    const a=i*Math.PI*2/5
    branch('bark',V(Math.cos(a)*.56,.025,Math.sin(a)*.56),V(0,.68,0),.09,.15,6)
  }
  // Fine bark strips catch light along the exposed lower trunk.
  for(let i=0;i<6;i++){
    const a=i*Math.PI/3
    branch('barkLight',V(Math.cos(a)*.26,.12,Math.sin(a)*.26),
      V(Math.cos(a)*.17,1.3,Math.sin(a)*.17),.025,.009,5)
  }
  const tiers=compact?6:8
  for(let tier=0;tier<tiers;tier++){
    const t=tier/tiers, y=h*(.25+.68*t), radius=(compact?1.95:2.55)*(1-t*.84)
    const count=tier>tiers-3?5:7
    for(let j=0;j<count;j++){
      const a=j*Math.PI*2/count+tier*2.399+rand()*.16
      const dx=Math.cos(a),dz=Math.sin(a), r=radius*(.86+.25*rand())
      const root=V(0,y+.14,0), tip=V(dx*r,y-.12-r*.13,dz*r)
      branch('bark',root,tip,.05*(1-t)+.014,.009,5)
      const mid=root.clone().lerp(tip,.42);mid.y+=.16
      spray(tier%3===0?'shade':'needles',root,tip,r*.31)
      for(const s of [-1,1]){
        const b=a+s*.48
        const e=V(dx*r*.49+Math.cos(b)*r*.58,y-.15-r*.11,dz*r*.49+Math.sin(b)*r*.58)
        spray(j%3===0?'tips':'needles',mid,e,r*.19)
      }
    }
  }
  spray('tips',V(0,h*.88,0),V(.03,h,0),.14)
  const scene=new T.Scene()
  for(const [key,gs] of Object.entries(parts)){
    const mesh=new T.Mesh(mergeGeometries(gs,false),materials[key]);mesh.name=key;scene.add(mesh)
  }
  const bounds=new T.Box3().setFromObject(scene),center=bounds.getCenter(V(0,0,0))
  // Match the runtime's centered model normalization. Base remains at y=0.
  for(const m of scene.children)m.geometry.translate(-center.x,-bounds.min.y,-center.z)
  return scene
}
for(const [file,seed,compact] of [['forest-fir',713,false],['cedar',419,true]]){
  const scene=build(seed,compact)
  const size=new T.Box3().setFromObject(scene).getSize(V(0,0,0))
  const glb=await new GLTFExporter().parseAsync(scene,{binary:true})
  await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/'+file+'.glb',Buffer.from(glb))
  console.log(file, 'size',size.toArray(),'bytes',glb.byteLength)
}

// A compact flowering shrub for village planters.
function buildShrub(){
  let state=811
  const rand=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296}
  const mats={
    wood:materials.bark,
    leaf:new T.MeshStandardMaterial({color:0x427b4c,roughness:.8,side:T.DoubleSide}),
    light:new T.MeshStandardMaterial({color:0x74a65e,roughness:.82,side:T.DoubleSide}),
    pink:new T.MeshStandardMaterial({color:0xd779a8,roughness:.65,side:T.DoubleSide}),
    heart:new T.MeshStandardMaterial({color:0xf1c372,roughness:.72}),
  }
  const parts=Object.fromEntries(Object.keys(mats).map(k=>[k,[]]))
  function add(k,g){if(g.index)g=g.toNonIndexed();for(const a of Object.keys(g.attributes))if(!['position','normal'].includes(a))g.deleteAttribute(a);parts[k].push(g)}
  function stem(a,b,r,s){
    const d=b.clone().sub(a),q=new T.Quaternion().setFromUnitVectors(up,d.clone().normalize())
    const g=new T.CylinderGeometry(s,r,d.length(),5)
    g.applyQuaternion(q);g.translate(...a.clone().add(b).multiplyScalar(.5).toArray());add('wood',g)
  }
  function leaf(k,a,b,width){
    const d=b.clone().sub(a),side=V(-d.z,0,d.x).normalize()
    const mid=a.clone().lerp(b,.48),ridge=mid.clone();ridge.y+=width*.42
    const l=mid.clone().addScaledVector(side,width),r=mid.clone().addScaledVector(side,-width)
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute([...a.toArray(),...l.toArray(),...ridge.toArray(),...r.toArray(),...b.toArray()],3))
    g.setIndex([0,1,2,0,2,3,1,4,2,2,4,3]);g.computeVertexNormals();add(k,g)
  }
  function flower(p){
    for(let i=0;i<5;i++){
      const a=i*Math.PI*2/5, d=V(Math.cos(a),0,Math.sin(a))
      const q=p.clone().addScaledVector(d,.12);q.y+=.045
      leaf('pink',p,q,.055)
    }
    const g=new T.OctahedronGeometry(.035);g.translate(p.x,p.y+.02,p.z);add('heart',g)
  }
  for(let i=0;i<12;i++){
    const a=i*2.39996, r=.25+.42*Math.sqrt(i/12),h=.65+.35*rand()
    const end=V(Math.cos(a)*r,h,Math.sin(a)*r),root=V(0,.01,0)
    stem(root,end,.035,.012)
    for(let j=0;j<4;j++){
      const t=.32+j*.15,base=root.clone().lerp(end,t)
      for(const sign of [-1,1]){
        const b=a+sign*(.7+rand()*.45)
        const tip=base.clone().add(V(Math.cos(b)*.23,.12+rand()*.06,Math.sin(b)*.23))
        leaf(j%2?'light':'leaf',base,tip,.085)
      }
    }
    if(i%3!==0)flower(end)
  }
  const scene=new T.Scene()
  for(const [k,gs] of Object.entries(parts)){
    const mesh=new T.Mesh(mergeGeometries(gs,false),mats[k]);mesh.name=k;scene.add(mesh)
  }
  const bounds=new T.Box3().setFromObject(scene),center=bounds.getCenter(V(0,0,0))
  for(const m of scene.children)m.geometry.translate(-center.x,-bounds.min.y,-center.z)
  return scene
}
const shrub=buildShrub()
const shrubSize=new T.Box3().setFromObject(shrub).getSize(V(0,0,0))
// Keep the exported asset Y-dominant so the runtime's Z-up detection is stable.
for(const mesh of shrub.children)mesh.geometry.rotateX(Math.PI/2)
const shrubGlb=await new GLTFExporter().parseAsync(shrub,{binary:true})
await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/flowering-shrub.glb',Buffer.from(shrubGlb))
console.log('flowering-shrub size',shrubSize.toArray(),'bytes',shrubGlb.byteLength)
