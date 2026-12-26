/** Sculpt the six-legged Nox Hollow walker. Y is up, the face points +Z.
 * The exported GLB has its base at y=0 and is centered on the XZ footprint.
 */
import * as T from 'three'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { writeFile, mkdir } from 'node:fs/promises'
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(r=>{this.result=r;this.onloadend?.()}) }
}
const V=(x,y,z)=>new T.Vector3(x,y,z), Q=()=>new T.Quaternion(), Y=V(0,1,0)
const materials={
  shell:new T.MeshStandardMaterial({color:0x34304e,metalness:.55,roughness:.31,side:T.DoubleSide}),
  plate:new T.MeshStandardMaterial({color:0x50436c,metalness:.48,roughness:.29,side:T.DoubleSide}),
  ridge:new T.MeshStandardMaterial({color:0x8263a2,metalness:.52,roughness:.28}),
  joint:new T.MeshStandardMaterial({color:0x252b3e,metalness:.62,roughness:.36}),
  gold:new T.MeshStandardMaterial({color:0xb49369,metalness:.72,roughness:.29}),
  teal:new T.MeshStandardMaterial({color:0x5cddc6,emissive:0x158e82,emissiveIntensity:1.0,metalness:.3,roughness:.24}),
  eye:new T.MeshStandardMaterial({color:0x318e91,emissive:0x13646c,emissiveIntensity:.65,metalness:.58,roughness:.18}),
  lens:new T.MeshStandardMaterial({color:0x72cfc7,emissive:0x1e6e72,emissiveIntensity:.5,metalness:.5,roughness:.22}),
  membrane:new T.MeshStandardMaterial({color:0xa878b6,metalness:.25,roughness:.42}),
}
const parts=Object.fromEntries(Object.keys(materials).map(k=>[k,[]]))
function add(k,g,p=V(0,0,0),q=Q(),s=V(1,1,1)){
  g.applyMatrix4(new T.Matrix4().compose(p,q,s))
  if(g.index)g=g.toNonIndexed()
  for(const a of Object.keys(g.attributes))if(a!=='position'&&a!=='normal')g.deleteAttribute(a)
  parts[k].push(g)
}
function ball(k,p,s,q=Q()){add(k,new T.SphereGeometry(1,32,20),p,q,s)}
function bead(k,p,s){add(k,new T.IcosahedronGeometry(1,1),p,Q(),s)}
function rod(k,a,b,r1,r2=r1){
  const d=b.clone().sub(a), q=Q().setFromUnitVectors(Y,d.clone().normalize())
  add(k,new T.CylinderGeometry(r2,r1,d.length(),12),a.clone().add(b).multiplyScalar(.5),q)
}
function tube(k,points,r){
  add(k,new T.TubeGeometry(new T.CatmullRomCurve3(points),Math.max(16,points.length*2),r,8,false))
}
function ring(k,p,rx,ry,r,plane='xy'){
  const points=[]
  for(let i=0;i<=48;i++){
    const a=2*Math.PI*i/48
    points.push(plane==='xz'?V(p.x+rx*Math.cos(a),p.y,p.z+ry*Math.sin(a)):
      plane==='yz'?V(p.x,p.y+rx*Math.cos(a),p.z+ry*Math.sin(a)):
      V(p.x+rx*Math.cos(a),p.y+ry*Math.sin(a),p.z))
  }
  tube(k,points,r)
}
// Tapered organic struts with continuously varying elliptical sections.
function strut(k,points,radius,flatten=1){
  const curve=new T.CatmullRomCurve3(points), n=28, sides=14
  const frames=curve.computeFrenetFrames(n,false), vertices=[],idx=[]
  for(let i=0;i<=n;i++){
    const t=i/n,p=curve.getPointAt(t),r=radius(t)
    for(let j=0;j<sides;j++){
      const a=2*Math.PI*j/sides
      const q=p.clone().addScaledVector(frames.normals[i],Math.cos(a)*r)
        .addScaledVector(frames.binormals[i],Math.sin(a)*r*flatten)
      vertices.push(...q.toArray())
      if(i<n){const u=i*sides+j,v=i*sides+(j+1)%sides;idx.push(u,v,u+sides,v,v+sides,u+sides)}
    }
  }
  const g=new T.BufferGeometry();g.setIndex(idx);g.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  g.computeVertexNormals();add(k,g)
  return curve
}
// Abdomen and soft, segmented underside.
ball('membrane',V(0,9.3,-1.2),V(4.0,2.7,5.25))
ball('joint',V(0,10.15,-1.3),V(4.35,2.55,5.4))
for(let j=0;j<7;j++){
  const z=-5.7+j*1.25, f=Math.sqrt(Math.max(.12,1-((z+1.3)/5.5)**2))
  const p=[]
  for(let i=0;i<=16;i++){
    const a=-1.38+2.76*i/16
    p.push(V(4.05*f*Math.sin(a),9.35-2.55*f*Math.cos(a),z))
  }
  tube(j%2?'ridge':'gold',p,.08)
}
// Overlapping dorsal scutes follow the ellipsoid, with raised central ridges.
const cx=0,cy=10.65,cz=-1.25,rx=4.55,ry=2.8,rz=5.55
ball('shell',V(cx,cy,cz),V(rx,ry,rz))
function shellPoint(theta,phi,lift=0){
  return V((rx+lift)*Math.sin(phi)*Math.cos(theta),
    cy+(ry+lift)*Math.cos(phi),cz+(rz+lift)*Math.sin(phi)*Math.sin(theta))
}
for(let row=0;row<5;row++){
  const lo=.15+row*.27, hi=Math.min(1.64,lo+.36), count= row===0?8:12
  for(let j=0;j<count;j++){
    const a=2*Math.PI*(j+(row%2)*.5)/count, da=Math.PI*2/count*.46
    const verts=[],indices=[],outline=[]
    for(let u=0;u<=8;u++)for(let v=0;v<=8;v++){
      const t=u/8,w=v/8,ph=lo+(hi-lo)*t
      const width=da*(.82+.18*Math.sin(Math.PI*t)),th=a+(2*w-1)*width
      const lift=.065+.16*Math.sin(Math.PI*t)*Math.sin(Math.PI*w)
      verts.push(...shellPoint(th,ph,lift).toArray())
      if(u<8&&v<8){const k=u*9+v;indices.push(k,k+1,k+9,k+1,k+10,k+9)}
    }
    const g=new T.BufferGeometry();g.setIndex(indices);g.setAttribute('position',new T.Float32BufferAttribute(verts,3));g.computeVertexNormals()
    add((j+row)%3===0?'shell':'plate',g)
    for(let u=0;u<=12;u++){const t=u/12;outline.push(shellPoint(a-da*(.82+.18*Math.sin(Math.PI*t)),lo+(hi-lo)*t,.09))}
    tube(row===4?'gold':'ridge',outline,.045)
    if(row===3 && j%2===0){
      const ps=[]
      for(let u=0;u<=8;u++)ps.push(shellPoint(a,lo+(hi-lo)*(.15+.65*u/8),.25))
      tube('teal',ps,.045)
    }
  }
}
// Rear dorsal crest, swept back rather than floating cones.
for(let j=0;j<4;j++){
  const z=-4.9+j*1.8, f=Math.sqrt(Math.max(.1,1-((z-cz)/rz)**2)),y=cy+ry*f
  strut('ridge',[V(0,y-.12,z+.18),V(0,y+.42,z),V(0,y+.8,z-.5)],t=>.34*(1-t)+.015,.52)
}
// Six articulated limbs. Tapered femurs, armor, hinge disks and broad toes.
for(const side of [-1,1]) for(let i=0;i<3;i++){
  const z=-5.0+i*4.1
  const hip=V(side*3.1,9.8,z), knee=V(side*(6.5+(i===1?.4:0)),6.15,z+(i-1)*.8)
  const ankle=V(side*(8.0+(i===1?.5:0)),1.12,z+(i-1)*1.45)
  ball('joint',hip,V(1.03,1.03,1.03))
  strut('shell',[hip,V(side*5.2,8.5,z),knee],t=>.72-.20*t,.83)
  strut('ridge',[hip.clone().add(V(0,.52,0)),V(side*5.2,9.0,z),knee.clone().add(V(0,.4,0))],t=>.19*(1-t)+.05)
  ball('joint',knee,V(.91,.85,.90))
  const axis=V(side,0,0)
  rod('gold',knee.clone().addScaledVector(axis,.70),knee.clone().addScaledVector(axis,.88),.51)
  rod('teal',knee.clone().addScaledVector(axis,.88),knee.clone().addScaledVector(axis,.92),.27)
  strut('plate',[knee,V(side*(7.4+(i===1?.3:0)),3.9,z+(i-1)*1.2),ankle],t=>.61*(1-t)+.33,.81)
  strut('ridge',[knee.clone().add(V(side*.43,0,0)),V(side*7.9,3.8,z+(i-1)*1.2),ankle.clone().add(V(side*.2,0,0))],t=>.12*(1-t)+.035)
  ball('joint',ankle,V(.53,.48,.56))
  const foot=V(ankle.x+side*.25,.45,ankle.z)
  ball('shell',foot,V(1.02,.45,.83))
  ball('gold',V(foot.x,.23,foot.z),V(.90,.20,.71))
  for(let j=-1;j<=1;j++){
    const a=V(foot.x+side*.36,.40,foot.z+j*.45),b=V(foot.x+side*(1.07-Math.abs(j)*.12),.20,foot.z+j*.56)
    strut('ridge',[a,a.clone().lerp(b,.5).add(V(0,.08,0)),b],t=>.20*(1-t)+.045)
  }
}
// Neck and helmet.
ball('membrane',V(0,9.8,3.35),V(2.4,1.95,2.4))
ball('shell',V(0,10.25,5.1),V(3.05,2.38,2.5))
ball('plate',V(0,11.75,5.15),V(2.35,.86,2.05))
ring('gold',V(0,10.0,5.1),3.02,2.44,.095,'xz')
for(const side of [-1,1]){
  const eye=V(side*1.73,10.5,6.85)
  ball('joint',eye,V(1.2,1.31,.86))
  ring('gold',V(eye.x,eye.y,7.36),1.02,1.12,.105)
  ball('eye',V(eye.x,eye.y,7.23),V(.94,1.05,.72))
  // Compound eye facets are arranged over the curved lens.
  for(let row=-3;row<=3;row++)for(let col=-3;col<=3;col++){
    const x=(col+(row%2)*.5)*.24,y=row*.24, r2=x*x/.78**2+y*y/.92**2
    if(r2>.90)continue
    const z=7.23+.72*Math.sqrt(1-r2)
    bead((row+col)%5===0?'teal':'lens',V(eye.x+x,eye.y+y,z),V(.105,.105,.07))
  }
  // Jointed mandibles curl forward and inward.
  const a=V(side*1.35,8.9,6.75),b=V(side*1.45,8.3,7.95),c=V(side*.48,8.0,8.95)
  ball('gold',a,V(.44,.44,.44))
  strut('plate',[a,b,c],t=>.42*(1-t)+.035,.74)
  tube('teal',[a.clone().add(V(0,.24,0)),b.clone().add(V(0,.2,0)),c],.05)
  for(let j=0;j<3;j++){
    const p=b.clone().lerp(c,(j+1)/4)
    rod('gold',p,p.clone().add(V(-side*.16,-.05,-.2)),.10,.015)
  }
  // Curving sensory antennae with a segmented gold socket.
  const root=V(side*1.35,12.05,5.3),tip=V(side*3.0,15.55,6.25)
  ball('gold',root,V(.43,.34,.43))
  strut('ridge',[root,V(side*2.35,14.2,5.65),tip],t=>.20*(1-t)+.085)
  ball('teal',tip,V(.36,.52,.36))
  ring('gold',tip,.39,.39,.045,'xz')
}
const scene=new T.Scene()
for(const [k,gs] of Object.entries(parts)){
  const mesh=new T.Mesh(mergeVertices(mergeGeometries(gs,false)),materials[k]);mesh.name=k;scene.add(mesh)
}
const bounds=new T.Box3().setFromObject(scene),center=bounds.getCenter(V(0,0,0))
for(const m of scene.children)m.geometry.translate(-center.x,-bounds.min.y,-center.z)
const final=new T.Box3().setFromObject(scene),size=final.getSize(V(0,0,0))
const glb=await new GLTFExporter().parseAsync(scene,{binary:true})
await mkdir('public/exampleWorlds/self_hunt_rebuild/assets',{recursive:true})
await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/nox-walker.glb',Buffer.from(glb))
console.log('Raw XZ center',center.x,center.z)
console.log('Foot pad centers',[-1,1].flatMap(side=>[0,1,2].map(i=>[side*(8+(i===1?.5:0)+.25)-center.x,.45-bounds.min.y,-5+i*4.1+(i-1)*1.45-center.z])))
console.log('Nox walker bounds',final.min.toArray(),final.max.toArray(),'size',size.toArray(),'max',Math.max(...size.toArray()))
