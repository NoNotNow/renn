/** Build the original porcelain and bronze fox sculpture for the Crossroads. */
import * as THREE from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { writeFile } from 'node:fs/promises'

globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.() })
  }
}
const scene = new THREE.Scene()
const porcelain = new THREE.MeshStandardMaterial({ color: 0xf2e5cb, metalness: .22, roughness: .28 })
const gold = new THREE.MeshStandardMaterial({ color: 0xd5a345, metalness: .75, roughness: .26 })
const jade = new THREE.MeshStandardMaterial({ color: 0x207c79, metalness: .45, roughness: .32 })
const dark = new THREE.MeshStandardMaterial({ color: 0x25383b, metalness: .45, roughness: .29 })
const rose = new THREE.MeshStandardMaterial({ color: 0xa9444a, metalness: .35, roughness: .34 })
function mesh(geometry, material, position, name) {
  const m = new THREE.Mesh(geometry, material)
  m.position.set(...position); m.name = name; scene.add(m); return m
}
function oval(pos, scale, material, name, rotation = [0,0,0]) {
  const m = mesh(new THREE.SphereGeometry(1, 24, 16), material, pos, name)
  m.scale.set(...scale); m.rotation.set(...rotation); return m
}
function cone(pos, radius, height, material, name, rotation = [0,0,0], sides = 24) {
  const m = mesh(new THREE.ConeGeometry(radius, height, sides), material, pos, name)
  m.rotation.set(...rotation); return m
}
function ring(pos, radius, tube, material, rotation = [Math.PI/2,0,0]) {
  const m = mesh(new THREE.TorusGeometry(radius, tube, 10, 48), material, pos, 'Cast bronze inlay')
  m.rotation.set(...rotation)
}
mesh(new THREE.CylinderGeometry(.91, 1, .12, 48), jade, [0,.06,0], 'Sculpture foot')
ring([0,.13,0], .87, .035, gold)

// Nine swept, tapering porcelain tails. Vertex colors add a gilded tip.
const tailMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .48, roughness: .31 })
const ivoryColor = new THREE.Color(0xf2e5cb), tipColor = new THREE.Color(0xc89135)
for (let i=0; i<9; i++) {
  const a = (i-4)*.295
  const x = 2.25*Math.sin(a), y = 1.36+2.9*Math.cos(a)
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(x*.10,.42,-.45),
    new THREE.Vector3(x*.46,.75+(y-.8)*.20,-.94),
    new THREE.Vector3(x*1.07,y*.70,-1.16-.24*Math.cos(a)),
    new THREE.Vector3(x,y,-.92),
    new THREE.Vector3(x*.91,y+.19,-.80)
  ])
  const n=32, sides=12, frames=curve.computeFrenetFrames(n,false)
  const pos=[], colors=[], idx=[]
  for(let j=0;j<=n;j++) {
    const t=j/n, p=curve.getPointAt(t)
    const radius=(.12+.31*Math.sin(Math.PI*Math.pow(t,.83))) * (1-Math.pow(t,8)) + .008
    const c=ivoryColor.clone().lerp(tipColor, THREE.MathUtils.smoothstep(t,.70,.90))
    for(let k=0;k<sides;k++) {
      const angle=k/sides*Math.PI*2
      const v=p.clone().addScaledVector(frames.normals[j],radius*Math.cos(angle))
        .addScaledVector(frames.binormals[j],radius*Math.sin(angle))
      pos.push(v.x,v.y,v.z); colors.push(c.r,c.g,c.b)
      if(j<n){const u=j*sides+k, vj=j*sides+(k+1)%sides
        idx.push(u,vj,u+sides,vj,vj+sides,u+sides)}
    }
  }
  const g=new THREE.BufferGeometry()
  g.setIndex(idx);g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3))
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));g.computeVertexNormals()
  mesh(g,tailMaterial,[0,0,0],'Swept tail '+(i+1))
}
// Seated body, paws, and the raised head.
oval([0,1.05,.05],[.63,.93,.58],porcelain,'Seated body',[.15,0,0])
for(const side of [-1,1]) {
  oval([side*.47,.49,.02],[.40,.48,.46],porcelain,'Haunch')
  oval([side*.29,.52,.45],[.18,.44,.19],porcelain,'Foreleg')
  oval([side*.29,.20,.57],[.21,.13,.33],porcelain,'Paw')
  for(let j=-1;j<=1;j++) oval([side*.29+j*.085,.20,.81],[.045,.055,.10],gold,'Gilded toe')
}
oval([0,1.76,.18],[.46,.54,.42],porcelain,'Neck')
ring([0,1.69,.16],.43,.055,gold)
oval([0,1.57,.58],[.12,.17,.065],jade,'Jade collar pendant',[0,0,Math.PI/4])
oval([0,2.13,.37],[.61,.53,.52],porcelain,'Fox head')
for(const side of [-1,1]) {
  oval([side*.48,2.02,.37],[.33,.27,.39],porcelain,'Cheek ruff',[0,0,side*.4])
  oval([side*.26,2.20,.775],[.20,.12,.075],gold,'Eye surround',[0,side*.35,side*-.22])
  oval([side*.27,2.20,.817],[.13,.072,.052],dark,'Obsidian eye',[0,side*.35,side*-.22])
  oval([side*.31,2.35,.72],[.23,.045,.055],gold,'Brow',[0,side*.2,side*-.25])
  cone([side*.38,2.67,.27],.23,.71,porcelain,'Pointed ear',[0,0,side*-.23],4)
  cone([side*.40,2.68,.37],.13,.51,rose,'Ear inset',[0,0,side*-.23],4)
}
oval([0,2.04,.83],[.27,.20,.34],porcelain,'Muzzle')
oval([0,2.10,1.105],[.14,.095,.105],dark,'Nose')
oval([0,2.48,.69],[.085,.15,.045],jade,'Forehead jewel',[0,0,Math.PI/4])
const glb = await new GLTFExporter().parseAsync(scene, { binary: true })
await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/crossroads-guardian.glb', Buffer.from(glb))
const box = new THREE.Box3().setFromObject(scene)
console.log('Guardian bounds', box.min.toArray(), box.max.toArray())
