import { writeFileSync } from 'node:fs'

const entities = [{ id: 'runner', name: 'Sky Steps', characterRef: 'explorer-traversal', position: [0, 0.95, 4], rotation: [0, 0, 0] }]
const limestone = [0.85, 0.73, 0.56], amber = [1, 0.62, 0.12], teal = [0.1, 0.42, 0.43]
const clay = [0.69, 0.32, 0.2], slate = [0.17, 0.26, 0.32]
const detail = { colliderEnabled: false }
function box(id, position, width, height, depth, color, options = {}) {
  entities.push({ id, bodyType: 'static', position, shape: { type: 'box', width, height, depth },
    material: { color, roughness: 0.85 }, ...options })
}
function deck(id, near, far, top, color) {
  box(id, [0, top / 2, (near + far) / 2], 4, top, near - far, color)
  for (const z of [near - 0.1, far + 0.1]) {
    box(id + '-lip-' + z, [0, top + 0.008, z], 4, 0.016, 0.18, amber, detail)
  }
  for (const x of [-1.94, 1.94]) {
    box(id + '-trim-' + x, [x, top + 0.008, (near + far) / 2], 0.1, 0.016, near - far, slate, detail)
  }
}
box('courtyard', [0, -0.5, -12], 36, 1, 50, limestone)
deck('grip', 0, -6, 2.5, clay)
deck('landing', -7.7, -12, 2.5, teal)
deck('lookout', -12, -16, 5.5, clay)
box('ladder', [0, 4, -11.8], 1.15, 3, 0.12, amber, { colliderSensor: true, ladder: true, visible: false })
for (const x of [-0.52, 0.52]) box('rail-' + x, [x, 4, -11.8], 0.09, 3.2, 0.12, slate, detail)
for (let i = 0; i < 10; i++) box('rung-' + i, [0, 2.7 + i * 0.3, -11.77], 1.1, 0.08, 0.09, amber, detail)
for (let i = 0; i < 22; i++) {
  const height = (22 - i) * 0.25
  box('step-' + i, [0, height / 2, -16.25 - i * 0.5], 4, height, 0.5, i % 2 ? limestone : teal)
}
for (const x of [-8, 8]) {
  for (let i = 0; i < 8; i++) {
    const z = 5 - 5 * i
    box('pillar-' + x + '-' + i, [x, 3, z], 1, 6, 1, clay)
    box('capital-' + x + '-' + i, [x, 6, z], 1.45, 0.45, 1.45, amber)
  }
  box('beam-' + x, [x, 6.5, -12.5], 1.3, 0.6, 37, teal)
}
const world = {
  gravity: [0, -60, 0], ambientLight: [0.62, 0.68, 0.75], skyColor: [0.52, 0.77, 0.92],
  directionalLight: { direction: [1, 2, 1], color: [1, 0.9, 0.74], intensity: 1.4 },
  camera: { control: 'follow', mode: 'thirdPerson', target: 'runner', distance: 4.5, height: 2, targetVerticalAngle: 3 },
}
writeFileSync('public/exampleWorlds/sky_steps/world.json', JSON.stringify({ version: '1.0', world, entities }, null, 2) + '\n')
