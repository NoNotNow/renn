/** Build the original biomechanical portal garden for Nox Hollow. */
import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { writeFile } from 'node:fs/promises'
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(r => { this.result=r; this.onloadend?.() }) }
}
const V=(x,y,z)=>new T.Vector3(x,y,z), up=V(0,1,0)
const materials={
  shell:new T.MeshStandardMaterial({color:0x39314e,metalness:.65,roughness:.27}),
  edge:new T.MeshStandardMaterial({color:0x8462aa,metalness:.65,roughness:.3}),
  teal:new T.MeshStandardMaterial({color:0x37b9b2,emissive:0x127b7c,emissiveIntensity:1.1,metalness:.4,roughness:.25}),
  pink:new T.MeshStandardMaterial({color:0xd779b8,emissive:0x762c69,emissiveIntensity:.8,metalness:.35,roughness:.3}),
  leaf:new T.MeshStandardMaterial({color:0x435277,metalness:.55,roughness:.35,side:T.DoubleSide}),
  glass:new T.MeshStandardMaterial({color:0x80e4dc,emissive:0x247e85,emissiveIntensity:.65,metalness:.35,roughness:.22,flatShading:true}),
}
const parts=Object.fromEntries(Object.keys(materials).map(k=>[k,[]]))
const Q=()=>new T.Quaternion()
function add(key,geometry,p=V(0,0,0),q=Q(),scale=V(1,1,1)){
  geometry.applyMatrix4(new T.Matrix4().compose(p,q,scale))
  for(const a of Object.keys(geometry.attributes))if(a!=='position'&&a!=='normal')geometry.deleteAttribute(a)
  if(geometry.index)geometry=geometry.toNonIndexed()
  parts[key].push(geometry)
}
function disc(key,r,h,y,sides=64){add(key,new T.CylinderGeometry(r,r,h,sides),V(0,y,0))}
function ring(key,r,t,y,q=new T.Quaternion().setFromAxisAngle(V(1,0,0),Math.PI/2),p=V(0,y,0)){
  add(key,new T.TorusGeometry(r,t,8,96),p,q)
}
function rod(key,a,b,r0,r1=r0){
  const d=b.clone().sub(a), q=Q().setFromUnitVectors(up,d.clone().normalize())
  add(key,new T.CylinderGeometry(r1,r0,d.length(),8),a.clone().add(b).multiplyScalar(.5),q)
}
// Fluted tapered ribs along a curve, with alternating longitudinal ridges.
function rib(key,points,radius,flatten=1){
  const curve=new T.CatmullRomCurve3(points), n=40, sides=12, f=curve.computeFrenetFrames(n,false)
  const pos=[],idx=[]
  for(let i=0;i<=n;i++){
    const t=i/n,p=curve.getPointAt(t),r=radius(t)
    for(let j=0;j<sides;j++){
      const a=j*Math.PI*2/sides, flute=j%2 ? .82 : 1
      const v=p.clone().addScaledVector(f.normals[i],Math.cos(a)*r*flute)
        .addScaledVector(f.binormals[i],Math.sin(a)*r*flute*flatten)
      pos.push(...v.toArray())
      if(i<n){const u=i*sides+j,w=i*sides+(j+1)%sides;idx.push(u,w,u+sides,w,w+sides,u+sides)}
    }
  }
  const g=new T.BufferGeometry();g.setIndex(idx)
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.computeVertexNormals();add(key,g)
  return curve
}
disc('shell',7.45,.24,.12)
disc('edge',7.22,.10,.27)
disc('shell',7.08,.06,.34)
ring('teal',7.17,.045,.33);ring('pink',6.73,.035,.385)
ring('edge',4.15,.07,.39);ring('teal',3.93,.035,.39)
for(let i=0;i<48;i++){
  const a=i*Math.PI*2/48, c=Math.cos(a),s=Math.sin(a)
  rod(i%4?'edge':'teal',V(6.78*c,.39,6.78*s),V(7.05*c,.39,7.05*s),.026)
}
// Two interwoven arch ribs, rooted at separate sockets.
for(const side of [-1,1]){
  const x=side*5.25
  add('edge',new T.CylinderGeometry(.76,.95,.48,12),V(x,.58,0))
  add('shell',new T.CylinderGeometry(.61,.72,.26,12),V(x,.87,0))
  const points=[V(x,.88,0),V(side*5.1,3.8,side*.4),V(side*3.4,6.7,side*.65),
    V(side*1.25,8.75,side*.34),V(0,9.30,0)]
  const curve=rib('shell',points,t=>.48+.26*Math.sin(Math.PI*t)-.21*t,.82)
  const edgePts=[]
  for(let j=0;j<=12;j++){const p=curve.getPointAt(j/12);p.z+=.60*(1-.15*j/12);edgePts.push(p)}
  rib('teal',edgePts,t=>.052*(1-.65*t))
  const rear=[V(x,.82,-1.15),V(side*4.4,3.4,-1.5),V(side*2.7,6.8,-1.05),V(0,9.3,0)]
  rib('edge',rear,t=>.22*(1-.55*t))
  for(let j=1;j<=6;j++){
    const t=j/8,p=curve.getPointAt(t)
    rod('edge',p.clone().add(V(0,0,-.12)),p.clone().add(V(0,0,-1.05)),.085)
    add('pink',new T.OctahedronGeometry(.15),p.clone().add(V(0,0,.45)))
  }
}
// Suspended faceted seed, tether and gyroscopic rings.
rod('edge',V(0,9.3,0),V(0,7.65,0),.09,.055)
add('glass',new T.OctahedronGeometry(1,1),V(0,6.65,0),Q(),V(.64,1.08,.64))
ring('pink',1.08,.07,6.65,new T.Quaternion().setFromEuler(new T.Euler(.9,.2,.3)),V(0,6.65,0))
ring('teal',1.27,.045,6.65,new T.Quaternion().setFromEuler(new T.Euler(1.7,-.4,.4)),V(0,6.65,0))
// Alien fronds around the edge. Each leaf has a curved ridge and luminous vein.
for(let i=0;i<12;i++){
  const a=i*Math.PI*2/12, x=5.75*Math.cos(a),z=5.75*Math.sin(a)
  if(Math.abs(z)<2.1)continue
  add('edge',new T.CylinderGeometry(.35,.47,.21,10),V(x,.46,z))
  for(let j=0;j<3;j++){
    const b=a+(j-1)*.92, dx=Math.cos(b),dz=Math.sin(b),h=1.0+.33*((i+j)%3)
    const p0=V(x,.56,z),p1=V(x+dx*.16,.56+h*.55,z+dz*.16),p2=V(x+dx*.62,.56+h,z+dz*.62)
    rib('leaf',[p0,p1,p2],t=>.025+.26*Math.sin(Math.PI*t),.33)
    rib(j===1?'pink':'teal',[p0,p1.clone().add(V(0,0,.035)),p2],t=>.025*(1-t)+.003)
  }
  const tip=V(x,.95+((i%3)*.16),z)
  add('glass',new T.OctahedronGeometry(.17),tip,Q(),V(1,2.1,1))
}
const scene=new T.Scene()
for(const [key,geometries] of Object.entries(parts)){
  const m=new T.Mesh(mergeGeometries(geometries,false),materials[key]);m.name=key;scene.add(m)
}
const bounds=new T.Box3().setFromObject(scene),center=bounds.getCenter(V(0,0,0))
for(const m of scene.children)m.geometry.translate(-center.x,-bounds.min.y,-center.z)
const size=new T.Box3().setFromObject(scene).getSize(V(0,0,0))
const glb=await new GLTFExporter().parseAsync(scene,{binary:true})
await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/nox-portal-garden.glb',Buffer.from(glb))
console.log('Portal size',size.toArray(),'max',Math.max(...size.toArray()))
