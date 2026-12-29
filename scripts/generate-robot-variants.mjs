/** Original low-poly industrial robots. Y up, +Z forward. */
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { writeFile, mkdir } from 'node:fs/promises'

globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(r=>{this.result=r;this.onloadend?.()}) }
}
const V=(x,y,z)=>new T.Vector3(x,y,z), Q=()=>new T.Quaternion()
const Y=V(0,1,0), Z=V(0,0,1), X=V(1,0,0)
const rot=(x,y,z)=>Q().setFromEuler(new T.Euler(x,y,z))
const material=(color,metalness=.5,roughness=.38,emissive=0,intensity=0)=>
  new T.MeshStandardMaterial({color,metalness,roughness,emissive,emissiveIntensity:intensity})
const output='public/exampleWorlds/self_hunt_rebuild/assets'
await mkdir(output,{recursive:true})
let palette, parts
function start(colors) {
  palette={
    hull:material(colors[0]), plate:material(colors[1]), trim:material(colors[2],.7,.28),
    dark:material(0x202830,.55,.49), rubber:material(0x303940,.2,.72),
    steel:material(0x9ca9a8,.76,.26), glass:material(0x152c38,.68,.17),
    light:material(colors[3],.24,.2,colors[3],1.5),
  }
  parts=Object.fromEntries(Object.keys(palette).map(k=>[k,[]]))
}
function add(k,g,p=V(0,0,0),q=Q(),scale=V(1,1,1)) {
  g.applyMatrix4(new T.Matrix4().compose(p,q,scale))
  if(g.index) g=g.toNonIndexed()
  for(const a of Object.keys(g.attributes)) if(!['position','normal'].includes(a)) g.deleteAttribute(a)
  parts[k].push(g)
}
function box(k,p,d,r=.05,q=Q()) {
  add(k,new RoundedBoxGeometry(...d,1,Math.min(r,...d.map(v=>v*.48))),p,q)
}
function ball(k,p,d,q=Q()) { add(k,new T.SphereGeometry(1,16,10),p,q,V(...d)) }
function tube(k,a,b,r0,r1=r0,n=12) {
  const d=b.clone().sub(a)
  add(k,new T.CylinderGeometry(r1,r0,d.length(),n),a.clone().lerp(b,.5),Q().setFromUnitVectors(Y,d.normalize()))
}
function ring(k,p,axis,r,t) {
  add(k,new T.TorusGeometry(r,t,6,20),p,Q().setFromUnitVectors(Z,axis.clone().normalize()))
}
function wire(k,pts,r) { add(k,new T.TubeGeometry(new T.CatmullRomCurve3(pts),14,r,6,false)) }
function bolt(p,axis=Z,r=.055) {
  tube('steel',p.clone().addScaledVector(axis,-.02),p.clone().addScaledVector(axis,.025),r,r,6)
  tube('dark',p.clone().addScaledVector(axis,.026),p.clone().addScaledVector(axis,.031),r*.36,r*.36,6)
}
function bearing(p,axis,r,len) {
  const a=p.clone().addScaledVector(axis,-len/2), b=p.clone().addScaledVector(axis,len/2)
  tube('rubber',a,b,r*.9)
  for(const t of [0,.5,1]) ring(t===.5?'dark':'trim',a.clone().lerp(b,t),axis,r*.9,r*.11)
  tube('steel',b,b.clone().addScaledVector(axis,.05),r*.52)
}
async function save(name, rotors=[], legs=[]) {
  if(process.env.RENN_HAULER_GUARD_ONLY==='1') return
  if(process.env.RENN_ROBOT_VARIANT && process.env.RENN_ROBOT_VARIANT!==name) return
  const scene=new T.Scene()
  for(const [k,gs] of Object.entries(parts)) if(gs.length) {
    const mesh=new T.Mesh(mergeVertices(mergeGeometries(gs,false),1e-4),palette[k])
    mesh.name=k; scene.add(mesh)
  }
  for(const leg of legs) {
    const hip=new T.Group(), knee=new T.Group(), foot=new T.Group()
    hip.name=leg.name+'_Hip'; knee.name=leg.name+'_Knee'; foot.name=leg.name+'_Foot'
    hip.position.copy(leg.hip); knee.position.copy(leg.knee).sub(leg.hip)
    foot.position.copy(leg.foot).sub(leg.knee)
    hip.userData.rennMotion={axis:[1,0,0],amplitude:.38,phase:leg.phase,cyclesPerMeter:.4}
    knee.userData.rennMotion={axis:[1,0,0],amplitude:.20,phase:leg.phase-Math.PI/2,offset:.10,cyclesPerMeter:.4}
    foot.userData.rennMotion={axis:[1,0,0],amplitude:.12,phase:leg.phase+Math.PI,cyclesPerMeter:.4}
    foot.userData.rennFootSole=[[0,-.15,0],[0,-.14,.12],[0,-.14,-.12]]
    for(const [node,pivot,geometry] of [[hip,leg.hip,leg.upper],[knee,leg.knee,leg.lower],[foot,leg.foot,leg.toe]]) {
      for(const [k,gs] of Object.entries(geometry)) if(gs.length) {
        const merged=mergeVertices(mergeGeometries(gs,false),1e-4)
        merged.translate(-pivot.x,-pivot.y,-pivot.z)
        node.add(new T.Mesh(merged,palette[k]))
      }
    }
    hip.add(knee); knee.add(foot); scene.add(hip)
  }
  const b=new T.Box3().setFromObject(scene), c=b.getCenter(V(0,0,0))
  for(const m of scene.children) {
    if(m.isMesh) m.geometry.translate(-c.x,-b.min.y,-c.z)
    else m.position.sub(V(c.x,b.min.y,c.z))
  }
  if(legs.length===4) {
    const body=new T.Group()
    body.name='SurveyorBody'
    body.userData.rennUpAxis='Y'
    body.position.y=1.6
    for(const child of [...scene.children]) {
      child.position.y-=1.6
      body.add(child)
    }
    body.userData.rennQuadrupedGait={
      stride:1.35,lift:.18,maxDrop:.65,maxNodeAngularSpeed:6,maxBodyLinearSpeed:3,
      legs:[
        {name:'Leg_-1_Rear',touchdown:0}, {name:'Leg_-1_Front',touchdown:.25},
        {name:'Leg_1_Rear',touchdown:.5}, {name:'Leg_1_Front',touchdown:.75},
      ].map(({name,touchdown})=>({hip:name+'_Hip',knee:name+'_Knee',foot:name+'_Foot',
        sole:[0,-.15,0],touchdown}))
    }
    scene.add(body)
  }
  for(const {name,hub,direction} of rotors) {
    const node=new T.Group()
    node.name=name
    node.position.copy(hub).sub(V(c.x,b.min.y,c.z))
    node.userData.rennMotion={mode:'spin',axis:[0,1,0],cyclesPerSecond:direction*2.4}
    const blades=[]
    for(let i=0;i<3;i++) {
      const a=i*Math.PI*2/3
      let g=new RoundedBoxGeometry(.25,.035,.075,1,.015)
      g.applyMatrix4(new T.Matrix4().compose(V(Math.cos(a)*.16,0,Math.sin(a)*.16),rot(0,-a,0),V(1,1,1)))
      if(g.index) g=g.toNonIndexed()
      for(const attr of Object.keys(g.attributes)) if(!['position','normal'].includes(attr)) g.deleteAttribute(attr)
      blades.push(g)
    }
    node.add(new T.Mesh(mergeVertices(mergeGeometries(blades,false),1e-4),palette.steel))
    scene.add(node)
  }
  if(name==='robot-hover-drone') {
    const root=new T.Group()
    root.name='MaintenanceDrone'
    root.userData.rennNodeSpeedLimits={angular:6,linear:3}
    for(const child of [...scene.children]) root.add(child)
    scene.add(root)
  }
  const bounds=new T.Box3().setFromObject(scene)
  const data=await new GLTFExporter().parseAsync(scene,{binary:true})
  await writeFile(output+'/'+name+'.glb',Buffer.from(data))
  let tris=0
  scene.traverse(m=>{if(m.isMesh) tris+=(m.geometry.index?.count ?? m.geometry.attributes.position.count)/3})
  console.log(name, 'bounds',bounds.min.toArray(),bounds.max.toArray(),'triangles',tris,'bytes',data.byteLength)
}

// Four-legged surveyor: a broad dorsal shell, articulated legs and forward sensor cluster.
start([0x285e63,0x679997,0xd7b16a,0x56f0dc])
ball('dark',V(0,1.52,0),[.76,.42,1.12])
ball('hull',V(0,1.74,-.08),[.73,.42,1.05])
ball('plate',V(0,1.98,-.10),[.57,.23,.90])
box('trim',V(0,2.14,-.27),[.35,.09,.92],.045)
for(let i=0;i<5;i++) box('dark',V(0,2.195,-.60+i*.15),[.25,.025,.048],.012)
const surveyorLegs=[]
// Move the generated leg geometry onto articulated pivots without changing the shell.
function captureLegParts(make) {
  const counts=Object.fromEntries(Object.entries(parts).map(([k,gs])=>[k,gs.length]))
  make()
  return Object.fromEntries(Object.entries(parts).map(([k,gs])=>[k,gs.splice(counts[k])]))
}
for(const s of [-1,1]) {
  for(const z of [-.68,.65]) {
    const hip=V(s*.59,1.47,z), knee=V(s*1.04,.91,z+(z>0?.30:-.30)), foot=V(s*1.12,.18,z+(z>0?.48:-.48))
    const upper=captureLegParts(()=>{
      bearing(hip,V(s,0,0),.21,.26)
      tube('dark',hip,knee,.14,.12)
      box('plate',hip.clone().lerp(knee,.52),[.27,.53,.27],.08,Q().setFromUnitVectors(Y,knee.clone().sub(hip).normalize()))
    })
    const lower=captureLegParts(()=>{
      bearing(knee,V(s,0,0),.19,.25)
      tube('steel',knee,foot,.09,.08)
      tube('hull',knee.clone().lerp(foot,.12),knee.clone().lerp(foot,.65),.15,.12)
    })
    const toe=captureLegParts(()=>{
      ball('rubber',foot,[.23,.15,.29])
      box('trim',foot.clone().add(V(0,.06,.02)),[.31,.10,.39],.04)
    })
    surveyorLegs.push({name:'Leg_'+s+'_'+(z>0?'Front':'Rear'),hip,knee,foot,upper,lower,toe,
      phase:(s>0)===(z>0)?0:Math.PI})
  }
  for(const z of [-.7,-.35,0,.35]) {
    box('dark',V(s*.64,1.77,z),[.12,.13,.21],.045)
    bolt(V(s*.70,1.87,z),V(s,0,0),.048)
  }
}
tube('dark',V(0,1.60,.79),V(0,1.60,1.12),.30)
ball('hull',V(0,1.64,1.07),[.46,.36,.33])
tube('dark',V(0,1.65,1.27),V(0,1.65,1.42),.23)
ring('trim',V(0,1.65,1.43),Z,.20,.035)
ball('glass',V(0,1.65,1.44),[.17,.17,.075])
ball('light',V(-.047,1.71,1.50),[.045,.045,.022])
for(const s of [-1,1]) {
  tube('steel',V(s*.37,1.73,1.16),V(s*.37,1.73,1.34),.085)
  ball('light',V(s*.37,1.73,1.35),[.06,.06,.035])
}
await save('robot-surveyor',[],surveyorLegs)

// Hovering utility unit: ring rotor housings, underside camera and articulated feelers.
start([0x403b71,0x8074ae,0xc3a3de,0x54ddff])
ball('hull',V(0,1.12,0),[.65,.39,.87])
ball('plate',V(0,1.36,-.10),[.49,.22,.69])
box('trim',V(0,1.54,-.22),[.16,.08,.54],.035)
ring('trim',V(0,.94,0),Y,.50,.045)
const droneRotors=[]
for(const s of [-1,1]) for(const [index,z] of [-.54,.52].entries()) {
  const hub=V(s*1.02,1.04,z)
  tube('dark',V(s*.42,1.10,z*.75),hub,.10,.075)
  ring('hull',hub,Y,.31,.095)
  ring('trim',hub.clone().add(V(0,.06,0)),Y,.31,.026)
  tube('dark',hub.clone().add(V(0,-.09,0)),hub.clone().add(V(0,.09,0)),.095)
  droneRotors.push({name:'Rotor_'+s+'_'+index,hub,direction:s*(index===0?1:-1)})
}
ball('glass',V(0,.82,.22),[.30,.26,.30])
tube('dark',V(0,.78,.28),V(0,.70,.47),.17)
ring('trim',V(0,.70,.48),Z,.145,.028)
ball('light',V(0,.70,.49),[.095,.095,.065])
for(const s of [-1,1]) {
  wire('dark',[V(s*.32,.94,-.44),V(s*.42,.63,-.52),V(s*.40,.40,-.66)],.045)
  ball('trim',V(s*.40,.40,-.66),[.10,.10,.10])
  tube('steel',V(s*.40,.40,-.66),V(s*.34,.26,-.59),.047,.027)
  tube('dark',V(s*.34,1.42,-.50),V(s*.43,1.76,-.60),.04,.028)
  ball('light',V(s*.43,1.76,-.60),[.065,.08,.065])
}
for(let i=0;i<4;i++) box('light',V(-.27+i*.18,1.11,.79),[.10,.055,.05],.02)
await save('robot-hover-drone',droneRotors)

// Tracked foundry hauler: continuous treads, a rotating turret and asymmetric lifting arm.
start([0x7d3c25,0xc76c34,0xd6ac60,0x70e2ff])
const fixedTreads=new Set()
for(const s of [-1,1]) {
  const x=s*.86
  box('rubber',V(x,.46,0),[.52,.83,2.13],.30)
  for(const z of [-.73,-.37,0,.37,.73]) {
    tube('dark',V(x-s*.27,.46,z),V(x+s*.29,.46,z),.25)
    ring('trim',V(x+s*.30,.46,z),V(s,0,0),.17,.035)
    bolt(V(x+s*.33,.46,z),V(s,0,0),.075)
  }
  for(let j=0;j<9;j++) for(const y of [.08,.85]) {
    box('dark',V(x,y,-.83+j*.207),[.55,.105,.15],.025)
    fixedTreads.add(parts.dark.at(-1))
  }
}
box('hull',V(0,.90,0),[1.66,.47,1.87],.17)
tube('dark',V(0,1.03,0),V(0,1.24,0),.55)
ring('trim',V(0,1.23,0),Y,.46,.046)
box('plate',V(0,1.46,-.08),[1.15,.55,1.21],.20)
for(const s of [-1,1]) {
  box('hull',V(s*.60,1.47,-.15),[.15,.40,.91],.06)
  for(let j=0;j<4;j++) box('dark',V(s*.69,1.48,-.45+j*.19),[.035,.21,.08],.015)
}
tube('dark',V(-.27,1.54,.34),V(-.27,1.54,.68),.22)
ring('trim',V(-.27,1.54,.69),Z,.18,.035)
ball('light',V(-.27,1.54,.70),[.13,.13,.055])
const a=V(.35,1.56,-.27),b=V(.64,2.32,.08),c=V(.72,2.48,.90),d=V(.72,2.11,1.17)
bearing(a,X,.19,.28)
tube('hull',a,b,.14,.12)
tube('steel',a.clone().add(V(-.12,0,.06)),b.clone().add(V(-.12,0,.06)),.045)
bearing(b,X,.17,.23)
tube('plate',b,c,.13,.10)
tube('steel',b.clone().add(V(-.10,-.12,0)),c.clone().add(V(-.10,-.05,-.10)),.045)
bearing(c,X,.14,.20)
tube('dark',c,d,.09)
for(const s of [-1,1]) {
  const e=d.clone().add(V(s*.20,-.13,.10)),f=e.clone().add(V(-s*.04,-.20,.04))
  tube('trim',d,e,.065);tube('steel',e,f,.055,.035)
}
wire('rubber',[a.clone().add(V(.13,0,0)),b.clone().add(V(.13,.04,0)),c.clone().add(V(.1,.04,0))],.037)
await save('robot-tracked-hauler')

// Articulated guard variant. Each belt shoe follows a capsule around the wheels.
async function saveHaulerGuard() {
  if(process.env.RENN_ROBOT_VARIANT && process.env.RENN_ROBOT_VARIANT!=='robot-hauler-guard') return
  const root=new T.Group()
  root.name='HaulerGuard'
  root.userData.rennUpAxis='Y'
  root.userData.rennNodeSpeedLimits={angular:6,linear:3}
  function pivot(name,p,parent=root,motion=null) {
    const node=new T.Group()
    node.name=name
    node.position.copy(p)
    if(motion) node.userData.rennMotion={axis:[0,1,0],...motion}
    parent.add(node)
    return node
  }
  const hull=pivot('Hull',V(0,0,0))
  const h=.73,r=.42,length=4*h+2*Math.PI*r
  const chassisPivot=V(0,.90,0),turretPivot=V(0,1.23,0)
  const chassis=pivot('Suspension',chassisPivot,root,{
    mode:'bob',axis:[0,1,0],amplitude:.045,cyclesPerMeter:6/length,
    phase:-2*Math.PI*6*(3*h+Math.PI*r)/length
  })
  const turret=pivot('Turret',turretPivot.clone().sub(chassisPivot),chassis,{
    amplitude:.16,cyclesPerMeter:.12,idleAmplitude:.65,idleHz:.12
  })
  const armPivot=V(.35,1.56,-.27)
  const arm=pivot('Arm',armPivot.clone().sub(turretPivot),turret,{
    axis:[1,0,0],amplitude:.08,cyclesPerMeter:.12,idleAmplitude:.06,idleHz:.18
  })
  const wheels=new Map()
  const wheelZ=[-.73,-.37,0,.37,.73]
  for(const s of [-1,1]) for(const [i,z] of wheelZ.entries()) {
    const p=V(s*.86,.46,z)
    wheels.set(s+':'+i,{p,node:pivot('Wheel_'+s+'_'+i,p,root,{
      mode:'spin',axis:[1,0,0],cyclesPerMeter:1/(2*Math.PI*.25),sideOffset:p.x
    })})
  }
  const center=V(0,0,0),size=V(0,0,0)
  const buckets=new Map()
  function collect(node,key,g,p) {
    let b=buckets.get(node)
    if(!b) { b={};buckets.set(node,b) }
    const local=g.clone().translate(-p.x,-p.y,-p.z)
    if(node===arm) local.scale(1.7,1.7,1.7).rotateX(.55)
    ;(b[key]??=[]).push(local)
  }
  for(const [key,gs] of Object.entries(parts)) for(const g of gs) {
    if(fixedTreads.has(g)) continue
    g.computeBoundingBox()
    g.boundingBox.getCenter(center);g.boundingBox.getSize(size)
    const side=center.x<0?-1:1
    if(Math.abs(center.x)>.55 && Math.abs(center.y-.46)<.10 && size.z<.65) {
      let i=0
      for(let j=1;j<wheelZ.length;j++) if(Math.abs(center.z-wheelZ[j])<Math.abs(center.z-wheelZ[i])) i=j
      const w=wheels.get(side+':'+i)
      collect(w.node,key,g,w.p)
    } else if(center.y>1.85 || (center.z>1 && center.x>.3 && center.y>1.5)) {
      collect(arm,key,g,armPivot)
    } else if(center.y>1.25) {
      collect(turret,key,g,turretPivot)
    } else if(center.y>.70) {
      collect(chassis,key,g,chassisPivot)
    } else collect(hull,key,g,V(0,0,0))
  }
  for(const [node,b] of buckets) for(const [key,gs] of Object.entries(b)) {
    node.add(new T.Mesh(mergeVertices(mergeGeometries(gs,false),1e-4),palette[key]))
  }
  pivot('GrabSocket',V(.72,1.83,1.30).sub(armPivot).multiplyScalar(1.7).applyAxisAngle(X,.55),arm)
  function sample(d) {
    const straight=2*h,arc=Math.PI*r
    d=((d%length)+length)%length
    if(d<straight) return [r,-h+d,0]
    d-=straight
    if(d<arc) return [r*Math.cos(d/r),h+r*Math.sin(d/r),d/r]
    d-=arc
    if(d<straight) return [-r,h-d,Math.PI]
    const a=(d-straight)/r
    return [-r*Math.cos(a),-h-r*Math.sin(a),Math.PI+a]
  }
  const shoe=new RoundedBoxGeometry(.55,.105,.19,1,.025)
  for(const s of [-1,1]) for(let i=0;i<24;i++) {
    const x=s*.86,phase=i/24
    const [y,z,a]=sample(phase*length)
    const node=pivot('Tread_'+s+'_'+i,V(x,.46+y,z),root,{
      mode:'belt',axis:[1,0,0],track:{x,y:.46,z:0,halfLength:h,radius:r,phase}
    })
    node.rotation.x=a
    node.add(new T.Mesh(shoe,palette.dark))
  }
  const bounds=new T.Box3().setFromObject(root),c=bounds.getCenter(V(0,0,0))
  root.position.set(-c.x,-bounds.min.y,-c.z)
  const data=await new GLTFExporter().parseAsync(root,{binary:true})
  await writeFile(output+'/robot-hauler-guard.glb',Buffer.from(data))
}
await saveHaulerGuard()
