import { readFileSync, writeFileSync } from 'node:fs'

const source = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8'))
const entities = []
const colors = {
  ground: [0.48, 0.43, 0.32], stone: [0.49, 0.42, 0.33],
  cream: [0.88, 0.74, 0.51], clay: [0.73, 0.36, 0.23],
  rose: [0.78, 0.49, 0.36], teal: [0.16, 0.46, 0.43],
  roof: [0.62, 0.26, 0.15], wood: [0.27, 0.17, 0.11],
  window: [0.12, 0.25, 0.28], gold: [0.98, 0.72, 0.22],
  leaf: [0.25, 0.43, 0.23], leafLight: [0.38, 0.53, 0.25],
}
function shape(id, name, geometry, position, color, options = {}) {
  entities.push({
    id, name, bodyType: 'static', shape: geometry, position,
    rotation: [0, 0, 0], friction: 0.9,
    material: { color: colors[color], roughness: 0.9 },
    ...options,
  })
}
function box(id, name, x, y, z, w, h, d, color, options) {
  shape(id, name, { type: 'box', width: w, height: h, depth: d }, [x, y, z], color, options)
}
const decor = { colliderEnabled: false }
box('village-ground', 'Village square', 0, -0.5, -24, 110, 1, 150, 'ground')
box('main-street', 'Stone lane', 0, 0.015, -24, 16, 0.03, 140, 'stone', decor)

// Each roof is a solid house. The spaces between them are open to the street.
const roofs = [
  [0, 12, 3, 3.15, 7], [0.4, 0.5, -7.5, 3.15, 6],
  [-0.5, -10, -18, 3.85, 5.5], [0.4, -20.4, -29.4, 4.55, 5],
  [0, -31.8, -40.8, 3, 6], [0, -43.2, -52.2, 3.7, 6],
  [0, -69, -79, 9.2, 8],
]
function house(id, x, near, far, top, width, wall) {
  const z = (near + far) / 2, depth = near - far
  box(id + '-base', 'Stone foundation', x, 0.2, z, width + 0.2, 0.4, depth, 'stone')
  box(id + '-wall', 'Plaster house', x, (top - 0.2) / 2, z, width - 0.15, top - 0.2, depth - 0.12, wall)
  box(id, 'Terrace roof', x, top - 0.12, z, width, 0.24, depth, 'teal')
  // Flush edge tiles keep the landing surface clear.
  for (const side of [-1, 1]) {
    box(id + '-edge-' + side, 'Glazed roof edge', x + side * (width / 2 - 0.16), top + 0.004, z,
      0.24, 0.012, depth - 0.1, 'gold', decor)
    for (let k = 0; k < Math.floor(depth / 2.4); k++) {
      const wz = far + 1.3 + k * 2.4
      box(id + '-frame-' + side + '-' + k, 'Window frame', x + side * (width / 2 - 0.055), 1.65, wz,
        0.13, 1.25, 1.05, 'wood', decor)
      box(id + '-pane-' + side + '-' + k, 'Blue window', x + side * (width / 2 + 0.02), 1.65, wz,
        0.06, 0.91, 0.75, 'window', decor)
      box(id + '-sill-' + side + '-' + k, 'Stone sill', x + side * (width / 2 + 0.1), 1.04, wz,
        0.34, 0.13, 1.2, 'cream', decor)
    }
  }
  for (let k = 0; k < Math.floor(depth / 2); k++) {
    for (const side of [-1, 1]) {
      box(id + '-tile-' + side + '-' + k, 'Roof border tile', x + side * (width / 2 - 0.5),
        top + 0.006, far + 0.8 + k * 2, 0.3, 0.012, 0.6, 'cream', decor)
    }
  }
}
roofs.forEach(([x, near, far, top, width], i) => house('roof-' + i, x, near, far, top, width, ['cream', 'rose', 'clay'][i % 3]))

// Seven broad steps lead from the square onto the first terrace.
for (let i = 0; i < 7; i++) {
  const h = (i + 1) * 0.45
  box('entry-step-' + i, 'Entry stair', 0, h / 2, 19.8 - i * 1.2, 3.6, h, 1.2, 'cream')
}
// A long staircase rises from the sixth roof to the village lookout.
for (let i = 0; i < 10; i++) {
  const h = 3.7 + (i + 1) * 0.55
  box('lookout-step-' + i, 'Lookout stair', 0, h / 2, -53.04 - i * 1.68, 3.4, h, 1.68, 'clay')
}
// Side route with climbable ledges from the street.
for (let i = 0; i < 8; i++) {
  const h = (i + 1) * 0.7
  box('climb-ledge-' + i, 'Climbing ledge', 7.5, h / 2, 7 - i * 1.7, 2.3, h, 1.7, 'stone')
}
box('climb-deck', 'Side lookout', 7.5, 5.45, -7.1, 3.2, 0.3, 3.1, 'teal')
// Low stone blocks on the side route offer a descent back to the main roofs.
box('side-step', 'Return ledge', 5.1, 2.25, -10.8, 2.1, 4.5, 2.2, 'cream')

// Village houses flank the training lane. Sloped tile roofs use paired slabs.
for (const side of [-1, 1]) {
  for (let i = 0; i < 7; i++) {
    const x = side * (16 + (i % 2) * 2), z = 24 - i * 16
    const h = [4.1, 5.6, 3.5, 6.4][i % 4], id = 'home-' + side + '-' + i
    box(id + '-foot', 'House footing', x, 0.22, z, 8.6, 0.44, 10.6, 'stone')
    box(id, 'Village house', x, h / 2, z, 8, h, 10, ['cream', 'rose', 'clay'][i % 3])
    for (const s of [-1, 1]) {
      box(id + '-roof-' + s, 'Terracotta roof', x + s * 2.1, h + 0.72, z,
        4.8, 0.28, 10.8, 'roof', { ...decor, rotation: [0, 0, -s * 0.35] })
    }
    box(id + '-ridge', 'Roof ridge', x, h + 1.52, z, 0.38, 0.3, 10.9, 'clay', decor)
    box(id + '-door', 'Timber door', x - side * 4.02, 1.12, z, 0.12, 2.24, 1.45, 'wood', decor)
    for (const dz of [-3.1, 3.1]) {
      box(id + '-window-' + dz, 'Shuttered window', x - side * 4.04, 2.3, z + dz, 0.16, 1.2, 1.4, 'window', decor)
      box(id + '-sill-' + dz, 'Window sill', x - side * 4.16, 1.65, z + dz, 0.4, 0.16, 1.7, 'cream', decor)
    }
  }
  for (let i = 0; i < 9; i++) {
    const x = side * 10.8, z = 30 - i * 13, id = 'tree-' + side + '-' + i
    shape(id + '-trunk', 'Tree trunk', { type: 'cylinder', radius: 0.22, height: 2.1 }, [x, 1.05, z], 'wood', decor)
    shape(id + '-crown', 'Tree canopy', { type: 'sphere', radius: 1.35 }, [x, 2.65, z], i % 2 ? 'leaf' : 'leafLight', decor)
  }
}
// Timber lanterns line the lane, and a banner crowns the lookout.
for (const side of [-1, 1]) {
  for (let i = 0; i < 10; i++) {
    const x = side * 8.9, z = 28 - i * 11.5, id = 'lantern-' + side + '-' + i
    shape(id + '-post', 'Lantern post', { type: 'cylinder', radius: 0.1, height: 3.2 }, [x, 1.6, z], 'wood', decor)
    box(id + '-lamp', 'Amber lantern', x, 3.3, z, 0.46, 0.65, 0.46, 'gold', decor)
    shape(id + '-cap', 'Lantern cap', { type: 'cone', radius: 0.4, height: 0.3 }, [x, 3.74, z], 'roof', decor)
  }
  box('lookout-parapet-' + side, 'Lookout parapet', side * 3.8, 9.55, -74, 0.35, 0.7, 9.8, 'cream')
}
shape('banner-pole', 'Lookout banner pole', { type: 'cylinder', radius: 0.12, height: 4.5 }, [0, 11.45, -78], 'wood', decor)
box('banner-cloth', 'Village pennant', 1.15, 13, -78, 2.3, 1.25, 0.06, 'teal', decor)
box('banner-stripe', 'Pennant trim', 1.15, 12.5, -77.96, 2.3, 0.13, 0.06, 'gold', decor)
// Distant hills frame the village square.
for (const side of [-1, 1]) {
  for (let i = 0; i < 5; i++) {
    shape('hill-' + side + '-' + i, 'Village hillside', { type: 'cone', radius: 18 + i % 3 * 4, height: 18 + i % 2 * 8 },
      [side * (52 + i % 2 * 8), 3, 40 - i * 30], 'leaf', decor)
  }
}
// Gold arrows point along the rooftop route, with bright takeoff and landing edges.
for (let i = 0; i < roofs.length - 1; i++) {
  const [x, near, far, top] = roofs[i]
  for (const z of [near - 1.3, far + 1.3]) {
    for (const s of [-1, 1]) {
      box('arrow-' + i + '-' + z + '-' + s, 'Route arrow', x + s * 0.22, top + 0.014, z,
        0.13, 0.018, 0.72, 'gold', { ...decor, rotation: [0, s * 0.55, 0] })
    }
  }
}
const explorer = structuredClone(source.entities.find(e => e.id === 'explorer-player'))
delete explorer.scripts
Object.assign(explorer, { id: 'runner', name: 'Village runner', position: [0, 1.03, 25], rotation: [0, 0, 0] })
entities.push(explorer)
const world = {
  version: '1.0',
  world: {
    gravity: [0, -9.81, 0], ambientLight: [0.68, 0.7, 0.75],
    directionalLight: { direction: [1, 2, 1], color: [1, 0.89, 0.72], intensity: 1.3 },
    skyColor: [0.53, 0.75, 0.88],
    camera: { control: 'follow', mode: 'thirdPerson', target: 'runner', distance: 4.5, height: 2, targetVerticalAngle: 3 },
  },
  assets: { 'explorer-player': { type: 'model', path: 'assets/explorer-wakeup.glb' } },
  transformers: Object.fromEntries(['explorer-input', 'explorer-walking'].map(id => [id, source.transformers[id]])),
  entities,
}
writeFileSync('public/exampleWorlds/terrace_village/world.json', JSON.stringify(world, null, 2) + '\n')
