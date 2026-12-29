/** Retro industrial foundry sentinel. Original Y-up, +Z-forward hard-surface model. */
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { writeFile } from 'node:fs/promises'
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob){blob.arrayBuffer().then(r=>{this.result=r;this.onloadend?.()})}
}
const V=(x,y,z)=>new T.Vector3(x,y,z),Q=()=>new T.Quaternion(),Y=V(0,1,0),Z=V(0,0,1)
const rot=(x,y,z)=>Q().setFromEuler(new T.Euler(x,y,z))
const mat=(color,metalness,roughness,extra={})=>new T.MeshStandardMaterial({color,metalness,roughness,...extra})
const mats={
  red:mat(0xb64327,.55,.35), orange:mat(0xe46631,.48,.34),
  ivory:mat(0xdacfb1,.48,.36), steel:mat(0x467c79,.65,.31),
  edge:mat(0x79a39a,.68,.27), dark:mat(0x202a2d,.6,.42),
  rubber:mat(0x192125,.23,.72), bolt:mat(0xaaa79a,.72,.28),
  gold:mat(0xb88a48,.68,.32),
  lens:mat(0xff7c1d,.36,.19,{emissive:0xff5007,emissiveIntensity:1.1}),
  glow:mat(0xffd184,.3,.2,{emissive:0xff8d32,emissiveIntensity:1.3}),
  glass:mat(0x4c291e,.6,.17)
}
const root=new T.Group()
root.name='FoundryRobot'
root.userData.rennNodeSpeedLimits={angular:6,linear:3}
const segments=[]
let active
function segment(name,pivot,parent=root){
  const node=new T.Group()
  node.name=name
  const parentPivot=segments.find(s=>s.node===parent)?.pivot??V(0,0,0)
  node.position.copy(pivot).sub(parentPivot)
  parent.add(node)
  active={node,pivot,parts:Object.fromEntries(Object.keys(mats).map(k=>[k,[]]))}
  segments.push(active)
  return node
}
const pelvis=segment('Pelvis',V(0,3.30,0))
function add(k,g,p=V(0,0,0),q=Q(),s=V(1,1,1)){
  g.applyMatrix4(new T.Matrix4().compose(p,q,s))
  if(g.index)g=g.toNonIndexed()
  for(const a of Object.keys(g.attributes))if(!['position','normal'].includes(a))g.deleteAttribute(a)
  g.translate(-active.pivot.x,-active.pivot.y,-active.pivot.z)
  active.parts[k].push(g)
}
function box(k,p,d,r=.05,q=Q()){add(k,new RoundedBoxGeometry(...d,1,Math.min(r,...d.map(v=>v*.48))),p,q)}
function ball(k,p,d,q=Q(),fine=false){add(k,new T.SphereGeometry(1,fine?20:10,fine?12:6),p,q,V(...d))}
function cyl(k,a,b,r0,r1=r0,n=16){
  const d=b.clone().sub(a),q=Q().setFromUnitVectors(Y,d.clone().normalize())
  add(k,new T.CylinderGeometry(r1,r0,d.length(),n),a.clone().add(b).multiplyScalar(.5),q)
}
function torus(k,p,axis,r,t){
  add(k,new T.TorusGeometry(r,t,6,20),p,Q().setFromUnitVectors(Z,axis.clone().normalize()))
}
function bolt(p,axis=Z,r=.065){
  const a=p.clone().addScaledVector(axis,-.025),b=p.clone().addScaledVector(axis,.027)
  cyl('bolt',a,b,r,r,6)
  // Recessed socket.
  cyl('dark',b,b.clone().addScaledVector(axis,.008),r*.34,r*.34,6)
}
function wire(k,points,r){add(k,new T.TubeGeometry(new T.CatmullRomCurve3(points),18,r,7,false))}
function joint(p,axis,r,len){
  const a=p.clone().addScaledVector(axis,-len/2),b=p.clone().addScaledVector(axis,len/2)
  cyl('rubber',a,b,r*.9)
  for(let i=0;i<4;i++){
    const c=a.clone().lerp(b,i/3)
    torus(i===0||i===3?'steel':'dark',c,axis,r*.91,r*.12)
  }
}
// Broad, stable boots, inset tread and heel pistons.
for(const s of [-1,1]){
  // Keep the hip, knee and ankle in the same sagittal plane.
  const x=s*.68
  const ankle=V(x,.83,-.06),knee=V(x,2.02,.08),hip=V(x,3.21,0)
  const side=s===1?'L':'R'
  // Define the chain top-down. Populate its segments in the original authoring order.
  const thigh=segment(side+'_Hip',hip,pelvis)
  const shin=segment(side+'_Knee',knee,thigh)
  segment(side+'_Ankle',ankle,shin)
  box('dark',V(x,.16,.22),[.86,.24,1.50],.09)
  for(let j=0;j<5;j++)box('rubber',V(x,.052,-.37+j*.29),[.80,.10,.15],.025)
  box('steel',V(x,.40,.16),[.80,.43,1.32],.15)
  box('orange',V(x,.48,.66),[.77,.35,.55],.13)
  box('ivory',V(x,.61,.18),[.55,.14,.53],.06)
  for(const dx of [-.26,.26])bolt(V(x+dx,.65,.71),Y,.045)
  joint(ankle,V(1,0,0),.24,.65)
  active=segments.find(s=>s.node===shin)
  cyl('dark',ankle,knee,.18)
  box('steel',V(x,1.41,.03),[.59,.94,.59],.13,rot(.10,0,0))
  box('orange',V(x,1.43,.34),[.50,.80,.15],.07,rot(.10,0,0))
  for(let j=0;j<3;j++)box('dark',V(x,1.19+j*.15,.433),[.30,.046,.026],.012)
  for(const y of [1.11,1.78])for(const dx of [-.19,.19])bolt(V(x+dx,y,.43),Z,.043)
  joint(knee,V(1,0,0),.28,.72)
  cyl('bolt',knee.clone().add(V(-.39,0,0)),knee.clone().add(V(.39,0,0)),.18)
  active=segments.find(s=>s.node===thigh)
  cyl('dark',knee,hip,.20)
  const mid=knee.clone().lerp(hip,.55)
  box('red',mid,[.62,.93,.58],.15,rot(.05,0,0))
  box('ivory',mid.clone().add(V(0,0,.29)),[.44,.68,.12],.06,rot(.05,0,0))
  for(const dy of [-.24,.24])bolt(mid.clone().add(V(0,dy,.37)),Z,.045)
  joint(hip,V(1,0,0),.24,.45)
}
// A convex cast plate curves around the housing, with rounded corners in front view.
function curvedPlate(k,center,width,height,bulge,corner=.22) {
  const pos=[],idx=[],rows=16,cols=20
  for(let i=0;i<=rows;i++){
    const v=i/rows*2-1
    const edge=Math.max(0,Math.abs(v)-(1-corner))/corner
    const span=1-corner*(1-Math.sqrt(Math.max(0,1-edge*edge)))
    for(let j=0;j<=cols;j++){
      const u=j/cols*2-1
      pos.push(center.x+u*width*.5*span,center.y+v*height*.5,
        center.z+bulge*(1-u*u)-.035*v*v)
      if(i<rows&&j<cols){
        const n=i*(cols+1)+j
        idx.push(n,n+1,n+cols+1,n+1,n+cols+2,n+cols+1)
      }
    }
  }
  const g=new T.BufferGeometry();g.setIndex(idx)
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.computeVertexNormals();add(k,g)
}
// Pelvis, rotary waist and cast chest housing.
active=segments.find(s=>s.node===pelvis)
box('dark',V(0,3.30,0),[1.52,.40,.75],.14)
box('red',V(0,3.35,.34),[1.06,.32,.18],.07)
box('gold',V(0,3.37,.46),[.32,.22,.07],.04)
const waist=segment('Waist',V(0,3.66,0),pelvis)
joint(V(0,3.66,0),Y,.48,.36)
// The cast housing and overlapping enamel plates wrap around the rib cage.
add('steel',new RoundedBoxGeometry(1.98,1.49,.97,3,.34),V(0,4.48,0))
add('red',new RoundedBoxGeometry(1.78,1.26,.42,3,.19),V(0,4.58,-.34))
curvedPlate('dark',V(0,4.66,.47),1.85,1.18,.19)
curvedPlate('ivory',V(0,4.66,.49),1.77,1.11,.20)
curvedPlate('steel',V(0,4.68,.56),1.42,.78,.19)
curvedPlate('ivory',V(0,4.86,.78),.70,.29,.03)
for(const x of [-.20,0,.20])box('steel',V(x,4.86,.815-.03*Math.pow(x/.35,2)),[.085,.06,.02],.008)
for(let i=0;i<4;i++){
  const x=-.405+i*.27
  box('dark',V(x,4.44,.75-.19*Math.pow(x/.71,2)),[.15,.095,.037],.018)
}
// Raised perimeter fasteners follow the curved enamel surface.
for(const x of [-.72,.72])for(const y of [4.23,4.66,5.08]){
  const z=.49+.20*(1-Math.pow(x/.885,2))-.035*Math.pow((y-4.66)/.555,2)
  cyl('dark',V(x,y,z),V(x,y,z+.035),.087,.087,16)
  bolt(V(x,y,z+.055),Z,.067)
}
for(const x of [-.54,.54])bolt(V(x,4.88,.75-.19*Math.pow(x/.71,2)),Z,.052)
// Stencilled hazard bars and rear cooling rails.
for(const s of [-1,1]){
  for(let j=0;j<3;j++)box('gold',V(s*(.55+j*.12),4.03,.49),[.07,.18,.04],.012,rot(0,0,-.55))
  for(let j=0;j<5;j++)box('dark',V(s*.48,4.13+j*.19,-.59),[.48,.08,.08],.025)
}
cyl('dark',V(0,5.13,0),V(0,5.48,0),.27)
torus('edge',V(0,5.30,0),Y,.28,.05)
segment('Head',V(0,5.30,0),waist)
// Rounded red helmet with a single deeply recessed camera objective.
// An enamel dome wraps around the lens and a raised spine protects the crown.
ball('orange',V(0,5.89,-.035),[.65,.55,.53],Q(),true)
ball('red',V(0,6.29,-.055),[.36,.16,.42],Q(),true)
wire('gold',[V(-.53,6.13,-.17),V(0,6.42,-.19),V(.53,6.13,-.17)],.026)
curvedPlate('steel',V(0,5.87,.41),1.06,.78,.10,.40)
cyl('dark',V(0,5.88,.48),V(0,5.88,.66),.42)
torus('bolt',V(0,5.88,.68),Z,.355,.053)
cyl('glass',V(0,5.88,.67),V(0,5.88,.71),.32)
torus('gold',V(0,5.88,.72),Z,.257,.027)
ball('lens',V(0,5.88,.725),[.218,.218,.088],Q(),true)
torus('dark',V(0,5.88,.80),Z,.125,.018)
ball('glass',V(0,5.88,.807),[.091,.091,.022])
ball('glow',V(-.071,5.96,.811),[.042,.042,.022])
for(let i=0;i<8;i++){
  const a=i*Math.PI/4
  bolt(V(Math.cos(a)*.379,5.88+Math.sin(a)*.379,.68),Z,.030)
}
for(const s of [-1,1]){
  cyl('steel',V(s*.57,5.89,0),V(s*.71,5.89,0),.22)
  torus('dark',V(s*.73,5.89,0),V(s,0,0),.15,.035)
  bolt(V(s*.75,5.89,0),V(s,0,0),.075)
}
cyl('steel',V(.41,6.27,-.28),V(.47,6.48,-.30),.11,.07)
wire('dark',[V(.47,6.46,-.30),V(.56,6.74,-.33),V(.62,7.00,-.37)],.036)
ball('orange',V(.62,7.00,-.37),[.095,.13,.095])
// Heavy shoulder castings, hydraulic arms and armored fists.
for(const s of [-1,1]){
  const sh=V(s*1.10,4.92,0),el=V(s*1.47,3.35,.02),wr=V(s*1.55,1.58,.18)
  const side=s===1?'L':'R'
  const shoulder=segment(side+'_Shoulder',sh,waist)
  joint(sh,V(1,0,0),.30,.36)
  box('orange',V(s*1.17,4.98,0),[.61,.62,.86],.19)
  box('ivory',V(s*1.18,5.19,.01),[.49,.15,.68],.065)
  bolt(V(s*1.18,4.96,.445),Z,.073)
  cyl('dark',sh,el,.20)
  const upper=sh.clone().lerp(el,.52)
  box('red',upper,[.44,1.27,.53],.12,rot(0,0,s*.23))
  const elbow=segment(side+'_Elbow',el,shoulder)
  joint(el,V(1,0,0),.23,.51)
  cyl('dark',el,wr,.17)
  const fore=el.clone().lerp(wr,.54)
  box('steel',fore,[.47,1.50,.53],.10,rot(-.09,0,-s*.05))
  box('orange',fore.clone().add(V(0,0,.26)),[.35,1.23,.13],.055,rot(-.09,0,-s*.05))
  for(const dy of [-.47,.47])bolt(fore.clone().add(V(0,dy,.34)),Z,.045)
  for(const dx of [-.18,.18]){
    cyl('bolt',el.clone().add(V(dx,-.15,-.20)),wr.clone().add(V(dx,.15,-.20)),.048)
  }
  const wrist=segment(side+'_Wrist',wr,elbow)
  if(side==='R'){
    // Contact on the front plate of the closed fist, in wrist-local coordinates.
    const socket=new T.Group()
    socket.name='R_StrikeSocket'
    socket.position.copy(V(s*1.55,1.39,.47)).sub(wr)
    wrist.add(socket)
  }
  joint(wr,Y,.17,.22)
  const palm=V(s*1.55,1.38,.22)
  box('red',palm,[.52,.40,.42],.09)
  box('ivory',palm.clone().add(V(0,.01,.20)),[.42,.27,.09],.035)
  for(let j=0;j<3;j++){
    const x=s*1.55+(j-1)*.15
    const a=V(x,1.29,.37),b=V(x,1.17,.44),c=V(x,1.19,.22)
    ball('dark',a,[.078,.078,.078])
    cyl('steel',a,b,.071,.064,10)
    ball('dark',b,[.062,.062,.062])
    cyl('ivory',b,c,.061,.045,10)
  }
  const a=V(s*1.30,1.40,.24),b=V(s*1.27,1.28,.42),c=V(s*1.42,1.24,.46)
  cyl('steel',a,b,.08,.067,10);ball('dark',b,[.07,.07,.07]);cyl('ivory',b,c,.06,.035,10)
}
// Procedural walking pose parameters travel with the model's pivot nodes.
function motion(name,axis,amplitude,phase,offset=0,idleAmplitude=0,idleHz=0){
  const node=segments.find(s=>s.node.name===name).node
  node.userData.rennMotion={axis,amplitude,phase,cyclesPerMeter:.18,offset,idleAmplitude,idleHz}
}
for(const side of ['L','R']){
  const phase=side==='L'?0:Math.PI
  motion(side+'_Hip',[1,0,0],.45,phase)
  motion(side+'_Knee',[1,0,0],.23,phase-Math.PI/2,.23)
  motion(side+'_Ankle',[1,0,0],.18,phase+Math.PI/2,-.08)
  motion(side+'_Shoulder',[1,0,0],.22,phase+Math.PI)
  motion(side+'_Elbow',[1,0,0],.08,phase+Math.PI,-.10,.025,.5)
}
motion('Waist',[0,0,1],.045,0,0,.01,.35)
motion('Head',[0,1,0],.04,Math.PI,0,.035,.25)

// Opt in to world-space sole planting. Values use this model's authored units.
// The ankle-local contact point lies on the centre of the broad tread.
pelvis.userData.rennHumanoidGait={
  stride:6.1,lift:.24,maxDrop:.6,maxSwingDuration:1.2,alternateSteps:true,footYawScale:.5,
  shoulders:['L_Shoulder','R_Shoulder'],elbows:['L_Elbow','R_Elbow'],waist:'Waist',
  legs:['L','R'].map(side=>({
    hip:side+'_Hip',knee:side+'_Knee',ankle:side+'_Ankle',sole:[0,-.828,.25]
  }))
}

const scene=new T.Scene()
scene.add(root)
for(const {node,parts} of segments){
  for(const [k,gs] of Object.entries(parts)){
    if(!gs.length)continue
    const mesh=new T.Mesh(mergeVertices(mergeGeometries(gs,false),1e-4),mats[k])
    mesh.name=node.name+'_'+k
    node.add(mesh)
  }
}
const bounds=new T.Box3().setFromObject(scene),center=bounds.getCenter(V(0,0,0))
root.position.set(-center.x,-bounds.min.y,-center.z)
const final=new T.Box3().setFromObject(scene)
const glb=await new GLTFExporter().parseAsync(scene,{binary:true})
await writeFile(process.env.RENN_FOUNDRY_OUTPUT || 'public/exampleWorlds/self_hunt_rebuild/assets/foundry-robot-articulated.glb',Buffer.from(glb))
console.log('Robot bounds',final.min.toArray(),final.max.toArray(),'size',final.getSize(V(0,0,0)).toArray(),'author center',center.toArray(),'base',bounds.min.y,'bytes',glb.byteLength)
