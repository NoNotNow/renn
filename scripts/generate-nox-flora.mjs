/** Build a sculptural alien blossom for the Nox Hollow gardens. */
import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { writeFile } from 'node:fs/promises'
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(r => { this.result=r; this.onloadend?.() }) }
}
const V=(x,y,z)=>new T.Vector3(x,y,z)
const materials={
  leaf:new T.MeshStandardMaterial({color:0x398d83,metalness:.28,roughness:.36,side:T.DoubleSide}),
  petal:new T.MeshStandardMaterial({color:0xa275d1,emissive:0x381a51,emissiveIntensity:.32,metalness:.25,roughness:.34,side:T.DoubleSide}),
  vein:new T.MeshStandardMaterial({color:0x6be0ce,emissive:0x258c83,emissiveIntensity:.85,roughness:.3}),
  seed:new T.MeshStandardMaterial({color:0xf2abda,emissive:0xa04482,emissiveIntensity:.85,metalness:.18,roughness:.26}),
}
const parts=Object.fromEntries(Object.keys(materials).map(k=>[k,[]]))
function add(key,g){ if(g.index)g=g.toNonIndexed(); for(const a of Object.keys(g.attributes))if(!['position','normal'].includes(a))g.deleteAttribute(a); parts[key].push(g) }
function tube(key,points,r){add(key,new T.TubeGeometry(new T.CatmullRomCurve3(points),24,r,6,false))}
function bulb(key,p,scale){const g=new T.OctahedronGeometry(1,1);g.scale(...scale);g.translate(...p.toArray());add(key,g)}
// A folded surface follows the outward arc of each leaf or petal.
function blade(key,angle,base,height,reach,width,twist){
  const pos=[],idx=[],spine=[]
  for(let i=0;i<=16;i++){
    const t=i/16,a=angle+twist*t, r=reach*Math.sin(t*Math.PI*.48)
    const p=V(Math.cos(a)*r,base+height*t,Math.sin(a)*r)
    const side=V(-Math.sin(a),0,Math.cos(a))
    const w=width*Math.pow(Math.sin(Math.PI*t),.8)
    spine.push(p.clone().add(V(0,.035*Math.sin(Math.PI*t),0)))
    for(let j=0;j<5;j++){
      const u=(j-2)/2, q=p.clone().addScaledVector(side,u*w)
      q.y+=.12*(1-u*u)*Math.sin(Math.PI*t)
      pos.push(...q.toArray())
      if(i<16&&j<4){const k=i*5+j;idx.push(k,k+1,k+5,k+1,k+6,k+5)}
    }
  }
  const g=new T.BufferGeometry();g.setIndex(idx);g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.computeVertexNormals();add(key,g)
  tube('vein',spine.slice(1,-1),.018)
}
tube('leaf',[V(0,0,0),V(.09,.8,0),V(-.08,1.6,.03),V(0,2.4,0)],.085)
for(let i=0;i<6;i++)blade('leaf',i*Math.PI/3,0.12,1.05+(i%2)*.34,.83,.21,.42)
for(let i=0;i<7;i++)blade('petal',i*Math.PI*2/7,1.65,.96,.68,.21,-.35)
bulb('seed',V(0,2.38,0),[.22,.44,.22])
for(let i=0;i<3;i++){
  const a=i*Math.PI*2/3, c=Math.cos(a),s=Math.sin(a)
  const tip=V(c*.76,1.83,s*.76)
  tube('vein',[V(0,.62,0),V(c*.39,1.62,s*.39),V(c*.68,2.04,s*.68),tip],.034)
  bulb('seed',tip,[.13,.22,.13])
}
const scene=new T.Scene()
for(const [key,gs] of Object.entries(parts)){
  const m=new T.Mesh(mergeGeometries(gs,false),materials[key]);m.name=key;scene.add(m)
}
const b=new T.Box3().setFromObject(scene),center=b.getCenter(V(0,0,0))
for(const m of scene.children)m.geometry.translate(-center.x,-b.min.y,-center.z)
console.log('Flora size',new T.Box3().setFromObject(scene).getSize(V(0,0,0)).toArray())
const glb=await new GLTFExporter().parseAsync(scene,{binary:true})
await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/nox-bloom.glb',Buffer.from(glb))
