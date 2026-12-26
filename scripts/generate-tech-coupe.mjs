import * as THREE from 'three'
import { GLTFExporter } from 'three-stdlib'
import { writeFile } from 'node:fs/promises'

globalThis.FileReader = class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(value => { this.result = value; this.onloadend?.() }) }
  readAsDataURL(blob) { blob.arrayBuffer().then(value => { this.result = `data:${blob.type};base64,${Buffer.from(value).toString('base64')}`; this.onloadend?.() }) }
}

const scene = new THREE.Scene()
const material = (color, metalness=0, roughness=.5, emissive=0) =>
  new THREE.MeshStandardMaterial({ color, metalness, roughness, emissive, emissiveIntensity:.65 })
const body=material(0x126b78,.78,.22), dark=material(0x101b25,.55,.3)
const glass=material(0x102e42,.7,.14), rubber=material(0x101216,.05,.82)
const alloy=material(0xa6bac2,.87,.23), glow=material(0x6deaff,.3,.2,0x24b6ce)
const tail=material(0xff3d53,.2,.3,0xb40b20), carbon=material(0x273c44,.65,.3)

function mesh(name, geometry, mat, p, s=[1,1,1], rotation=[0,0,0]) {
  const o=new THREE.Mesh(geometry,mat); o.name=name
  o.position.set(...p); o.scale.set(...s); o.rotation.set(...rotation); scene.add(o); return o
}
function sphere(n,p,s,m){ return mesh(n,new THREE.SphereGeometry(1,32,20),m,p,s) }
function box(n,p,s,m){ return mesh(n,new THREE.BoxGeometry(...s),m,p) }
function cylinder(n,p,r,h,m,rotation=[0,0,0]){
  return mesh(n,new THREE.CylinderGeometry(r,r,h,32),m,p,[1,1,1],rotation)
}
function shapeMesh(name, shape, depth, mat, z, bevel=.05){
  return mesh(name,new THREE.ExtrudeGeometry(shape,{depth,bevelEnabled:true,bevelThickness:bevel,bevelSize:bevel,bevelSegments:3,curveSegments:18}),mat,[0,0,z])
}

// Front is -X in asset coordinates. This matches the actual driving direction.
const profile=new THREE.Shape()
profile.moveTo(-1.83,.48)
profile.quadraticCurveTo(-1.98,.49,-1.96,.68)
profile.quadraticCurveTo(-1.93,.84,-1.65,.88)
profile.bezierCurveTo(-1.02,1.00,.84,.97,1.56,.87)
profile.quadraticCurveTo(1.91,.84,1.93,.66)
profile.quadraticCurveTo(1.94,.48,1.78,.46)
profile.closePath()
shapeMesh('flowing body shell',profile,1.42,body,-.71,.075)
sphere('front lower bumper',[-1.78,.51,0],[.23,.16,.73],dark)
sphere('rear lower diffuser',[1.77,.5,0],[.21,.17,.73],dark)
sphere('hood contour',[-1.17,.865,0],[.69,.105,.69],body)
sphere('rear deck contour',[1.26,.84,0],[.56,.11,.68],body)

const roof=new THREE.Shape()
roof.moveTo(-1.03,.86)
roof.bezierCurveTo(-.78,1.00,-.66,1.36,-.34,1.43)
roof.bezierCurveTo(-.06,1.52,.40,1.51,.64,1.39)
roof.bezierCurveTo(.83,1.29,.96,1.02,1.17,.87)
roof.closePath()
shapeMesh('panoramic glass canopy',roof,1.18,glass,-.59,.045)
sphere('roof central spine',[.13,1.46,0],[.55,.055,.59],carbon)
for (const z of [-.67,.67]) {
  sphere('window sill',[.03,.93,z],[1.08,.04,.055],alloy)
  mesh('window pillar',new THREE.CapsuleGeometry(.035,.38,5,12),carbon,[.2,1.18,z],[1,1,1],[0,0,-.12])
  sphere('door panel',[-.05,.7,z*1.12],[.78,.15,.045],body)
  sphere('door handle',[.53,.825,z*1.14],[.16,.025,.023],alloy)
  sphere('illuminated side blade',[-.06,.51,z*1.13],[1.1,.035,.038],glow)
  sphere('rear intake',[1.1,.69,z*1.12],[.24,.095,.023],dark)
  for(let i=0;i<3;i++) box('intake blade',[1.02+i*.1,.69,z*1.15],[.035,.13,.025],alloy)
  sphere('wing mirror',[-.68,1.04,z*1.28],[.15,.065,.09],carbon)
}

function wheel(x,z){
  const outer=Math.sign(z)
  cylinder('performance tire',[x,.37,z],.37,.25,rubber,[Math.PI/2,0,0])
  mesh('rounded tire shoulder',new THREE.TorusGeometry(.292,.078,12,48),rubber,[x,.37,z+outer*.125],[1,1,1])
  cylinder('forged wheel',[x,.37,z+outer*.136],.255,.03,alloy,[Math.PI/2,0,0])
  cylinder('wheel inset',[x,.37,z+outer*.155],.202,.035,dark,[Math.PI/2,0,0])
  for(let i=0;i<10;i++){
    const a=i*Math.PI*2/10
    mesh('aero turbine spoke',new THREE.BoxGeometry(.045,.175,.025),alloy,
      [x+Math.sin(a)*.1,.37+Math.cos(a)*.1,z+outer*.18],[1,1,1],[0,0,-a-.18])
  }
  cylinder('wheel center',[x,.37,z+outer*.19],.06,.03,glow,[Math.PI/2,0,0])
}
for(const x of [-1.23,1.23])for(const z of [-.79,.79])wheel(x,z)

for(const z of [-.46,.46]){
  sphere('front headlamp',[-2.015,.75,z],[.045,.065,.25],glow)
  sphere('tail lamp',[1.99,.76,z],[.045,.055,.25],tail)
  sphere('hood vent',[-1.18,.97,z*.8],[.27,.018,.12],carbon)
  for(let i=0;i<3;i++)box('hood vent fin',[-1.36+i*.13,.986,z*.8],[.03,.018,.2],alloy)
}
sphere('front light signature',[-2.025,.74,0],[.03,.025,.65],glow)
sphere('rear light signature',[2.005,.76,0],[.03,.03,.65],tail)
sphere('hood spine',[-1.12,.979,0],[.62,.018,.028],glow)
sphere('rear spoiler',[1.57,1.09,0],[.25,.06,.82],carbon)
for(const z of [-.52,.52]) cylinder('spoiler mount',[1.57,.99,z],.035,.22,alloy)
for(const z of [-.48,.48]) cylinder('rear diffuser jet',[1.95,.49,z],.09,.12,alloy,[0,0,Math.PI/2])
const exporter=new GLTFExporter()
const data=await new Promise((resolve,reject)=>exporter.parse(scene,resolve,reject,{binary:true}))
await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/plaza-coupe.glb',Buffer.from(data))
