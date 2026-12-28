/** Generate the collectible navigation instrument used at the village monuments. */
import * as THREE from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { writeFile } from 'node:fs/promises'

globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.() })
  }
}
const root = new THREE.Group()
root.name = 'NavigationInstrument'
const brass = new THREE.MeshStandardMaterial({ color: 0xc89243, metalness: .7, roughness: .3 })
const ceramic = new THREE.MeshStandardMaterial({ color: 0x16465b, metalness: .35, roughness: .34 })
const light = new THREE.MeshStandardMaterial({
  color: 0x64e4ef, emissive: 0x1c8394, emissiveIntensity: .65, metalness: .2, roughness: .22,
})
function add(geometry, material, position = [0, 0, 0]) {
  const mesh = new THREE.Mesh(geometry, material)
  mesh.position.set(...position)
  root.add(mesh)
  return mesh
}
add(new THREE.TorusGeometry(.36, .035, 10, 48), brass)
const inner = add(new THREE.TorusGeometry(.26, .022, 8, 40), ceramic)
inner.rotation.y = Math.PI / 3
const core = add(new THREE.OctahedronGeometry(.23), light)
core.scale.y = 1.4
for (let i = 0; i < 8; i++) {
  const a = i * Math.PI / 4
  const mark = add(new THREE.BoxGeometry(.035, .085, .055), brass,
    [Math.sin(a) * .35, Math.cos(a) * .35, .02])
  mark.rotation.z = -a
}
const glb = await new GLTFExporter().parseAsync(root, { binary: true })
await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/navigation-instrument.glb', Buffer.from(glb))
