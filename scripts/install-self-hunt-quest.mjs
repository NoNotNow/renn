/** Install the shrine encounter and wreck into the checked-in example world.
 * Edits only targeted JSON fragments so unrelated world formatting is preserved.
 */
import { readFile, writeFile } from 'node:fs/promises'
import * as THREE from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { createSelfHuntScripts, SELF_HUNT_FOX_SCRIPT_ID, SELF_HUNT_START_SCRIPT_ID } from './self-hunt-gameplay.mjs'

globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.() })
  }
}
const directory = 'public/exampleWorlds/self_hunt_rebuild'
const worldPath = directory + '/world.json'
let source = await readFile(worldPath, 'utf8')
const world = JSON.parse(source)
if (world.entities.some(entity => entity.id === 'self-hunt-fox-guide')) {
  throw new Error('The encounter is already installed. Update its script explicitly before reinstalling.')
}

// The key is a single movable model, so collecting it removes every visible part.
const key = new THREE.Group()
const gold = new THREE.MeshStandardMaterial({ color: 0xf3bd59, metalness: .65, roughness: .3, emissive: 0x7d3908, emissiveIntensity: .35 })
const enamel = new THREE.MeshStandardMaterial({ color: 0xc13e28, metalness: .2, roughness: .35 })
function piece(geometry, material, x, y, z) {
  const mesh = new THREE.Mesh(geometry, material)
  mesh.position.set(x, y, z)
  key.add(mesh)
  return mesh
}
piece(new THREE.TorusGeometry(.23, .052, 10, 32), gold, 0, .27, 0)
piece(new THREE.CylinderGeometry(.045, .045, .56, 12), gold, 0, -.19, 0)
piece(new THREE.BoxGeometry(.24, .085, .09), gold, .10, -.40, 0)
piece(new THREE.BoxGeometry(.11, .13, .09), gold, .18, -.35, 0)
const jewel = piece(new THREE.OctahedronGeometry(.105), enamel, 0, .27, 0)
jewel.rotation.z = Math.PI / 4
const keyGlb = await new GLTFExporter().parseAsync(key, { binary: true })
await writeFile(directory + '/assets/shrine-key.glb', Buffer.from(keyGlb))

const scripts = createSelfHuntScripts()
const assets = {
  'white-kitsune': { type: 'model', path: 'assets/white-kitsune.glb' },
  'hunt-wreck': { type: 'model', path: 'assets/hunt-wreck.glb' },
  'shrine-key': { type: 'model', path: 'assets/shrine-key.glb' },
}
const entities = [
  {
    id: 'self-hunt-fox-guide', name: 'White kitsune guide', bodyType: 'kinematic',
    colliderEnabled: false, shape: { type: 'box', width: .1, height: .1, depth: .1 },
    position: [-10, 1.3, -114], rotation: [0, Math.PI, 0],
    model: 'white-kitsune', modelScale: [3.2, 3.2, 3.2], modelRotation: [0, Math.PI, 0],
    scripts: [SELF_HUNT_FOX_SCRIPT_ID],
  },
  {
    id: 'self-hunt-shrine-key', name: 'Vehicle key at the fox shrine', bodyType: 'static',
    colliderEnabled: false, shape: { type: 'box', width: .1, height: .1, depth: .1 },
    position: [-15, 1.25, -116], rotation: [0, 0, 0],
    model: 'shrine-key', modelScale: [1.15, 1.15, 1.15],
  },
  {
    id: 'self-hunt-key-plinth', name: 'Fox shrine key pedestal', mapLabel: 'Fox shrine', bodyType: 'static',
    colliderEnabled: false, shape: { type: 'cylinder', radius: .38, height: .5 },
    position: [-15, .45, -116], material: { color: [.42, .16, .08], metalness: .45, roughness: .5 },
  },
  {
    id: 'self-hunt-wreck', name: 'Crashed explorer spacecraft', mapLabel: 'Crash site', bodyType: 'static',
    shape: { type: 'box', width: 10, height: 4, depth: 16 },
    position: [30, 2.5, 64], rotation: [0, 0, 0],
    model: 'hunt-wreck', modelScale: [18, 18, 18],
  },
]
function insertAfter(marker, text) {
  if (!source.includes(marker)) throw new Error('Missing world marker ' + marker)
  source = source.replace(marker, marker + text)
}
insertAfter('  "assets": {\n', Object.entries(assets).map(([id, asset]) => '    ' + JSON.stringify(id) + ': ' + JSON.stringify(asset) + ',\n').join(''))
insertAfter('  "entities": [\n', entities.map(entity => '    ' + JSON.stringify(entity) + ',\n').join(''))
insertAfter('  "scripts": {\n', Object.entries(scripts).map(([id, script]) => '    ' + JSON.stringify(id) + ': ' + JSON.stringify(script) + ',\n').join(''))
const start = source.indexOf('      "id": "explorer-player"')
const end = source.indexOf('\n    },', start)
if (start < 0 || end < 0) throw new Error('Missing explorer entity')
let explorer = source.slice(start, end)
const originalPosition = '"position": [\n        0,\n        1.055,\n        -15\n      ]'
const originalRotation = '"rotation": [\n        0,\n        3.141592653589793,\n        0\n      ]'
if (!explorer.includes(originalPosition) || !explorer.includes(originalRotation)) throw new Error('Unexpected explorer pose')
explorer = explorer.replace(originalPosition, '"position": [\n        19,\n        1.055,\n        74\n      ]')
  .replace(originalRotation, '"rotation": [\n        0,\n        0,\n        0\n      ]')
  .replace('"scripts": ["explorer-guard-contact"]', '"scripts": ["explorer-guard-contact", ' + JSON.stringify(SELF_HUNT_START_SCRIPT_ID) + ']')
source = source.slice(0, start) + explorer + source.slice(end)
source = source.replace('ctx.setPosition(id, 0, 1.055, -15)', 'ctx.setPosition(id, 19, 1.055, 74)')
const parsed = JSON.parse(source)
if (!parsed.scripts[SELF_HUNT_FOX_SCRIPT_ID]) throw new Error('Encounter script missing')
await writeFile(worldPath, source)
