import * as THREE from 'three'
import { GLTFExporter } from 'three-stdlib'
import { writeFile } from 'node:fs/promises'

globalThis.FileReader = class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(value => { this.result = value; this.onloadend?.() }) }
  readAsDataURL(blob) { blob.arrayBuffer().then(value => { this.result = `data:${blob.type};base64,${Buffer.from(value).toString('base64')}`; this.onloadend?.() }) }
}
const scene = new THREE.Scene()
const mat = (color, metalness=0, roughness=.5, emissive=0) => new THREE.MeshStandardMaterial({color, metalness, roughness, emissive, emissiveIntensity: .65})
const body=mat(0x126b78,.72,.24), dark=mat(0x101b25,.55,.3), glass=mat(0x183a50,.65,.16), tire=mat(0x101216,.05,.85), alloy=mat(0x9aaab2,.85,.23), glow=mat(0x60eaff,.35,.2,0x24b6ce), tail=mat(0xff3d53,.2,.3,0xb40b20)
function box(name, p, s, m, rot=0) { const o=new THREE.Mesh(new THREE.BoxGeometry(...s),m);o.name=name;o.position.set(...p);o.rotation.z=rot;scene.add(o);return o }
function wheel(x,z){ const g=new THREE.CylinderGeometry(.36,.36,.25,32);g.rotateX(Math.PI/2);const w=new THREE.Mesh(g,tire);w.position.set(x,.39,z);scene.add(w);const hub=new THREE.Mesh(new THREE.CylinderGeometry(.22,.22,.26,20),alloy);hub.geometry.rotateX(Math.PI/2);hub.position.set(x,.39,z);scene.add(hub);for(let i=0;i<5;i++){const a=i*Math.PI*2/5;box('turbine spoke',[x+Math.sin(a)*.12,.39+Math.cos(a)*.12,z+Math.sign(z)*.14],[.045,.22,.025],dark,-a)} }
// Long axis is X. The world rotates this model into its driving direction.
box('lower chassis',[0,.47,0],[3.75,.34,1.66],dark)
const profile=new THREE.Shape();profile.moveTo(-1.85,.51);profile.lineTo(1.86,.51);profile.lineTo(1.78,.78);profile.lineTo(.9,.91);profile.lineTo(-1.48,.93);profile.lineTo(-1.85,.78);profile.closePath()
const hull=new THREE.Mesh(new THREE.ExtrudeGeometry(profile,{depth:1.55,bevelEnabled:false}),body);hull.position.z=-.775;scene.add(hull)
box('front nose',[-1.68,.78,0],[.4,.28,1.48],body)
box('rear deck',[1.48,.9,0],[.57,.14,1.52],body)
// Cabin wedge with sloping front and rear, built as an extruded polygon.
const shape=new THREE.Shape();shape.moveTo(-1.06,0);shape.lineTo(-.36,.48);shape.lineTo(.5,.48);shape.lineTo(1.15,0);shape.closePath()
const cabin=new THREE.Mesh(new THREE.ExtrudeGeometry(shape,{depth:1.26,bevelEnabled:false}),glass);cabin.position.set(0,.91,-.63);scene.add(cabin)
box('roof',[.07,1.42,0],[.96,.07,1.29],dark)
for(const z of [-.67,.67]) {box('window sill',[.05,1.02,z],[2.12,.08,.08],alloy);box('pillar',[.1,1.19,z],[.09,.37,.09],dark);box('side skirt',[0,.48,z*1.21],[2.1,.10,.08],glow)}
for(const x of [-1.25,1.25])for(const z of [-.81,.81])wheel(x,z)
for(const z of [-.48,.48]) {box('headlamp',[-1.88,.8,z],[.035,.13,.5],glow);box('tail lamp',[1.86,.82,z],[.035,.13,.5],tail)}
box('hood spine',[-1.15,.955,0],[1.1,.025,.06],glow)
box('rear light strip',[1.87,.88,0],[.035,.06,1.35],tail)
box('spoiler',[1.56,1.15,0],[.27,.09,1.55],dark)
for(const z of [-.58,.58])box('spoiler mount',[1.57,1.04,z],[.1,.22,.1],alloy)
// The model points along +X, which the world rotates to its -Z forward direction.
const oriented = new THREE.Group()
while (scene.children.length) oriented.add(scene.children[0])
oriented.rotation.y = Math.PI
scene.add(oriented)
const exporter = new GLTFExporter()
const data=await new Promise((resolve,reject)=>exporter.parse(scene,resolve,reject,{binary:true}))
await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/plaza-coupe.glb',Buffer.from(data))
