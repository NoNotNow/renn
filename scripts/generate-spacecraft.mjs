/** Generate the original spacecraft models, their Builder showcase, and the
 * split launch installation and vehicle the launch basin draws separately.
 * Run from the repository root with: node scripts/generate-spacecraft.mjs
 */
import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(r => { this.result=r; this.onloadend?.() }) }
}
const palette = {
  ceramic: [0xdce5ea,.38,.28], dark: [0x182735,.52,.52],
  alloy: [0x71899a,.32,.72], copper: [0xe39c49,.38,.55],
  orange: [0xe66538,.42,.3], glass: [0x125473,.15,.65],
  blue: [0x183f79,.35,.55], cell: [0x3479ac,.35,.5],
  light: [0x7be6ed,.25,.25,0x3fabb9], engine: [0x394653,.45,.8],
  gold: [0xdcae57,.4,.55], white: [0xf1f1e7,.6,.15],
}
const mats=Object.fromEntries(Object.entries(palette).map(([k,[color,roughness,metalness,emissive]]) =>
  [k,new T.MeshStandardMaterial({color,roughness,metalness,emissive:emissive ?? 0})]))
let parts
const V=a=>new T.Vector3(...a)
function add(g, mat, p=[0,0,0], rotation=[0,0,0], scale=[1,1,1]) {
  const q=rotation.isQuaternion ? rotation : new T.Quaternion().setFromEuler(new T.Euler(...rotation))
  g.applyMatrix4(new T.Matrix4().compose(V(p),q,V(scale)))
  if(g.index) g=g.toNonIndexed()
  for(const key of Object.keys(g.attributes)) if(!['position','normal','uv'].includes(key)) g.deleteAttribute(key)
  if(!g.getAttribute('uv')) g.setAttribute('uv',new T.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count*2),2))
  ;(parts[mat] ??= []).push(g)
}
const box=(p,s,m,r=[0,0,0])=>add(new T.BoxGeometry(...s),m,p,r)
const cyl=(p,top,bottom,h,m,r=[0,0,0],n=32)=>add(new T.CylinderGeometry(top,bottom,h,n),m,p,r)
const ball=(p,s,m)=>add(new T.SphereGeometry(1,24,16),m,p,[0,0,0],s)
function rod(a,b,r,m) {
  const d=V(b).sub(V(a)), q=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),d.clone().normalize())
  add(new T.CylinderGeometry(r,r,d.length(),12),m,V(a).addScaledVector(d,.5).toArray(),q)
}
function ring(p, radius, tube, m, rotation=[Math.PI/2,0,0]) {
  add(new T.TorusGeometry(radius,tube,10,48),m,p,rotation)
}
// Smooth elliptical sections along local Y, optionally rotated into the X axis.
function loft(sections, m, p=[0,0,0], rotation=[0,0,0]) {
  const vertices=[], uv=[], indices=[], n=40
  for(let j=0;j<sections.length;j++){
    const [y,rx,rz]=sections[j]
    for(let i=0;i<=n;i++){
      const a=i/n*Math.PI*2
      vertices.push(rx*Math.cos(a),y,rz*Math.sin(a)); uv.push(i/n,j/(sections.length-1))
      if(j && i){const k=j*(n+1)+i; indices.push(k-n-2,k-1,k,k-n-2,k,k-n-1)}
    }
  }
  const g=new T.BufferGeometry()
  g.setIndex(indices); g.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2)); g.computeVertexNormals()
  add(g,m,p,rotation)
}
// Planform in X/Z, extruded downward from the upper surface.
function plate(points,y,thickness,m) {
  const shape=new T.Shape()
  points.forEach(([x,z],i)=>i ? shape.lineTo(x,z) : shape.moveTo(x,z))
  shape.closePath()
  add(new T.ExtrudeGeometry(shape,{depth:thickness,bevelEnabled:false}),m,[0,y,0],[Math.PI/2,0,0])
}
function fin(points,z,thickness,m) {
  const shape=new T.Shape()
  points.forEach(([x,y],i)=>i ? shape.lineTo(x,y) : shape.moveTo(x,y))
  shape.closePath()
  add(new T.ExtrudeGeometry(shape,{depth:thickness,bevelEnabled:false}),m,[0,0,z-thickness/2])
}
function rocket() {
  const mark=()=>Object.fromEntries(Object.entries(parts).map(([m,gs])=>[m,gs.length]))
  function resizeSince(start,sx,sy,sz,pivotY) {
    for(const [m,gs] of Object.entries(parts)) {
      for(const g of gs.slice(start[m] ?? 0)) {
        g.translate(0,-pivotY,0)
        g.scale(sx,sy,sz)
        g.translate(0,pivotY,0)
      }
    }
  }
  // The marks below split the build into the fixed pad, the movable vehicle and
  // the fixed gantry, so the exports below cannot drift from the combined model.
  const buildStart=mark()
  // Launch platform and service gantry share the dimensions of the original site.
  cyl([0,.35,0],8,8,.7,'dark')
  cyl([0,.72,0],6.7,6.7,.08,'copper')
  cyl([0,.8,0],6.1,6.1,.12,'engine')
  for(let i=0;i<32;i++){
    const a=i*Math.PI/16
    box([5.5*Math.cos(a),.88,5.5*Math.sin(a)],[.18,.05,.65],i%4?'alloy':'light',[0,-a+Math.PI/2,0])
  }
  cyl([0,1.25,0],2.35,2.7,.8,'alloy')
  cyl([0,2.05,0],1.7,2.05,.8,'engine')
  const vehicleStart=mark()
  loft([[2.35,1.35,1.35],[3.1,1.72,1.72],[5,1.72,1.72],[11,1.72,1.72],
    [16.4,1.72,1.72],[17.7,1.63,1.63],[19.1,1.28,1.28],[20.6,.72,.72],[22.1,.025,.025]],'ceramic')
  for(const y of [3.2,5.1,11.1,16.3,17.6]){
    cyl([0,y,0],1.75,1.75,.12,'alloy')
    ring([0,y+.09,0],1.72,.035,'dark')
  }
  cyl([0,11.65,0],1.745,1.745,.56,'orange')
  cyl([0,16.8,0],1.72,1.72,.25,'copper')
  for(let i=0;i<12;i++){
    const a=i*Math.PI/6, x=Math.cos(a), z=Math.sin(a)
    rod([1.727*x,5.3,1.727*z],[1.727*x,10.8,1.727*z],.018,'alloy')
    if(i%2===0){
      const q=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),new T.Vector3(x,0,z))
      add(new T.CylinderGeometry(.48,.48,.13,24),'dark',[1.71*x,15.2,1.71*z],q)
      add(new T.CylinderGeometry(.35,.35,.15,24),'glass',[1.78*x,15.2,1.78*z],q)
    }
  }
  for(let i=0;i<3;i++){
    const a=i*Math.PI*2/3+.4, x=2.18*Math.cos(a), z=2.18*Math.sin(a)
    cyl([x,3,z],.67,.82,1.05,'engine')
    cyl([x,5.85,z],.65,.65,4.7,'ceramic')
    cyl([x,7.8,z],.67,.67,.34,'orange')
    loft([[8.2,.65,.65],[8.65,.51,.51],[9.3,.04,.04]],'alloy',[x,0,z])
    ring([x,3.55,z],.65,.08,'copper')
  }
  // A full-size launch vehicle, approximately 68 m tall. Keep the pad fixed.
  resizeSince(vehicleStart,1.45,3.3,1.45,2.35)
  const towerStart=mark()
  for(const z of [-1,1]){
    rod([5.25,.9,z],[5.25,15.9,z],.19,'alloy')
    for(let y=1.5;y<15;y+=2.4){
      rod([5.25,y,z],[5.25,y+2.3,-z],.085,'copper')
    }
  }
  for(let y=1.5;y<16;y+=1.2) rod([5.25,y,-1],[5.25,y,1],.09,'alloy')
  box([4.55,15.8,0],[2.7,.3,2.8],'dark')
  for(const z of [-1.25,1.25]){
    rod([3.3,16.65,z],[5.85,16.65,z],.06,'copper')
    for(const x of [3.3,5.85]) rod([x,15.9,z],[x,16.65,z],.06,'alloy')
  }
  resizeSince(towerStart,1,3.3,1,1.2)
  return {buildStart,vehicleStart,towerStart,end:mark()}
}
function spaceship() {
  const turn=[0,0,-Math.PI/2]
  loft([[-8,.85,.58],[-7.2,1.35,.8],[-4.5,1.65,1.02],[-.5,1.45,.95],
    [3.5,1.02,.68],[6.5,.57,.42],[8.1,.03,.04]].map(([x,w,h])=>[x,h,w]),'ceramic',[0,0,0],turn)
  for(const s of [-1,1]){
    plate([[2.5,s*.8],[-1.3,s*3.1],[-5.8,s*6.4],[-7,s*6.4],[-5.5,s*2],[-5.8,s*.8]],.03,.30,'alloy')
    plate([[1.1,s*1.1],[-2,s*3.1],[-5.7,s*5.8],[-5.1,s*2.1],[-4,s*1.1]],.07,.06,'dark')
    rod([-5.8,.12,s*6.05],[-1.3,.12,s*2.55],.09,'orange')
    ball([-6.3,.08,s*6.15],[.23,.14,.18],'light')
    // Paired nacelles, exhaust bells and inset heat shields.
    const z=s*2.45
    loft([[-7,.56,.52],[-6.3,.78,.72],[-3.4,.74,.66],[-2.2,.25,.3]].map(([x,w,h])=>[x,h,w]),'ceramic',[0,-.25,z],turn)
    add(new T.CylinderGeometry(.56,.72,.7,32),'engine',[-7.15,-.25,z],turn)
    add(new T.CylinderGeometry(.44,.44,.05,32),'light',[-7.52,-.25,z],turn)
    plate([[-4.7,s*.8],[-6.8,s*2.1],[-7.3,s*2.2],[-6.2,s*.8]],.8,.14,'orange')
    fin([[-4.4,.15],[-6.3,1.9],[-7.3,1.9],[-7.1,.15]],z,.18,'alloy')
    fin([[-5.7,1.25],[-6.4,1.8],[-7.15,1.8],[-7.1,1.5]],z,.20,'orange')
    for(let i=0;i<4;i++) {
      const a=i*Math.PI/2
      ball([-7.42,-.25+.46*Math.cos(a),z+.46*Math.sin(a)],[.08,.08,.08],'copper')
    }
  }
  ball([2.15,.61,0],[2.25,.64,.78],'dark')
  ball([2.35,.78,0],[1.95,.49,.65],'glass')
  rod([.8,1.1,-.54],[.8,1.1,.54],.035,'alloy')
  box([-2.8,.94,0],[3,.12,.65],'dark')
  for(let x=-4;x< -1.5;x+=.45) box([x,1.02,0],[.12,.06,.52],'copper')
  for(const x of [-5.5,-4.8]) ring([x,0,0],.9,.05,'alloy',[0,Math.PI/2,0])
}
function iss() {
  // Integrated truss, eight solar array wings, pressurized modules and radiators.
  box([0,0,0],[25,.34,.45],'alloy')
  for(let x=-12;x<12;x+=1.5){
    for(const z of [-.38,.38]){
      rod([x,-.38,z],[x+1.5,.38,z],.045,'gold')
      rod([x,.38,z],[x+1.5,-.38,z],.045,'alloy')
    }
  }
  for(const x of [-10.5,-7.3,7.3,10.5]){
    cyl([x,0,0],.42,.42,.8,'dark',[0,0,Math.PI/2])
    for(const s of [-1,1]){
      rod([x,0,0],[x,0,s*2.1],.13,'gold')
      box([x,0,s*6.1],[2.45,.12,8.1],'gold')
      box([x,.075,s*6.1],[2.29,.04,7.95],'blue')
      box([x,-.075,s*6.1],[2.29,.04,7.95],'blue')
      for(let j=0;j<12;j++){
        const z=s*(2.43+j*.66)
        for(const y of [-.105,.105]) box([x,y,z],[2.21,.025,.035],'gold')
      }
      for(const dx of [-.73,0,.73])
        for(const y of [-.105,.105]) box([x+dx,y,s*6.1],[.025,.025,7.8],'cell')
    }
  }
  function moduleAt(x,z,len,r) {
    cyl([x,-.85,z],r,r,len,'white',[Math.PI/2,0,0])
    for(const d of [-len/2+.1,0,len/2-.1])
      cyl([x,-.85,z+d],r*1.035,r*1.035,.10,'alloy',[Math.PI/2,0,0])
    for(const s of [-1,1]){
      cyl([x,-.85,z+s*(len/2+.14)],r*.72,r*.72,.3,'engine',[Math.PI/2,0,0])
      cyl([x,-.85,z+s*(len/2+.3)],r*.53,r*.53,.08,'dark',[Math.PI/2,0,0])
    }
  }
  moduleAt(0,0,4.1,.86)
  moduleAt(0,4.1,3.1,.73)
  moduleAt(0,-3.65,2.4,.77)
  cyl([0,-.85,2.3],.48,.48,.5,'alloy',[Math.PI/2,0,0])
  cyl([0,-.85,6.05],.58,.65,.45,'white',[Math.PI/2,0,0])
  ball([0,-.85,6.32],[.49,.49,.20],'white')
  for(let i=0;i<6;i++) {
    const a=i*Math.PI/3
    ball([.37*Math.cos(a),-.85+.37*Math.sin(a),6.45],[.105,.105,.07],'glass')
  }
  ball([0,-.85,6.51],[.19,.19,.06],'glass')
  for(const x of [-4.3,4.3]){
    box([x,.15,2],[1.1,.14,4.6],'white')
    for(let z=0;z<4.2;z+=.4) box([x,.24,z],[1.04,.025,.035],'alloy')
    rod([x,0,0],[x,.15,2],.09,'alloy')
  }
  rod([.6,.1,0],[1.8,1.1,-.8],.10,'white')
  rod([1.8,1.1,-.8],[3.1,.7,-1.7],.085,'white')
  ball([1.8,1.1,-.8],[.18,.18,.18],'gold')
  for(const x of [-2,2]){
    rod([x,0,0],[x,1.4,0],.065,'alloy')
    cyl([x,1.4,0],.43,.2,.17,'white')
  }
}
function buildParts(fn) {
  parts={}
  return {all:parts,marks:fn() ?? {}}
}
async function writeModel(all,file) {
  const scene=new T.Scene()
  for(const [name,gs] of Object.entries(all)){
    const mesh=new T.Mesh(mergeGeometries(gs,false),mats[name])
    mesh.name=name
    scene.add(mesh)
  }
  const bounds=new T.Box3().setFromObject(scene)
  const size=bounds.getSize(new T.Vector3()), center=bounds.getCenter(new T.Vector3())
  // Runtime detects Z-up models by their longest dimension. Rotate such exports
  // and restore their orientation on the entity.
  const zUp=size.z>=size.x && size.z>=size.y
  for(const mesh of scene.children){
    mesh.geometry.translate(-center.x,-center.y,-center.z)
    if(zUp) mesh.geometry.rotateX(Math.PI/2)
  }
  const bytes=await new GLTFExporter().parseAsync(scene,{binary:true})
  await writeFile(file,Buffer.from(bytes))
  return {size:Math.max(...size.toArray()),center:center.toArray(),zUp}
}
async function exportModel(fn,file) {
  return writeModel(buildParts(fn).all,file)
}
// Buffers accumulated between two marks, in the order they were added.
function sliceParts(all,from,to) {
  const out={}
  for(const [name,gs] of Object.entries(all)) {
    const start=from[name] ?? 0, end=to[name] ?? 0
    if(end>start) out[name]=gs.slice(start,end)
  }
  return out
}
function joinParts(...slices) {
  const out={}
  for(const slice of slices)
    for(const [name,gs] of Object.entries(slice)) (out[name] ??= []).push(...gs)
  return out
}
// Bounds of an unexported buffer set, in the space writeModel measures.
function measureParts(all) {
  const bounds=new T.Box3()
  for(const gs of Object.values(all)) {
    for(const g of gs) {
      g.computeBoundingBox()
      bounds.union(g.boundingBox)
    }
  }
  return bounds
}

const dir='public/exampleWorlds/spacecraft_gallery'
await mkdir(dir+'/assets',{recursive:true})
const models={}
// The launch vehicle is built once so the combined gallery model and the two
// basin parts come from exactly the same geometry.
const rocketBuild=buildParts(rocket)
models['aurora-rocket']=await writeModel(rocketBuild.all,dir+'/assets/aurora-rocket.glb')
for(const [id,fn] of Object.entries({'atlas-spaceship':spaceship,'international-space-station':iss})) {
  models[id]=await exportModel(fn,dir+'/assets/'+id+'.glb')
}
// The pad and the service gantry stay on the ground; only the vehicle body moves.
const {buildStart,vehicleStart,towerStart,end}=rocketBuild.marks
const splitBuilds={
  'aurora-launch-installation':joinParts(
    sliceParts(rocketBuild.all,buildStart,vehicleStart),
    sliceParts(rocketBuild.all,towerStart,end)),
  'aurora-vehicle':sliceParts(rocketBuild.all,vehicleStart,towerStart)
}
const basinDir='public/exampleWorlds/self_hunt_rebuild'
// Launch sites of the basin, by side, x and z.
const launchSites=[['west',20,411],['east',70,411],['south',20,459]]
const splitBoxes=Object.fromEntries(Object.entries(splitBuilds)
  .map(([id,all])=>[id,measureParts(all)]))
const rocketBox=measureParts(rocketBuild.all)
const vehicleSize=splitBoxes['aurora-vehicle'].getSize(new T.Vector3())
if(vehicleSize.y!==Math.max(vehicleSize.x,vehicleSize.y,vehicleSize.z))
  throw new Error('Vehicle tallest dimension must be its height')
// Each part is drawn at the combined model's own centre offset, so shifting every
// box by one site origin compares the parts where the basin really draws them.
const siteX=launchSites[0][1], siteZ=launchSites[0][2]
const worldAt=box=>box.clone().translate(V([siteX-models['aurora-rocket'].center[0],0,siteZ]))
const splitUnion=new T.Box3()
for(const box of Object.values(splitBoxes)) splitUnion.union(worldAt(box))
const worldRocket=worldAt(rocketBox)
const drift=Math.max(...['x','y','z'].flatMap(axis=>[
  Math.abs(splitUnion.min[axis]-worldRocket.min[axis]),
  Math.abs(splitUnion.max[axis]-worldRocket.max[axis])]))
if(drift>1e-3) throw new Error('Split parts drift from the combined vehicle by '+drift)
// Copy the combined GLB to the basin's own asset directory next to the parts.
await writeFile(basinDir+'/assets/aurora-rocket.glb',await readFile(dir+'/assets/aurora-rocket.glb'))
const splitModels={}
for(const [id,all] of Object.entries(splitBuilds)) {
  splitModels[id]=await writeModel(all,basinDir+'/assets/'+id+'.glb')
  if(splitModels[id].zUp) throw new Error('Split launch model must stay Y-up: '+id)
}
const entities=[]
function entity(id,name,shape,position,material,extra={}) {
  entities.push({id,name,bodyType:'static',shape,position,material,...extra})
}
const color=(hex,metalness=.1,roughness=.6)=>({
  color:[(hex>>16&255)/255,(hex>>8&255)/255,(hex&255)/255],metalness,roughness
})
const boxShape=(width,height,depth)=>({type:'box',width,height,depth})
entity('floor','Gallery deck',boxShape(110,.6,50),[0,-.3,0],color(0x263542))
for(let x=-52;x<=52;x+=4) for(const z of [-23,23])
  entity('edge-'+x+'-'+z,'Deck marker',boxShape(.8,.04,.16),[x,.025,z],color(0x49cad2),{colliderEnabled:false})
const placements=[
  ['aurora-rocket','Aurora launch vehicle',-34,0,0],
  ['atlas-spaceship','Atlas survey spacecraft',-3,0,7],
  ['international-space-station','International Space Station',32,0,10]
]
for(const [id,name,x,z,base] of placements) {
  const m=models[id]
  if(id!=='aurora-rocket'){
    entity(id+'-plinth',name+' display pedestal',boxShape(8,.8,8),[x,.4,z],color(0x435768,.4))
    entity(id+'-stem',name+' display support',boxShape(.35,base-.8,.35),[x,(base+.8)/2,z],color(0x71899a,.7))
  }
  entity(id,name,boxShape(.01,.01,.01),[x,base+m.center[1],z+m.center[2]],color(0xffffff),{
    model:id,modelScale:[m.size,m.size,m.size],colliderEnabled:false,
    ...(m.zUp?{modelRotation:[-Math.PI/2,0,0]}:{})
  })
}
entity('gallery-overview','Gallery overview',boxShape(.01,.01,.01),[0,25,0],color(0xffffff),{
  visible:false,colliderEnabled:false
})
const assets=Object.fromEntries(Object.keys(models).map(id=>[id,{type:'model',path:'assets/'+id+'.glb'}]))
const world={
  version:'1.0',
  world:{
    distanceCulling:false,gravity:[0,-9.81,0],ambientLight:[.55,.59,.65],
    directionalLight:{direction:[1,3,2],color:[1,.94,.84],intensity:1.6},
    skyColor:[.055,.085,.14],
    camera:{mode:'thirdPerson',control:'follow',target:'gallery-overview',distance:105,height:55},
    showFrameStats:false
  },assets,entities
}
await writeFile(dir+'/world.json',JSON.stringify(world,null,2)+'\n')
// Update the launch basin visuals while retaining its collision proxies.
const basin='public/exampleWorlds/self_hunt_rebuild/world.json'
let text=await readFile(basin,'utf8')
const doc=JSON.parse(text)
const rocketModel=models['aurora-rocket']
// The combined model stays available, but the basin now draws the fixed
// installation and the movable vehicle as two independent models.
const basinAssets={
  'aurora-launch-vehicle':{type:'model',path:'assets/aurora-rocket.glb'},
  'aurora-launch-installation':{type:'model',path:'assets/aurora-launch-installation.glb'},
  'aurora-vehicle':{type:'model',path:'assets/aurora-vehicle.glb'}
}
const missingAssets=Object.entries(basinAssets).filter(([id])=>!doc.assets[id])
for(const [id,asset] of Object.entries(basinAssets)) {
  if(doc.assets[id] && JSON.stringify(doc.assets[id])!==JSON.stringify(asset))
    throw new Error('Asset collision: '+id)
}
if(missingAssets.length) {
  const marker='"assets": {'
  if(!text.includes(marker)) throw new Error('Missing assets')
  text=text.replace(marker,marker+missingAssets
    .map(([id,asset])=>'\n    "'+id+'": '+JSON.stringify(asset)+',').join(''))
}
const blob=obj=>'    '+JSON.stringify(obj,null,2).replaceAll('\n','\n    ')
// A part placed at P + (partCentre - rocketCentre) reproduces the combined
// model exactly, so only the centre offset and the part's own size differ.
function partAt(id,name,modelId,base) {
  const part=splitModels[modelId]
  return {
    id,name,bodyType:'static',colliderEnabled:false,
    shape:{type:'box',width:.01,height:.01,depth:.01},
    position:base.map((v,axis)=>v+part.center[axis]-rocketModel.center[axis]),
    model:modelId,modelScale:Array(3).fill(part.size),
    rotation:[0,0,0],scale:[1,1,1]
  }
}
for(const [suffix,x,z] of launchSites) {
  const base=[x,rocketModel.center[1],z+rocketModel.center[2]]
  const pair=[
    partAt('aurora-installation-'+suffix,'Aurora launch installation • '+suffix,
      'aurora-launch-installation',base),
    partAt('aurora-vehicle-'+suffix,'Aurora launch vehicle • '+suffix,'aurora-vehicle',base)
  ]
  for(const part of pair) {
    const numbers=[...part.position,...part.modelScale,...part.rotation,...part.scale]
    if(!numbers.every(Number.isFinite)) throw new Error('Non-finite transform for '+part.id)
  }
  // Replace the single baked rocket entity with the pair. The first run still
  // sees the baked id, later runs see the split ids, so reruns are stable.
  const starts=['baked-visual-nocturne-rocket-'+suffix,'aurora-installation-'+suffix]
    .map(id=>text.indexOf('"id": "'+id+'"')).filter(at=>at>=0)
  if(!starts.length) throw new Error('Missing rocket entity for '+suffix)
  const vehicleAt=text.indexOf('"id": "aurora-vehicle-'+suffix+'"')
  const start=text.lastIndexOf('    {',Math.min(...starts))
  const end=text.indexOf('\n    }',vehicleAt>=0?vehicleAt:Math.max(...starts))+6
  if(start<0 || end<6) throw new Error('Cannot locate rocket entity for '+suffix)
  text=text.slice(0,start)+blob(pair[0])+',\n'+blob(pair[1])+text.slice(end)
}
const issId='international-space-station'
const issAsset={type:'model',path:'assets/international-space-station.glb'}
await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/international-space-station.glb',
  await readFile(dir+'/assets/international-space-station.glb'))
if(!doc.assets[issId]) {
  text=text.replace('"assets": {','"assets": {\n    "'+issId+'": '+JSON.stringify(issAsset)+',')
} else if(JSON.stringify(doc.assets[issId])!==JSON.stringify(issAsset)) {
  throw new Error('ISS asset collision')
}
const issEntity={
  id:'nocturne-orbital-iss',name:'International Space Station',
  bodyType:'static',shape:{type:'box',width:.01,height:.01,depth:.01},
  position:[45,10105,455],rotation:[.35,.12,0],model:issId,modelScale:[109,109,109],
  colliderEnabled:false
}
const existingIss=doc.entities.find(e=>e.id===issEntity.id)
if(existingIss) {
  // Keep the station's existing entry and refresh only the model wiring, so a
  // rerun does not reformat unrelated parts of this large world.
  const next={...existingIss,model:issEntity.model,modelScale:issEntity.modelScale,
    position:issEntity.position,colliderEnabled:issEntity.colliderEnabled}
  const at=text.indexOf('"id": "'+issEntity.id+'"')
  const start=text.lastIndexOf('    {',at), end=text.indexOf('\n    }',at)+6
  if(at<0 || start<0 || end<6) throw new Error('Cannot locate ISS')
  text=text.slice(0,start)+blob(next)+text.slice(end)
} else {
  const marker='\n  ],\n  "scripts":'
  if(!text.includes(marker)) throw new Error('Missing entities end')
  text=text.replace(marker,',\n'+blob(issEntity)+marker)
}
JSON.parse(text)
await writeFile(basin,text)
console.log('Generated spacecraft gallery, launch vehicles and orbital station',models)
