/** Place a navigation instrument beside the street in each village. */
import { readFile, writeFile } from 'node:fs/promises'
import { createSelfHuntNavigationScript, SELF_HUNT_NAVIGATION_SCRIPT_ID } from './self-hunt-navigation.mjs'

const path = 'public/exampleWorlds/self_hunt_rebuild/world.json'
let text = await readFile(path, 'utf8')
const world = JSON.parse(text)
if (world.entities.some(entity => entity.id === 'self-hunt-nav-1')) {
  throw new Error('Navigation instruments are already installed.')
}
// Level terrace positions, clear of the street, lamps and house walls.
const villages = [
  ['Sunstone Court', -273, -132], ['Savannah Lanterns', -218, -292],
  ['Painted Highlands', -13, -362], ['Jade Lanterns', 207, -292],
  ['Boreal Crossing', 267, -67], ['Tidal Myth Isles', 177, 168],
  ['Astral Crags', -183, 188], ['Ochre Waterholes', -353, 88],
]
const entities = []
villages.forEach(([name, x, z], index) => {
  const id = 'self-hunt-nav-' + (index + 1)
  const base = { bodyType: 'static', colliderEnabled: false }
  entities.push(
    { ...base, id: id + '-base', name: name + ' • navigation shrine base', mapLabel: name + ' navigation shrine',
      shape: { type: 'box', width: 1.65, height: .22, depth: 1.65 },
      position: [x, .16, z], material: { color: [.42, .20, .13], roughness: .8 } },
    { ...base, id: id + '-column', name: name + ' • navigation shrine column',
      shape: { type: 'cylinder', radius: .46, height: .68 },
      position: [x, .6, z], material: { color: [.60, .34, .18], roughness: .65 } },
    { ...base, id: id + '-cap', name: name + ' • navigation shrine cap',
      shape: { type: 'cylinder', radius: .66, height: .16 },
      position: [x, .98, z], material: { color: [.78, .54, .23], metalness: .5, roughness: .4 } },
    { ...base, id, name: name + ' • navigation instrument',
      shape: { type: 'box', width: .1, height: .1, depth: .1 },
      position: [x, 1.52, z], model: 'navigation-instrument', modelScale: [.86, .86, .86],
      scripts: [SELF_HUNT_NAVIGATION_SCRIPT_ID] },
  )
})
function insertAfter(marker, value) {
  if (!text.includes(marker)) throw new Error('Missing world marker ' + marker)
  text = text.replace(marker, marker + value)
}
insertAfter('  "assets": {\n', '    "navigation-instrument": {"type":"model","path":"assets/navigation-instrument.glb"},\n')
insertAfter('  "entities": [\n', entities.map(entity => '    ' + JSON.stringify(entity) + ',\n').join(''))
insertAfter('  "scripts": {\n', '    ' + JSON.stringify(SELF_HUNT_NAVIGATION_SCRIPT_ID) + ': ' +
  JSON.stringify(createSelfHuntNavigationScript()) + ',\n')
JSON.parse(text)
await writeFile(path, text)
