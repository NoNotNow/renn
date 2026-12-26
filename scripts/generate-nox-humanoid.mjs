/** Original Nox Hollow chitin humanoid. Y-up, +Z faces forward. */
import * as T from 'three'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { writeFile } from 'node:fs/promises'
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(r=>{this.result=r;this.onloadend?.()}) }
}
const V=(x,y,z)=>new T.Vector3(x,y,z), up=V(0,1,0), Q=()=>new T.Quaternion()
const mat=(color,metalness,roughness,extra={})=>new T.MeshStandardMaterial({color,metalness,roughness,...extra})
const materials={
  skin:mat(0x28213c,.36,.43),
  shell:mat(0x493264,.55,.31),
  plate:mat(0x67488a,.5,.28),
  ridge:mat(0x8966ae,.48,.29),
  joint:mat(0x272a40,.55,.39),
  gold:mat(0xb99a64,.7,.27),
  teal:mat(0x45c6bc,.34,.23,{emissive:0x16877d,emissiveIntensity:.7}),
  eye:mat(0x7fffe2,.3,.16,{emissive:0x28bca7,emissiveIntensity:1.15}),
  dark:mat(0x181a30,.38,.26),
}
const parts=Object.fromEntries(Object.keys(materials).map(k=>[k,[]]))
function add(k,g,p=V(0,0,0),q=Q(),s=V(1,1,1)){
  g.applyMatrix4(new T.Matrix4().compose(p,q,s))
  if(g.index)g=g.toNonIndexed()
  for(const a of Object.keys(g.attributes))if(!['position','normal'].includes(a))g.deleteAttribute(a)
  parts[k].push(g)
}
const rot=(x,y,z)=>Q().setFromEuler(new T.Euler(x,y,z))
function orb(k,p,s,q=Q()){add(k,new T.SphereGeometry(1,16,12),p,q,V(...s))}
function line(k,pts,r,steps=22){
  add(k,new T.TubeGeometry(new T.CatmullRomCurve3(pts),steps,r,7,false))
}
function rod(k,a,b,r0,r1){
  const d=b.clone().sub(a),q=Q().setFromUnitVectors(up,d.clone().normalize())
  add(k,new T.CylinderGeometry(r1,r0,d.length(),10),a.clone().add(b).multiplyScalar(.5),q)
}
function ring(k,p,axis,r,t){
  const q=Q().setFromUnitVectors(V(0,0,1),axis.clone().normalize())
  add(k,new T.TorusGeometry(r,t,8,32),p,q)
}
// Swept elliptical anatomy. Radius curves are independent of the centerline.
function loft(k,points,radii,steps=24,sides=16){
  const c=new T.CatmullRomCurve3(points)
  const rc=new T.CatmullRomCurve3(radii.map(([a,b],i)=>V(a,b,i*.1)))
  const pos=[],idx=[]
  for(let i=0;i<=steps;i++){
    const t=i/steps,p=c.getPointAt(t),r=rc.getPoint(t)
    const tangent=c.getTangentAt(t)
    const width=V(1,0,0).addScaledVector(tangent,-tangent.x).normalize()
    const depth=new T.Vector3().crossVectors(tangent,width).normalize()
    for(let j=0;j<sides;j++){
      const a=j*2*Math.PI/sides
      const v=p.clone().addScaledVector(width,Math.cos(a)*Math.max(.006,r.x))
        .addScaledVector(depth,Math.sin(a)*Math.max(.006,r.y))
      pos.push(...v.toArray())
      if(i<steps){const n=i*sides+j,m=i*sides+(j+1)%sides;idx.push(n,m,n+sides,m,m+sides,n+sides)}
    }
  }
  const g=new T.BufferGeometry();g.setIndex(idx);g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.computeVertexNormals();add(k,g)
}
// Shield-shaped shell panels with a raised medial keel and traced rim.
function shield(k,center,width,height,depth,tilt=0,trim=true){
  const n=14,m=8,pos=[],idx=[],left=[],right=[],mid=[]
  const q=rot(0,0,tilt)
  const transform=v=>v.applyQuaternion(q).add(center)
  for(let i=0;i<=n;i++){
    const t=i/n, w=width*(.03+.97*Math.pow(Math.sin(Math.PI*t),.67))*(1.15-.3*t)
    const y=height*(t-.5)
    for(let j=0;j<=m;j++){
      const u=j/m*2-1
      const p=transform(V(u*w,y,depth*(1-u*u)*Math.sin(Math.PI*t)))
      pos.push(...p.toArray())
      if(j===0)left.push(p)
      if(j===m)right.push(p)
      if(j===m/2)mid.push(p)
      if(i<n&&j<m){const a=i*(m+1)+j;idx.push(a,a+1,a+m+1,a+1,a+m+2,a+m+1)}
    }
  }
  const g=new T.BufferGeometry();g.setIndex(idx);g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.computeVertexNormals();add(k,g)
  if(trim){line('gold',left,.018,18);line('gold',right,.018,18)}
  line('ridge',mid,.022,18)
}
// Feet and digitigrade lower legs.
for(const s of [-1,1]){
  const hip=V(s*.57,4.76,0),knee=V(s*.80,3.38,.22),ankle=V(s*.83,1.05,-.16)
  orb('joint',hip,[.38,.39,.39])
  loft('skin',[hip,V(s*.73,4.13,.14),knee],[[.36,.40],[.43,.46],[.28,.30]])
  shield('plate',V(s*.74,4.12,.47),.31,1.12,.15,-s*.13)
  orb('joint',knee,[.30,.31,.30]);ring('gold',knee.clone().add(V(0,0,.24)),V(0,0,1),.18,.035)
  loft('shell',[knee,V(s*.84,2.38,-.04),ankle],[[.27,.28],[.36,.42],[.22,.25]])
  shield('plate',V(s*.83,2.28,.24),.32,1.83,.18,-s*.025)
  for(let j=0;j<3;j++)line('teal',[V(s*.83-.15,1.71+j*.27,.40),V(s*.83,1.77+j*.27,.46),V(s*.83+.15,1.71+j*.27,.40)],.018,12)
  orb('joint',ankle,[.26,.27,.25])
  orb('shell',V(s*.84,.48,.18),[.39,.42,.71])
  shield('plate',V(s*.84,.60,.59),.29,.50,.10,0,false)
  for(let j=-1;j<=1;j++){
    const x=s*.84+j*.235
    orb('shell',V(x,.26,.68),[.13,.18,.38],rot(-.12,0,0))
    orb('gold',V(x,.22,.96),[.088,.10,.17],rot(-.14,0,0))
  }
}
// Pelvis, waist and tapered rib cage.
orb('skin',V(0,4.84,0),[.72,.47,.47])
loft('skin',[V(0,4.9,0),V(0,5.50,0),V(0,6.45,0),V(0,7.23,-.04)],
  [[.54,.43],[.58,.44],[.87,.53],[.89,.46]],32,20)
for(let i=0;i<4;i++){
  const y=5.28+i*.32
  shield(i%2?'shell':'plate',V(0,y,.40+i*.016),.46+i*.075,.53,.12,0,i===0)
}
// Dorsal mantle, overlapping breast plates and collar.
for(const s of [-1,1]){
  shield('plate',V(s*.43,6.75,.41),.40,1.04,.23,-s*.38)
  line('gold',[V(s*.11,7.27,.37),V(s*.43,7.48,.29),V(s*.95,7.40,.04)],.048)
  for(let i=0;i<3;i++){
    const y=6.16+i*.23
    line('teal',[V(s*.17,y,.57),V(s*.40,y+.10,.60),V(s*(.69+i*.045),y+.19,.42)],.025,15)
  }
}
orb('dark',V(0,6.98,.65),[.22,.37,.11])
orb('teal',V(0,7.00,.735),[.115,.245,.07])
for(let i=0;i<7;i++){
  const y=5.1+i*.36
  orb('plate',V(0,y,-.44),[.29+i*.018,.22,.18])
  add('ridge',new T.ConeGeometry(.15,.43,6),V(0,y+.04,-.66),rot(-Math.PI/2,0,0))
}
rod('joint',V(0,7.15,-.02),V(0,7.86,0),.27,.24)
for(let i=0;i<3;i++)ring('gold',V(0,7.43+i*.13,0),up,.25,.027)
// Shoulder pauldrons, arms, wrist cuffs and individually curved digits.
for(const s of [-1,1]){
  const shoulder=V(s*1.03,7.12,-.02),elbow=V(s*1.49,5.99,.04),wrist=V(s*1.73,5.01,.23)
  orb('joint',shoulder,[.40,.41,.42])
  orb('shell',V(s*1.16,7.23,-.04),[.49,.42,.58],rot(0,0,s*.22))
  shield('plate',V(s*1.20,7.24,.39),.39,.70,.16,-s*.30)
  rod('skin',shoulder,elbow,.32,.22)
  loft('shell',[shoulder.clone().lerp(elbow,.22),shoulder.clone().lerp(elbow,.60),elbow],[[.30,.32],[.31,.30],[.20,.20]])
  orb('joint',elbow,[.24,.25,.24])
  ring('gold',elbow.clone().add(V(0,0,.18)),V(0,0,1),.14,.026)
  loft('shell',[elbow,wrist.clone().lerp(elbow,.45),wrist],[[.22,.22],[.30,.32],[.18,.20]])
  shield('plate',V(s*1.64,5.54,.39),.25,.78,.15,-s*.20)
  ring('gold',wrist,wrist.clone().sub(elbow),.19,.035)
  orb('skin',V(s*1.78,4.77,.27),[.23,.32,.17])
  shield('plate',V(s*1.78,4.80,.41),.18,.37,.07,0,false)
  for(let j=0;j<4;j++){
    const x=s*(1.60+j*.115),y=4.60-Math.sin(j/3*Math.PI)*.07
    const a=V(x,y,.29),b=V(x+s*.045,y-.25,.36),c=V(x+s*.025,y-.42,.47)
    orb('joint',a,[.079,.081,.075]);rod('shell',a,b,.071,.056)
    orb('joint',b,[.058,.064,.058]);rod('plate',b,c,.054,.035)
    rod('gold',c,c.clone().add(V(-s*.025,-.07,.05)),.036,.008)
  }
  const a=V(s*1.58,4.85,.29),b=V(s*1.47,4.65,.44),c=V(s*1.48,4.52,.52)
  rod('shell',a,b,.09,.07);orb('joint',b,[.07,.07,.07]);rod('plate',b,c,.065,.028)
}
// High swept skull, face mask and paired luminous compound eyes.
loft('shell',[V(0,7.69,0),V(0,8.05,.03),V(0,8.61,-.04),V(0,9.12,-.24),V(0,9.31,-.34)],
  [[.21,.23],[.48,.39],[.57,.48],[.35,.35],[.035,.04]],32,22)
for(const s of [-1,1]){
  orb('dark',V(s*.30,8.44,.38),[.28,.41,.20],rot(.02,s*.35,-s*.37))
  orb('eye',V(s*.315,8.46,.51),[.196,.31,.12],rot(.01,s*.35,-s*.37))
  // Iris slits and concentric cheek sensory beads.
  orb('dark',V(s*.32,8.46,.619),[.038,.20,.027],rot(0,s*.28,-s*.37))
  orb('eye',V(s*.27,8.58,.635),[.045,.051,.023])
  for(let j=0;j<3;j++){
    orb('gold',V(s*(.43-j*.075),8.09-j*.038,.37+j*.025),[.048,.051,.043])
  }
  line('gold',[V(s*.09,8.72,.44),V(s*.30,8.84,.39),V(s*.50,8.75,.18)],.037)
  // Swept cheek mandibles.
  loft('plate',[V(s*.44,8.22,.26),V(s*.39,7.97,.34),V(s*.19,7.78,.41)],[[.12,.13],[.13,.12],[.015,.02]],16,10)
  line('teal',[V(s*.42,8.19,.39),V(s*.34,8.01,.46),V(s*.19,7.82,.44)],.023,16)
  // Curving sensory antennae with segmented golden collars.
  const a=V(s*.39,8.94,-.13),b=V(s*.64,9.40,-.19),c=V(s*.85,9.79,.02)
  line('shell',[a,b,c],.073,22)
  ring('gold',a,V(s*.3,1,0),.105,.034)
  ring('gold',b,V(s*.3,1,.2),.077,.022)
  orb('teal',c,[.13,.19,.13],rot(0,0,-s*.32))
  orb('eye',c.clone().add(V(0,.075,.05)),[.07,.09,.07])
}
shield('plate',V(0,8.73,.35),.17,.77,.13,0,true)
orb('gold',V(0,8.29,.45),[.075,.14,.08])
line('dark',[V(-.15,8.03,.39),V(0,7.99,.44),V(.15,8.03,.39)],.027,14)
for(let i=0;i<3;i++)orb('teal',V((i-1)*.075,7.94,.39),[.025,.04,.025])
const scene=new T.Scene()
for(const [k,gs] of Object.entries(parts)){
  const mesh=new T.Mesh(mergeVertices(mergeGeometries(gs,false),1e-4),materials[k]);mesh.name=k;scene.add(mesh)
}
const bounds=new T.Box3().setFromObject(scene),center=bounds.getCenter(V(0,0,0))
for(const m of scene.children)m.geometry.translate(-center.x,-bounds.min.y,-center.z)
const final=new T.Box3().setFromObject(scene),size=final.getSize(V(0,0,0))
const glb=await new GLTFExporter().parseAsync(scene,{binary:true})
await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/nox-humanoid.glb',Buffer.from(glb))
console.log('Nox humanoid bounds',final.min.toArray(),final.max.toArray(),'size',size.toArray(),'bytes',glb.byteLength)
