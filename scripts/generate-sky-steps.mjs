import { readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { mergeStaticBoxes } from './sky-steps-merge.mjs'
import { appendMoonwalk } from './sky-steps-moonwalk.mjs'
import { appendCarapace } from './sky-steps-carapace.mjs'
import { appendWings } from './sky-steps-wings.mjs'

// Sky Steps is a closed basilica. A tall, narrow nave (x -6.5..6.5, 26 m to the ridge)
// runs between two arcades; lower aisles (ceiling 13.2) flank it and carry the parkour
// galleries, and a lower east transept (x 15..49, z -16..10) holds the side route. The
// five-stage ascent climbs the west aisle and ends on the high tribune over the chancel.
const entities = [{ id: 'runner', name: 'Sky Steps', characterRef: 'explorer-traversal', position: [0, 0.95, 4], rotation: [0, 0, 0] }]
const bonePearl = [0.92, 0.82, 0.67]
const deepPetrol = [0.012, 0.025, 0.07], ultramarine = [0.025, 0.045, 0.16]
const limestone = [0.85, 0.73, 0.56], amber = [0.72, 0.37, 0.075], teal = [0.025, 0.065, 0.16]
const clay = [0.58, 0.075, 0.13], slate = [0.10, 0.20, 0.31]
const detail = { colliderEnabled: false }
const RIDGE = 26, SPRING = 21, AISLE_TOP = 13.2, ARCADE_TOP = 9.4, HALF_NAVE = 6.5

// --- Texture assets -------------------------------------------------------------------
// Four 512x512 sRGB scans in `assets/`, generated locally with mflux 0.24.0 / Krea-2-Turbo Q4
// (8 steps, fixed seeds, --no-exif) and then seam-repaired and (for the glass) graded with
// Pillow. Prompt + seed per file are recorded in
// `.orchestrate/20261231-0100-explorer-parkour/l3/textures-integration.md`.
// `assets` is a top-level sibling of `world`/`entities`; entity materials reference an id via
// `material.map`.
const assets = {
  // Moon Vow artwork was generated locally with mflux 0.24.0, Krea-2-Turbo Q4,
  // 512 square, 8 steps. Seeds 187 (mosaic), 219 (weave), 307 (glass), 418
  // (ruby weave). Glass variants use selective colour grading. Tileable fabrics
  // and glass have a 24 px wrapped seam blend. The mural retains its original UV.
  ashlar_wall: { type: 'texture', path: 'assets/ashlar_wall.png' },
  nave_floor: { type: 'texture', path: 'assets/nave_floor.png' },
  vault_ceiling: { type: 'texture', path: 'assets/vault_ceiling.png' },
  moon_mosaic: { type: 'texture', path: 'assets/moon_mosaic.png' },
  living_cocoon: { type: 'texture', path: 'assets/living_cocoon.png' },
  silk_lattice: { type: 'texture', path: 'assets/silk_lattice.png' },
  vermilion_fins: { type: 'texture', path: 'assets/vermilion_fins.png' },
  moon_weave: { type: 'texture', path: 'assets/moon_weave.png' },
  moon_glass: { type: 'texture', path: 'assets/moon_glass.png' },
  moon_ultramarine: { type: 'texture', path: 'assets/moon_ultramarine.png' },
  moon_apricot: { type: 'texture', path: 'assets/moon_apricot.png' },
  ruby_weave: { type: 'texture', path: 'assets/ruby_weave.png' },
}

// Metres of surface one texture tile covers. BoxGeometry gives all six faces the same 0..1 UV,
// so a single [u, v] pair serves the whole box; every textured box below is measured on the face
// the player actually looks at (a wall's inner face, a floor's top, a vault's soffit).
const WALL_TILE = 3, FLOOR_TILE = 3.2, VAULT_TILE = 3
/** Tile counts for a face `u` by `v` metres wide, quantised to half a tile (never below 0.5). */
const tiles = (u, v, tile) => [Math.max(0.5, Math.round((u / tile) * 2) / 2),
  Math.max(0.5, Math.round((v / tile) * 2) / 2), 0]
/**
 * Textured structural stone. `color` tints the map (three multiplies the two): the scans are
 * near-neutral, so a light warm tint keeps them on the existing limestone palette instead of
 * introducing a new grey. Roughness stays in the believable 0.88-0.92 range for stone.
 *
 * The repeat is measured on the face the player mostly sees: a wall band's inner face (length x
 * height), a floor's top (width x depth), a vault course's soffit (width x depth of the box).
 */
const wallStone = (length, height) => ({ color: [1, 0.9, 0.76], roughness: 0.9, map: 'ashlar_wall',
  mapRepeat: tiles(length, height, WALL_TILE) })
const floorStone = (width, depth) => ({ color: [1, 0.92, 0.79], roughness: 0.88, map: 'nave_floor',
  mapRepeat: tiles(width, depth, FLOOR_TILE) })
const vaultStone = (width, depth) => ({ color: [0.8, 0.8, 0.8], roughness: 0.92, map: 'silk_lattice',
  mapRepeat: tiles(width, depth, VAULT_TILE) })

/**
 * Base material is flat colour; `options.material` is MERGED into it rather than replacing it, so a
 * caller can add a `map`/`mapRepeat` (or tint/roughen a single surface) without having to restate
 * colour and roughness. Caller keys win, which is what lets `wallStone()` etc. set a tint.
 */
const MATERIAL_KEYS = ['color', 'roughness', 'metalness', 'map', 'mapRepeat']
function box(id, position, width, height, depth, color, options = {}) {
  const { material, ...rest } = options
  // A caller may hand in a whole material (`GOLD`, `INDIGO`) as the options argument. Its material
  // fields belong inside `material`, not on the entity: the schema rejects extras and `loadWorld`
  // would strip them, so fold them in here instead of forcing every caller to wrap them.
  const own = {}
  for (const key of MATERIAL_KEYS) {
    if (key in rest) { own[key] = rest[key]; delete rest[key] }
  }
  entities.push({ id, bodyType: 'static', position, shape: { type: 'box', width, height, depth },
    material: { color, roughness: 0.85, ...own, ...material }, ...rest })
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
/** Slab platform: top surface at `top`, 0.4 m thick, amber rim on the exposed edges. */
function platform(id, x, z, width, depth, top, color, thickness = 0.4) {
  box(id, [x, top - thickness / 2, z], width, thickness, depth, color)
  box(id + '-rim-n', [x, top + 0.008, z + depth / 2 - 0.09], width, 0.016, 0.18, amber, detail)
  box(id + '-rim-s', [x, top + 0.008, z - depth / 2 + 0.09], width, 0.016, 0.18, amber, detail)
  box(id + '-rim-w', [x - width / 2 + 0.09, top + 0.008, z], 0.18, 0.016, depth, amber, detail)
  box(id + '-rim-e', [x + width / 2 - 0.09, top + 0.008, z], 0.18, 0.016, depth, amber, detail)
}
/** Walkway bolted to the wall at `wallX`: it hugs the wall and ends in ledge-grab lips. */
function walkway(id, wallX, z, width, depth, top, color) {
  platform(id, wallX + width / 2, z, width, depth, top, color)
  for (const offset of [-depth / 2 + 0.7, depth / 2 - 0.7]) {
    box(id + '-corbel-' + offset, [wallX + 0.55, top - 0.55, z + offset], 1.1, 0.5, 0.5, limestone, detail)
  }
}
/**
 * Wall with a window band. `slots` are window centres along the wall's long axis; the
 * wall is a solid base band, piers between the slots and a solid head band, so every
 * slot is a real opening that shows the sky behind it.
 *
 * Every band is ashlar on the face the player sees, which is the long inner face: its u axis is
 * the band's length and its v axis the band's height, whichever way the wall runs (a z-run wall
 * puts the thickness on x and the length on z; an x-run wall does the opposite). The transom is a
 * thin slate mullion and stays flat.
 */
function wall(id, axis, center, length, thickness, y0, y1, slots, band, slotWidth, doorway) {
  const [low, high] = band
  const [cx, cz] = center
  const axisCenter = axis === 'z' ? cz : cx
  const baseH = low - y0, headH = y1 - high, bandH = high - low
  const bar = (name, offset, width, y, h, colour, options) => {
    const emit = (suffix, a, b, lowY, highY) => {
      if (b - a < 0.001 || highY - lowY < 0.001) return
      const along = (a + b) / 2, midY = (lowY + highY) / 2
      const p = axis === 'z' ? [cx, midY, cz + along] : [cx + along, midY, cz]
      box(id + '-' + name + suffix, p, axis === 'z' ? thickness : b - a, highY - lowY,
        axis === 'z' ? b - a : thickness, colour, options)
    }
    const a = offset - width / 2, b = offset + width / 2, lowY = y - h / 2, highY = y + h / 2
    const d0 = doorway ? doorway.along - axisCenter - doorway.width / 2 : Infinity
    const d1 = doorway ? doorway.along - axisCenter + doorway.width / 2 : -Infinity
    if (!doorway || b <= d0 || a >= d1 || highY <= doorway.bottom || lowY >= doorway.top) {
      const p = axis === 'z' ? [cx, y, cz + offset] : [cx + offset, y, cz]
      box(id + '-' + name, p, axis === 'z' ? thickness : width, h,
        axis === 'z' ? width : thickness, colour, options)
      return
    }
    const cut0 = Math.max(a, d0), cut1 = Math.min(b, d1)
    emit('-left', a, cut0, lowY, highY)
    emit('-right', cut1, b, lowY, highY)
    emit('-below', cut0, cut1, lowY, Math.min(highY, doorway.bottom))
    emit('-above', cut0, cut1, Math.max(lowY, doorway.top), highY)
  }
  bar('base', 0, length, (y0 + low) / 2, baseH, limestone, { material: wallStone(length, baseH) })
  bar('head', 0, length, (y1 + high) / 2, headH, limestone, { material: wallStone(length, headH) })
  const local = slots.map(s => s - axisCenter).sort((a, b) => a - b)
  let cursor = -length / 2
  local.forEach((slot, index) => {
    const start = slot - slotWidth / 2
    const pierW = start - cursor
    if (pierW > 0.01) bar('pier-' + index, (cursor + start) / 2, pierW, (low + high) / 2, bandH, limestone, { material: wallStone(pierW, bandH) })
    if (!(id === 'clerestory-1' && axisCenter + slot === 12))
      bar('transom-' + index, slot, slotWidth, low + bandH * 0.62, 0.12, slate, detail)
    cursor = slot + slotWidth / 2
  })
  const lastPierW = length / 2 - cursor
  if (lastPierW > 0.01) bar('pier-' + local.length, (cursor + length / 2) / 2, lastPierW, (low + high) / 2, bandH, limestone, { material: wallStone(lastPierW, bandH) })
}
/** Pointed (two-centred) arch of tilted boxes, springing at `a`/`b` up to the apex. */
function arch(id, plane, fixed, a, b, spring, apex, thickness, color, segments = 3) {
  const middle = (a + b) / 2, half = Math.abs(b - a) / 2, rise = apex - spring
  const radius = (half * half + rise * rise) / (2 * half)
  for (const side of [-1, 1]) {
    const center = middle - side * (radius - half)
    const start = side < 0 ? Math.PI : 0
    const end = Math.atan2(rise, side * (radius - half))
    const point = t => {
      const angle = start + (end - start) * t
      return [center + radius * Math.cos(angle), spring + radius * Math.sin(angle)]
    }
    for (let i = 0; i < segments; i++) {
      const [p0, y0] = point(i / segments), [p1, y1] = point((i + 1) / segments)
      const along = p1 - p0, up = y1 - y0
      const length = Math.hypot(along, up) + 0.06
      const alongCenter = (p0 + p1) / 2, upCenter = (y0 + y1) / 2
      if (plane === 'yz') {
        box(id + '-' + side + '-' + i, [fixed, upCenter, alongCenter], thickness, 0.3, length, color,
          { rotation: [-Math.atan2(up, along), 0, 0] })
      } else {
        box(id + '-' + side + '-' + i, [alongCenter, upCenter, fixed], length, 0.3, thickness, color,
          { rotation: [0, 0, Math.atan2(up, along)] })
      }
    }
  }
}
/** Soffit height of the pointed nave vault at x. */
const vaultSoffit = x => RIDGE - (RIDGE - SPRING) * (Math.abs(x) / HALF_NAVE) ** 2

// The Moon Vow pairs two sheltering arcs around a seed. These slender inlays follow
// quadratic curves in the face of a wall. Structural bodies remain underneath them.
function filament(id, z, a, b, c, thickness, color, steps = 10, solid = false) {
  const point = t => [
    (1 - t) ** 2 * a[0] + 2 * (1 - t) * t * b[0] + t * t * c[0],
    (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * b[1] + t * t * c[1],
  ]
  for (let i = 0; i < steps; i++) {
    const [x0, y0] = point(i / steps), [x1, y1] = point((i + 1) / steps)
    box(id + '-' + i, [(x0 + x1) / 2, (y0 + y1) / 2, z],
      Math.hypot(x1 - x0, y1 - y0) + thickness * 0.35, thickness, solid ? 0.24 : 0.065, color,
      { colliderEnabled: solid, rotation: [0, 0, Math.atan2(y1 - y0, x1 - x0)] })
  }
}
// The paired vermilion fins curve around a woven cocoon. Fine gold seams
// follow the fin rays; the crossed strands enclose a single dark seed.
function moonVow(id, x, y, z, scale, color = amber, segments = 10, solid = false) {
  const p = (a, b) => [x + a * scale, y + b * scale]
  const red = [0.40, 0.022, 0.012], fine = scale > 1.2
  const rays = fine ? 4 : 2
  for (const side of [-1, 1]) {
    const q = (a, b) => p(side * a, b)
    for (let ray = 0; ray < rays; ray++) {
      const t = ray / (rays - 1)
      filament(id + '-fin-' + side + '-' + ray, z, q(0.10, -0.91),
        q(0.78 + 0.72 * t, -0.24 + 0.44 * t), q(0.42 + 0.63 * t, 0.92 - 0.62 * t),
        scale * (0.18 - 0.035 * t), red, fine ? 5 : 3, solid)
    }
    filament(id + '-fin-edge-' + side, z + 0.045, q(0.10, -0.91), q(0.74, 0.12),
      q(0.42, 0.92), scale * 0.045, color, fine ? 7 : 4)
    filament(id + '-cocoon-edge-' + side, z + 0.055, p(0, -0.67), q(0.62, 0.03),
      p(0, 0.68), scale * 0.065, color, fine ? 7 : 4)
  }
  for (let k = -1; k <= 1; k++) {
    for (const side of [-1, 1]) {
      filament(id + '-silk-' + side + '-' + k, z + 0.065,
        p(side * (-0.23 + k * 0.055), -0.40 + k * 0.17),
        p(side * 0.04, -0.15 + k * 0.17), p(side * (0.24 + k * 0.02), 0.14 + k * 0.17),
        scale * 0.035, color, fine ? 3 : 2)
    }
  }
}
function sideMoonVow(id, x, y, z, scale) {
  const start = entities.length
  moonVow(id, 0, y, 0, scale, amber, 6)
  for (const e of entities.slice(start)) {
    const [u, v, relief] = e.position, angle = e.rotation[2]
    const { width, depth } = e.shape
    e.position = [x - Math.sign(x) * relief, v, z + u]
    e.shape.width = depth
    e.shape.depth = width
    e.rotation = [-angle, 0, 0]
  }
}

// --- Floor and outer shell ------------------------------------------------------------
box('nave-floor', [0, -0.5, -7.5], 30, 1, 51, limestone, { material: floorStone(30, 51) })
box('transept-floor', [32, -0.5, -3], 34, 1, 26, limestone, { material: floorStone(34, 26) })
wall('wall-west-lower', 'z', [-15.6, -7.5], 51, 1.2, 0, AISLE_TOP, [14, 9, 4, -1, -6, -11, -16, -21], [5, 10.5], 1.8)
wall('wall-west-upper', 'z', [-15.6, -29], 8, 1.2, AISLE_TOP, RIDGE, [-29], [15, 20], 2)
wall('wall-entrance-aisle-w', 'x', [-10.75, 18.6], 8.5, 1.2, 0, AISLE_TOP, [-10.75], [5, 10.5], 1.8)
wall('wall-entrance-aisle-e', 'x', [10.75, 18.6], 8.5, 1.2, 0, AISLE_TOP, [10.75], [5, 10.5], 1.8)
// The west front is built explicitly in the exterior block below (portal + rose): `wall()` always
// emits a full-height base band, so a doorway cannot be cut with it.
wall('wall-chancel-aisle-w', 'x', [-10.75, -33.6], 8.5, 1.2, 0, AISLE_TOP, [-10.75], [5, 10.5], 1.8)
wall('wall-chancel-aisle-e', 'x', [10.75, -33.6], 8.5, 1.2, 0, AISLE_TOP, [10.75], [5, 10.5], 1.8)
wall('wall-chancel-nave', 'x', [0, -33.6], 13, 1.2, 0, RIDGE, [0], [13.5, 19.7], 6.2)
wall('wall-east-north', 'z', [15.6, 14], 8, 1.2, 0, AISLE_TOP, [14], [5, 10.5], 1.8)
wall('wall-east-south', 'z', [15.6, -24.5], 17, 1.2, 0, AISLE_TOP, [-20.5, -27.5], [5, 10.5], 1.8)
wall('wall-transept-east', 'z', [49.6, -3], 26, 1.2, 0, 15, [4, -3, -10], [7, 12], 2.2)
wall('wall-transept-north', 'x', [32, 10.6], 34, 1.2, 0, 15, [22, 29, 36, 43], [7, 12], 2.2)
wall('wall-transept-south', 'x', [32, -16.6], 34, 1.2, 0, 15, [22, 29, 36, 43], [7, 12], 2.2)
box('transept-arch-header', [15.6, 14, -3], 1.2, 2, 26, limestone, { material: wallStone(26, 2) })
// Aisle ceilings and the tall crossing bay that opens above the choir.
box('aisle-vault-west', [-10.75, AISLE_TOP + 0.5, -3.5], 8.5, 1, 43, slate, { material: vaultStone(8.5, 43) })
box('aisle-vault-east', [10.75, AISLE_TOP + 0.5, -7.5], 8.5, 1, 51, slate, { material: vaultStone(8.5, 51) })
box('crossing-lantern', [-10.75, RIDGE + 0.5, -29], 8.5, 1, 8, slate, { material: vaultStone(8.5, 8) })
box('transept-vault', [32, 15.5, -3], 34, 1, 26, slate, { material: vaultStone(34, 26) })
for (const z of [12, 4, -4, -12, -20]) {
  for (const x of [-10.75, 10.75]) box('aisle-rib-' + x + '-' + z, [x, AISLE_TOP - 0.2, z], 8.5, 0.4, 0.6, limestone, { material: wallStone(8.5, 0.6) })
}
for (const z of [4, -4, -12]) box('transept-rib-' + z, [32, 15.2, z], 34, 0.4, 0.6, limestone, { material: wallStone(34, 0.6) })
// Stepped pointed vault, transverse ribs and a ridge rib: the ceiling reads as a vault.
for (let i = 0; i < 7; i++) {
  const x = -HALF_NAVE + 13 * (i + 0.5) / 7, bottom = vaultSoffit(x)
  box('vault-course-' + i, [x, (RIDGE + 1.4 + bottom) / 2, -7.5], 13 / 7 + 0.06, RIDGE + 1.4 - bottom, 51, slate,
    { material: vaultStone(13 / 7 + 0.06, 51) })
}
for (const z of [12, 4, -4, -12, -20, -28]) {
  for (let i = 0; i < 7; i++) {
    const x = -HALF_NAVE + 13 * (i + 0.5) / 7, bottom = vaultSoffit(x) - 0.55
    box('vault-rib-' + z + '-' + i, [x, bottom + 0.275, z], 13 / 7 + 0.05, 0.55, 0.6, limestone,
      { material: wallStone(13 / 7 + 0.05, 0.6) })
    for (const edge of [-0.20, 0.20]) {
      box('vault-thread-' + z + '-' + i + '-' + edge, [x, bottom - 0.012, z + edge],
        13 / 7 + 0.035, 0.024, 0.035, amber, detail)
    }
  }
}
// The stepped vault's outermost course soffit sits at 22.3 while the clerestory head band stops at
// the springing (21), which left a 1.3 m open belt above the window band on both sides - visible
// from below as a bright sky stripe along the vault. One solid band per side closes the shell.
for (const side of [-1, 1]) {
  box('vault-springing-' + side, [side * 6.35, 21.65, -7.5], 0.5, 1.4, 51, slate,
    { material: vaultStone(51, 1.4) })
}
for (const x of [0, -3.25, 3.25]) box('ridge-rib-' + x, [x, RIDGE - 0.55, -7.5], 0.5, 0.5, 51, limestone, { material: wallStone(0.5, 51) })
// --- Arcade, triforium, clerestory ----------------------------------------------------
const columns = []
for (let i = 0; i < 12; i++) columns.push(14 - i * 4)
for (const side of [-1, 1]) {
  for (const z of columns) {
    box('arcade-column-' + side + '-' + z, [side * HALF_NAVE, ARCADE_TOP / 2, z], 0.55, ARCADE_TOP, 0.55, deepPetrol)
    box('arcade-capital-' + side + '-' + z, [side * HALF_NAVE, ARCADE_TOP - 0.2, z], 0.95, 0.4, 0.95, amber)
    box('arcade-base-' + side + '-' + z, [side * HALF_NAVE, 0.25, z], 0.85, 0.5, 0.85, slate)
    // Narrow stone fillets articulate the nave-facing shafts without altering their collision.
    for (const dz of [-0.16, 0.16]) {
      box('arcade-fillet-' + side + '-' + z + '-' + dz, [side * (HALF_NAVE - 0.285), 4.5, z + dz],
        0.045, 7.5, 0.065, amber, detail)
    }
    box('arcade-woven-stole-' + side + '-' + z, [side * (HALF_NAVE - 0.31), 4.7, z], 0.045, 4.8, 0.38, ultramarine,
      { ...detail, material: { color: [1, 1, 1], map: 'silk_lattice', mapRepeat: [1, 3, 0], roughness: 0.65 } })
    box('arcade-fin-inlay-' + side + '-' + z, [side * (HALF_NAVE - 0.32), 1.15, z],
      0.045, 1.1, 0.48, [1, 1, 1], { ...detail, material: { map: 'vermilion_fins', mapRepeat: [1, 1, 0], roughness: 0.85 } })
    box('arcade-neck-' + side + '-' + z, [side * HALF_NAVE, 8.86, z], 0.72, 0.18, 0.72, limestone, detail)
  }
  for (let i = 0; i < columns.length - 1; i++) {
    arch('arcade-arch-' + side + '-' + i, 'yz', side * HALF_NAVE, columns[i], columns[i + 1], 6.6, ARCADE_TOP - 0.15, 0.45, limestone)
    box('arcade-keystone-' + side + '-' + i, [side * HALF_NAVE, ARCADE_TOP - 0.15, (columns[i] + columns[i + 1]) / 2], 0.65, 0.5, 0.5, slate)
  }
  // Triforium band above the capitals, with the tribune opening cut out at the choir.
  box('triforium-' + side, [side * HALF_NAVE, (ARCADE_TOP + AISLE_TOP) / 2, -5.5], 0.5, AISLE_TOP - ARCADE_TOP, 47, limestone,
    { material: wallStone(47, AISLE_TOP - ARCADE_TOP) })
  for (let z = 16; z > -28; z -= 4) {
    box('triforium-blind-arch-' + side + '-' + z, [side * HALF_NAVE, 11.3, z], 0.62, 2.4, 1.8, ultramarine,
      { ...detail, material: { color: [0.67, 0.84, 1], map: 'vermilion_fins', mapRepeat: [1, 1, 0], roughness: 0.5 } })
    sideMoonVow('triforium-vow-' + side + '-' + z, side * (HALF_NAVE - 0.36), 11.3, z, 0.78)
  }
  // Clerestory: tall lancets that show the bright sky above the aisle roofs.
  wall('clerestory-' + side, 'z', [side * HALF_NAVE, -7.5], 51, 0.6, AISLE_TOP, SPRING,
    [12, 4, -4, -12, -20, -28], [13.8, 19.6], 1.8,
    side < 0 ? { along: -31, width: 1.8, bottom: 11.6, top: 15.1 } : undefined)
  for (const z of [12, 4, -4, -12, -20, -28]) {
    if (side > 0 && z === 12) continue
    box('clerestory-mullion-' + side + '-' + z, [side * HALF_NAVE, 16.7, z], 0.75, 5.8, 0.16, slate, detail)
  }
  if (side < 0) {
    // A real passage through the west clerestory base joins the high tribune
    // to the Moon Gallery. Its jambs sit outside the clear 1.8 m opening.
    for (const z of [-32.0, -30.0])
      box('tribune-passage-jamb-' + z, [-6.5, 13.35, z], 0.74, 3.5, 0.16, limestone)
    box('tribune-passage-lintel', [-6.5, 15.22, -31], 0.76, 0.24, 2.15, limestone)
    sideMoonVow('tribune-passage-vow', -6.1, 16.3, -31, 0.82)
  }
}
// --- Stained glass ----------------------------------------------------------------
// The clerestory lancets and the rose are real openings. Each gets a thin glass pane set in
// the opening: no collider (`colliderEnabled: false`), so the parkour route and every collision
// volume are exactly as they were, and the pane sits 12-20 m above the climb. Opacity < 1 keeps
// the sky behind the pane contributing, which is what makes a 0.15-linear-albedo scan read as
// luminous glass in a dim interior without an emissive slot.
// `tint` multiplies the scan per window, so one jewel scheme comes out of a single map
// (`design-exterior.md` §2 "the only asset that should be tinted per window").
const glass = (repeat, tint = [1, 1, 1]) => {
  const map = tint[0] > tint[1] ? 'vermilion_fins' : 'silk_lattice'
  return { color: [0.84, 0.84, 0.84], roughness: 0.55, map, mapRepeat: [1, 1, 0], opacity: 0.86 }
}
// Ruby / emerald / lapis / rose by bay, mirrored so facing windows never repeat the same colour
// across the nave. The two "broken lights" (west side at z = 4 and z = -20) keep no pane: they are
// the interior↔exterior link I2, and the opening must be walkable.
const JEWEL = [[1, 0.87, 0.71], [0.72, 0.94, 0.90], [0.88, 0.91, 1], [1, 0.93, 0.82]]
const BROKEN_LIGHT_Z = [4, -20]
for (const side of [-1, 1]) {
  [12, 4, -4, -12, -20, -28].forEach((z, index) => {
    if (side === -1 && BROKEN_LIGHT_Z.includes(z)) return
    if (side === 1 && z === 12) return
    box('clerestory-glass-' + side + '-' + z, [side * HALF_NAVE, 16.7, z], 0.08, 5.8, 1.8, [1, 1, 1],
      { colliderEnabled: false, material: glass([1, 3, 0], JEWEL[(index + (side > 0 ? 2 : 0)) % 4]) })
    for (const dir of [-1, 1]) {
      const curve = t => [
        z + dir * (0.12 + 0.62 * Math.sin(Math.PI * t)),
        14.15 + 5.05 * t,
      ]
      for (let n = 0; n < 8; n++) {
        const [z0, y0] = curve(n / 8), [z1, y1] = curve((n + 1) / 8)
        box('clerestory-thread-' + side + '-' + z + '-' + dir + '-' + n,
          [side * (HALF_NAVE - 0.42), (y0 + y1) / 2, (z0 + z1) / 2],
          0.035, 0.045, Math.hypot(z1 - z0, y1 - y0) + 0.025, amber,
          { ...detail, rotation: [-Math.atan2(y1 - y0, z1 - z0), 0, 0] })
      }
    }
  })
}
// The circular choir window frames the paired Moon Vow arcs in coloured glass.
box('rose-glass', [0, 16.6, -33.75], 6.2, 6.2, 0.08, [1, 1, 1],
  { colliderEnabled: false, material: glass([2, 2, 0]) })
for (let i = 0; i < 16; i++) {
  const angle = i * Math.PI / 8 + Math.PI / 16
  box('rose-mask-' + i, [Math.cos(angle) * 3.72, 16.6 + Math.sin(angle) * 3.72, -33.45],
    1.55, 1.45, 0.3, limestone, { ...detail, material: wallStone(1.55, 1.45), rotation: [0, 0, angle] })
}
// A broken, dark eclipse band surrounds the sanctuary's woven cocoon.
for (let i = 0; i < 32; i++) {
  const a = i * Math.PI / 16, r = 2.72
  box('choir-eclipse-' + i, [Math.cos(a) * r, 16.6 + Math.sin(a) * r, -33.19],
    0.55, 0.15, 0.08, [0.13, 0.065, 0.035], { ...detail, rotation: [0, 0, a + Math.PI / 2] })
}
moonVow('choir-window-vow', 0, 16.6, -33.24, 2.45)
for (let i = 0; i < 12; i++) {
  const angle = i * Math.PI / 6 + Math.PI / 12
  box('rose-ring-' + i, [Math.cos(angle) * 2.95, 16.6 + Math.sin(angle) * 2.95, -33.3],
    0.95, 0.5, 0.3, limestone, { colliderEnabled: false, rotation: [0, 0, angle + Math.PI / 2] })
}
// --- Nave floor: processional inlay and two banks of pews ------------------------------
for (const z of [14, 8, 2, -4, -10, -16, -22, -28]) {
  for (const x of [-1.62, 1.62]) {
    box('floor-inlay-' + x + '-' + z, [x, 0.01, z], 0.34, 0.02, 0.34, teal,
      { ...detail, rotation: [0, Math.PI / 4, 0] })
  }
}
const oak = [0.022, 0.040, 0.095], oakLight = [0.18, 0.055, 0.035]
const walnut = { roughness: 0.63 }
const weave = (u, v) => ({ color: [1, 1, 1], roughness: 0.77, map: 'silk_lattice', mapRepeat: [u, v, 0] })
box('floor-carpet', [0, 0.008, -5], 2.2, 0.016, 46, [1, 1, 1],
  { ...detail, material: { ...weave(1, 12), map: 'ruby_weave', roughness: 1 } })
for (const x of [-1.04, 1.04]) box('carpet-border-' + x, [x, 0.019, -5], 0.045, 0.012, 46, amber, detail)
for (let i = 0; i < 10; i++) {
  const z = 9 - i * 2.65
  for (const side of [-1, 1]) {
    const x = side * 4.45, id = side + '-' + i
    // The backs stand on the entrance (+z) side. Worshippers face the altar at -z.
    box('pew-seat-' + id, [x, 0.48, z], 3.25, 0.16, 0.78, oak, walnut)
    box('pew-back-' + id, [x, 0.83, z + 0.37], 3.25, 0.62, 0.14, oak, walnut)
    box('pew-woven-panel-' + id, [x, 0.83, z + 0.45], 2.85, 0.42, 0.018, teal,
      { ...detail, material: weave(2, 0.5) })
    box('pew-crest-' + id, [x, 1.16, z + 0.37], 3.4, 0.13, 0.22, oakLight, walnut)
    for (const y of [0.60, 1.055])
      box('pew-thread-' + id + '-' + y, [x, y, z + 0.47], 2.92, 0.025, 0.025, amber, detail)
    for (const dx of [-1.5, 1.5]) {
      box('pew-end-' + id + '-' + dx, [x + dx, 0.55, z], 0.18, 1.1, 0.9, oak, walnut)
      box('pew-finial-' + id + '-' + dx, [x + dx, 1.15, z + 0.32], 0.25, 0.23, 0.25, oakLight, walnut)
      box('pew-fin-tip-' + id + '-' + dx, [x + dx, 1.28, z + 0.32],
        0.18, 0.035, 0.20, amber, detail)
    }
    box('pew-footrest-' + id, [x, 0.18, z - 0.62], 2.85, 0.12, 0.23, oakLight, walnut)
  }
}
// --- Chancel: raised altar platform at the far end ------------------------------------
box('chancel-step-1', [0, 0.15, -29.7], 14, 0.3, 1, limestone)
box('chancel-step-2', [0, 0.3, -30.7], 14, 0.6, 1, limestone)
box('chancel-step-3', [0, 0.448, -31.7], 14, 0.896, 1, limestone)
box('chancel-floor', [0, 0.45, -32.4], 14, 0.9, 1.4, clay)
box('altar', [0, 1.4, -32.3], 2.8, 1, 1, limestone, { material: wallStone(2.8, 1) })
box('altar-cloth', [0, 1.92, -32.3], 2.9, 0.06, 1.1, teal, { ...detail, material: weave(2, 1) })
for (const x of [-1.15, 1.15]) box('candle-' + x, [x, 2.1, -32.3], 0.1, 0.4, 0.1, amber)
// A raised oak pulpit faces the congregation. Its open east side meets the stair.
// The plinth, treads, floor and parapet are separate solid bodies.
box('pulpit-plinth', [-4.7, 0.18, -25.6], 2.35, 0.36, 2.4, limestone)
box('pulpit-stem', [-4.7, 0.88, -25.6], 1.25, 1.12, 1.35, oak, walnut)
box('pulpit-floor', [-4.7, 1.48, -25.6], 2.3, 0.22, 2.3, oakLight, walnut)
for (let i = 0; i < 6; i++) {
  const top = (i + 1) * 0.25
  box('pulpit-stair-' + i, [-1.65 - i * 0.36, top - 0.085, -26.05], 0.38, 0.17, 0.94, oak, walnut)
  for (const z of [-26.43, -25.67]) {
    box('pulpit-stair-support-' + i + '-' + z, [-1.65 - i * 0.36, (top - 0.17) / 2, z],
      0.12, top - 0.17, 0.12, oak, walnut)
  }
}
for (const x of [-5.74, -3.66]) {
  box('pulpit-front-post-' + x, [x, 2.0, -24.55], 0.15, 0.9, 0.15, oak, walnut)
}
box('pulpit-front-panel', [-4.7, 1.94, -24.55], 2.05, 0.65, 0.14, oak, walnut)
box('pulpit-front-rail', [-4.7, 2.31, -24.55], 2.3, 0.13, 0.23, oakLight, walnut)
box('pulpit-west-panel', [-5.74, 1.94, -25.6], 0.14, 0.65, 2.1, oak, walnut)
box('pulpit-west-rail', [-5.74, 2.31, -25.6], 0.23, 0.13, 2.3, oakLight, walnut)
box('pulpit-back-panel', [-4.7, 1.94, -26.65], 2.05, 0.65, 0.14, oak, walnut)
box('pulpit-back-rail', [-4.7, 2.31, -26.65], 2.3, 0.13, 0.23, oakLight, walnut)
for (const dx of [-0.65, 0, 0.65]) {
  box('pulpit-carving-' + dx, [-4.7 + dx, 1.98, -24.46], 0.08, 0.47, 0.045, amber, detail)
}
// A sloped reading desk is carried by a post inside the pulpit.
box('pulpit-desk-post', [-4.7, 1.88, -24.95], 0.18, 0.62, 0.18, oak, walnut)
box('pulpit-reading-desk', [-4.7, 2.24, -24.95], 0.95, 0.12, 0.55, oakLight,
  { ...walnut, rotation: [0.22, 0, 0] })
// A single woven cocoon rests between the altar's two sculpted fin keepers.
box('altar-frontal', [0, 1.47, -31.78], 2.35, 0.72, 0.055, teal, { ...detail, material: weave(2, 1) })
box('altar-moulding', [0, 1.82, -31.76], 2.9, 0.12, 0.14, amber)
box('cocoon-plinth', [0, 1.99, -32.2], 1.95, 0.10, 0.46, deepPetrol)
box('cocoon-plinth-rim', [0, 2.045, -32.2], 1.98, 0.035, 0.47, amber, detail)
moonVow('altar-cocoon', 0, 2.40, -32.16, 0.49, [0.68, 0.31, 0.04], 10, true)
for (let j = 0; j < 5; j++) {
  const width = 0.09 + 0.11 * Math.sin(Math.PI * (j + 0.5) / 5)
  box('cocoon-core-' + j, [0, 2.16 + j * 0.09, -32.14], width, 0.09, width, [0.32, 0.10, 0.025])
}
// The full-bleed painting is kept clear of the carved frame.
box('sanctuary-mosaic', [0, 5.85, -32.86], 6.4, 6.4, 0.18, teal,
  { material: { color: [0.80, 0.80, 0.80], roughness: 0.95, metalness: 0, map: 'living_cocoon', mapRepeat: [1, 1, 0] } })
for (const x of [-3.34, 3.34]) {
  box('sanctuary-frame-' + x, [x, 5.85, -32.67], 0.20, 6.8, 0.34, limestone)
  box('sanctuary-gilt-' + x, [x, 5.85, -32.47], 0.055, 6.6, 0.055, amber, detail)
}
for (const y of [2.48, 9.22]) {
  box('sanctuary-frame-horizontal-' + y, [0, y, -32.67], 6.85, 0.20, 0.34, limestone)
}
for (const x of [-4.6, 4.6]) {
  box('sanctuary-side-panel-' + x, [x, 5.85, -32.86], 1.75, 6.4, 0.18, deepPetrol,
    { material: { color: [0.85, 0.85, 0.85], map: 'vermilion_fins', mapRepeat: [1, 3, 0], roughness: 0.85 } })
}
box('sanctuary-cornice', [0, 9.65, -32.71], 11.1, 0.32, 0.45, limestone)
box('sanctuary-cornice-gilt', [0, 9.85, -32.67], 11.3, 0.10, 0.47, amber)
// --- Main route: grip deck, gap, landing, ladder, lookout, staircase -------------------
// The route runs through the east aisle, leaving the central processional axis open.
const routeStart = entities.length
deck('grip', 0, -6, 2.5, clay)
deck('landing', -7.7, -12, 2.5, teal)
deck('lookout', -12, -16, 5.5, clay)
box('ladder', [0, 4, -11.8], 1.15, 3, 0.12, amber, { colliderSensor: true, ladder: true, visible: false,
  ladderGeometry: { spacing: 0.3, firstRungOffset: 0.2, transitions: true } })
for (const x of [-0.52, 0.52]) box('rail-' + x, [x, 4, -11.8], 0.09, 3.2, 0.12, slate, detail)
for (let i = 0; i < 10; i++) box('rung-' + i, [0, 2.7 + i * 0.3, -11.77], 1.1, 0.08, 0.09, amber, detail)
for (let i = 0; i < 22; i++) {
  const height = (22 - i) * 0.25
  const z = -16.25 - i * 0.5
  box('step-' + i, [0, height - 0.1, z], 4, 0.2, 0.5, i % 2 ? limestone : teal)
  if (i % 4 === 0) for (const x of [-1.75, 1.75]) {
    box('stair-post-' + i + '-' + x, [x, (height - 0.2) / 2, z], 0.22, height - 0.2, 0.25, oak)
  }
}
// Convert the three deck bodies to slabs, retaining their original walking surfaces.
for (const id of ['grip', 'landing', 'lookout']) {
  const deckBody = entities.find(e => e.id === id)
  const top = deckBody.position[1] * 2
  const [, , z] = deckBody.position
  const depth = deckBody.shape.depth
  deckBody.position[1] = top - 0.18
  deckBody.shape.height = 0.36
  for (const x of [-1.72, 1.72]) for (const dz of [-depth / 2 + 0.35, depth / 2 - 0.35]) {
    box(id + '-post-' + x + '-' + dz, [x, (top - 0.36) / 2, z + dz], 0.22, top - 0.36, 0.22, oak)
  }
}
for (let i = 0; i < 10; i++) {
  const top = (i + 1) * 0.25
  box('route-entry-step-' + i, [0, top - 0.1, 3.8 - i * 0.4], 2.8, 0.2, 0.42, oakLight)
  for (const x of [-1.15, 1.15]) box('route-entry-leg-' + i + '-' + x, [x, (top - 0.2) / 2, 3.8 - i * 0.4],
    0.12, top - 0.2, 0.16, oak)
}
for (let i = routeStart; i < entities.length; i++) entities[i].position[0] += 10.5
// --- West ascent, stage 1: running staircase (floor -> 3.0), hugging the west wall ----
for (let i = 0; i < 12; i++) {
  const top = (i + 1) * 0.25
  box('west-step-' + i, [-13, top / 2, 6 - (i + 0.5) * 0.5], 4, top, 0.5, i % 2 ? limestone : teal)
}
walkway('west-landing', -15, -2, 4, 4, 3, clay)
box('west-landing-pier', [-11.4, 1.3, -3.6], 0.5, 2.6, 0.5, clay)
// Stage 2: sensor ladder 3.0 -> 6.0, exiting onto the west gallery.
box('west-ladder', [-13, 4.5, -3.8], 1.15, 3, 0.12, amber, { colliderSensor: true, ladder: true, visible: false,
  ladderGeometry: { spacing: 0.3, firstRungOffset: 0.2, transitions: true } })
for (const x of [-13.52, -12.48]) box('west-rail-' + x, [x, 4.5, -3.8], 0.09, 3.2, 0.12, slate, detail)
for (let i = 0; i < 10; i++) box('west-rung-' + i, [-13, 3.2 + i * 0.3, -3.77], 1.1, 0.08, 0.09, amber, detail)
walkway('west-gallery', -15, -6.5, 4, 5, 6, clay)
// Stage 3: three jumpable gaps, 1.6 m apart, rising 0.2/0.3 m, all on the wall gallery.
walkway('west-gap-1', -15, -12.3, 4, 3.4, 6.2, teal)
walkway('west-gap-2', -15, -17.3, 4, 3.4, 6.5, teal)
walkway('west-gap-3', -15, -22.3, 4, 3.4, 6.8, teal)
// Stage 4: hand-over-hand shimmy along the triforium gallery lip at 9.1. One box, so
// the lip is a single continuous ledge from the west wall to the niche screen.
platform('triforium-gallery', -10.65, -27.025, 8.7, 2.85, 9.1, teal)
for (const x of [-14.2, -11.6]) box('cornice-corbel-' + x, [x, 8.3, -25.95], 0.6, 0.5, 0.5, limestone, detail)
box('gallery-pier-west', [-13.6, 4.35, -27.4], 0.5, 8.7, 0.5, clay)
box('gallery-pier-east', [-7.4, 4.35, -27.4], 0.5, 8.7, 0.5, clay)
// Stage 5: seat-able niche on the rest deck (0.55 m raised bench against the screen).
box('seat-bench', [-7.75, 9.375, -28.125], 2.3, 0.55, 0.65, limestone)
box('seat-bench-rim', [-7.75, 9.658, -27.81], 2.3, 0.016, 0.06, amber, detail)
box('niche-screen', [-6.45, 9.85, -27.525], 0.3, 1.5, 1.85, clay)
box('niche-screen-cap', [-6.45, 10.66, -27.525], 0.5, 0.12, 2.1, amber, detail)
// Finale: high tribune over the chancel, lip at 11.608 = rest deck + 2.508 (the same grab
// height as the courtyard wall lips), 0.55 m gap from the rest deck.
platform('high-tribune', -5, -31, 16, 4, 11.6, deepPetrol)
for (const x of [-12.6, -8.2, -3.8, 0.6, 2.4]) box('tribune-corbel-' + x, [x, 11.2, -31], 0.6, 0.6, 0.6, limestone, detail)
for (const x of [0.4, 1.3, 2.2]) box('tribune-baluster-' + x, [x, 12.1, -29.2], 0.16, 1, 0.16, limestone, detail)
box('tribune-rail', [1.3, 12.6, -29.2], 2.4, 0.14, 0.2, amber, detail)
// The suspended Moon Gallery climbs from the tribune to the vault. Its narrow
// steps are carried by brackets anchored to the east arcade.
const beamStone = [0.025, 0.045, 0.13], beamBlue = [0.20, 0.035, 0.045]
const beamGilt = { ...detail, roughness: 0.4, metalness: 0.45 }
function galleryBeam(id, x, z, width, depth, top, color = beamStone) {
  box(id, [x, top - 0.18, z], width, 0.36, depth, color)
  for (const side of [-1, 1]) {
    box(id + '-thread-' + side, [x + side * (width / 2 - 0.045), top + 0.006, z],
      0.055, 0.012, depth * 0.94, amber, beamGilt)
  }
}
for (let i = 0; i < 13; i++) {
  const z = -28.5 + i * 0.85, x = 2.05 - i * 0.045 + Math.sin(i * 1.5) * 0.16
  const top = 12 + i * 0.42
  galleryBeam('moon-gallery-step-' + i, x, z, 1.45, 0.94, top, i % 2 ? beamStone : beamBlue)
  box('moon-gallery-bracket-' + i, [(x + 5.55) / 2, top - 0.44, z], 5.55 - x, 0.18, 0.22, beamStone)
}
galleryBeam('moon-gallery-launch', 1.45, -16.7, 2.0, 1.5, 17.04)
// One continuous collider gives both hands a continuous lip. The low canopy
// prevents standing along the middle 5 m. The two open ends allow the catch
// and the final pull-up. The canopy is too high to jump onto from the lip.
galleryBeam('moon-gallery-hang-lip', 3.825, -13.0, 1.55, 9.3, 19.44)
// A single foothold below the upper end permits a return catch from the gallery.
galleryBeam('moon-gallery-return-perch', 1.8, -9.4, 0.7, 1.1, 17.9, beamBlue)
box('moon-gallery-hang-canopy', [3.825, (20.24 + 23.5) / 2, -12.5], 1.55, 23.5 - 20.24, 5, beamBlue)
// Inlaid glass panels mark the hand traverse from below. They sit flush on the
// canopy face and leave the grip and its clearance untouched.
for (const z of [-14.1, -12.5, -10.9]) {
  box('moon-gallery-canopy-panel-' + z, [3.025, 21.87, z], 0.035, 2.72, 1.38, beamBlue,
    { ...detail, material: { color: [1, 1, 1], map: 'silk_lattice', mapRepeat: [1, 2, 0], roughness: 0.6 } })
  sideMoonVow('moon-gallery-canopy-vow-' + z, 2.985, 21.87, z, 0.65)
}
for (const z of [-14.9, -13.3, -11.7, -10.1]) {
  box('moon-gallery-canopy-seam-' + z, [2.985, 21.87, z], 0.045, 3.15, 0.07, amber, beamGilt)
}
box('moon-gallery-lip-gilt', [3.025, 19.25, -13], 0.035, 0.10, 9.25, amber, beamGilt)
for (const z of [-17.2, -8.8]) {
  box('moon-gallery-hanger-' + z, [4.42, 21.42, z], 0.13, 3.96, 0.13, amber)
}
// Alternating narrow beams lead upward from the far opening to the lantern.
for (const [i, x, z, top] of [
  [0, 3.7, -6.5, 19.84], [1, 3.35, -3.4, 20.26], [2, 3.75, -0.3, 20.68],
  [3, 3.25, 2.8, 21.10], [4, 3.5, 5.9, 21.52],
]) {
  galleryBeam('moon-gallery-balance-' + i, x, z, 1.05, 2.0, top, i % 2 ? beamBlue : beamStone)
  box('moon-gallery-suspension-' + i, [x + 0.72, (top + 23.8) / 2, z],
    0.10, 23.8 - top, 0.10, amber)
  box('moon-gallery-suspension-arm-' + i, [x + 0.36, top - 0.20, z], 0.82, 0.16, 0.18, beamStone)
}
galleryBeam('moon-lantern-deck', 2.7, 9.7, 3.8, 4.0, 21.94, beamStone)
// The lantern hangs above the deck, leaving headroom at the landing.
box('moon-lantern-stem', [2.7, 25.05, 9.7], 0.13, 0.75, 0.13, amber)
for (let i = 0; i < 7; i++) {
  const width = 0.12 + 0.52 * Math.sin(Math.PI * (i + 0.5) / 7)
  box('moon-lantern-pearl-' + i, [2.7, 24.02 + i * 0.12, 9.7], width, 0.13, width, [0.42, 0.12, 0.025])
}
moonVow('moon-lantern-vow', 2.7, 24.4, 10.1, 0.74)
for (const x of [1.05, 4.35]) {
  box('moon-lantern-post-' + x, [x, 22.72, 11.35], 0.18, 1.56, 0.18, beamStone)
  box('moon-lantern-post-cap-' + x, [x, 23.51, 11.35], 0.27, 0.16, 0.27, amber)
}
moonVow('moon-lantern-end-vow', 2.7, 23.05, 11.35, 1.03)
// The lantern's east stair descends through the open clerestory light. The
// threshold and outer landing are solid, with room for the explorer's capsule.
for (const [i, x, z, width, depth, top] of [
  [0, 4.15, 12.25, 0.85, 1.1, 19.85],
  [1, 4.95, 12.25, 0.8, 1.1, 19.1],
  [2, 5.15, 12.2, 0.6, 1.1, 18.3],
  [3, 5.75, 12.0, 0.8, 1.3, 17.5],
]) {
  galleryBeam('moon-window-inner-step-' + i, x, z, width, depth, top, beamBlue)
}
// Paired ribs carry the suspended stair back to the clerestory stone.
for (const [i, x, top] of [[0, 4.15, 19.85], [1, 4.95, 19.1], [2, 5.15, 18.3], [3, 5.75, 17.5]]) {
  for (const z of [11.77, 12.68]) {
    const dx = 6.48 - x, dy = -1.35
    box('moon-window-stair-rib-' + i + '-' + z, [x + dx / 2, top - 0.38 + dy / 2, z],
      Math.hypot(dx, dy), 0.12, 0.12, beamStone,
      { rotation: [0, 0, Math.atan2(dy, dx)] })
  }
}
galleryBeam('moon-window-threshold', 6.9, 12, 2.0, 1.32, 17.5, beamStone)
galleryBeam('moon-window-outer-landing', 8.3, 11.8, 2.0, 1.8, 17.5, beamStone)
for (const z of [11.3, 12.5]) {
  box('moon-window-bracket-' + z, [7.55, 17.0, z], 2.7, 0.22, 0.22, beamBlue)
}
// The ladder faces north (-z). Its landing overlaps the existing east gallery.
ladderRig('moon-window-ladder', 8.3, 10.5, 17.5, 22.6, 1.15, 0.5)
galleryBeam('moon-window-gallery-landing', 8.3, 9.7, 1.5, 1.3, 22.6, beamStone)
for (const z of [11.04, 12.96]) {
  box('moon-window-jamb-gilt-' + z, [6.5, 16.7, z], 0.68, 5.8, 0.07, amber, beamGilt)
}
// The open light is crowned with the paired moons of the vow.
box('moon-window-lintel', [6.5, 19.67, 12], 0.72, 0.18, 2.15, beamStone)
for (const x of [6.1, 6.9]) sideMoonVow('moon-window-crown-' + x, x, 20.25, 12, 0.46)
// Flush seed marks lead from the ladder to the existing gallery and shelf.
for (const z of [11.3, 4.7, -1.9, -8.5]) {
  box('moon-window-gallery-mark-' + z, [7.28, 22.608, z], 0.24, 0.016, 0.24, amber,
    { ...beamGilt, rotation: [0, Math.PI / 4, 0] })
}
// --- Side route: staggered cinematic route inside the east transept ------------------
box('side-route-approach-1', [18.75, 0.25, 4], 1.5, 0.5, 3, teal)
box('side-route-approach-2', [20, 0.5, 4], 1, 1, 3, teal)
box('side-route-start', [22.5, 0.75, 4], 3.5, 1.5, 4, [0.2, 0.48, 0.58], { name: 'Side Route Start' })
box('side-route-step-1', [24.8, 0.9, 2], 3.5, 1.8, 2.5, [0.28, 0.55, 0.62])
box('side-route-step-2', [30.5, 1.2, -1.5], 3.5, 2.4, 2.5, [0.35, 0.6, 0.64])
box('side-route-gap-ledge', [34.5, 1.5, -4.5], 1.1, 3, 4, [0.46, 0.3, 0.2])
box('side-route-hang-edge', [33.85, 3.05, -4.5], 0.18, 0.18, 4, amber, detail)
box('side-route-upper-island', [39, 1.8, -7], 3.5, 3.6, 4, [0.18, 0.4, 0.46])
box('side-route-upper-lip', [37.2, 3.62, -7], 0.16, 0.16, 4, amber, detail)
box('side-route-finish', [44, 2.25, -10.5], 5, 4.5, 5, teal)
// =====================================================================================
// EXTERIOR — the close, the facade and the high routes
// Implements `.orchestrate/20261231-0100-explorer-parkour/l3/design-exterior.md` §3.3 (F1-F12)
// and §4 (routes A-E, links I1-I3). Coordinates are the design's unless a measurement forced a
// retune; every retune is listed with its number in `l3/exterior-impl.md`.
//
// Walk datums (all read out of this file, not guessed):
//   close plaza -0.01 · precinct terrace -1.01 · aisle wall walk 13.2 · aisle roof 14.26
//   wing roof 16.06 · lower gallery 22.6 · upper shelf 25.4 · crest step 26.2
//   choir-bay roof 27.0 · nave crest 27.46 · turret landings 8.7 / 17.4 / 26.0
// =====================================================================================
const bone = [0.93, 0.90, 0.82], gold = [0.72, 0.37, 0.075], indigo = [0.055, 0.075, 0.20]
const verdigris = [0.34, 0.62, 0.52], violet = [0.42, 0.26, 0.60]
const RUBY = [0.78, 0.16, 0.26], EMERALD = [0.10, 0.66, 0.42], LAPIS = [0.16, 0.34, 0.72], ROSE = [0.92, 0.42, 0.48]
const GOLD = { color: gold, roughness: 0.32, metalness: 0.55 }
const INDIGO = { color: indigo, roughness: 0.78 }
const AISLE_WALK = 13.2, AISLE_ROOF = 14.26, WING_ROOF = 16.06
const GALLERY_TOP = 22.6, SHELF_TOP = 25.4, CREST = 27.46, CREST_STEP = 26.2
const CLAD_IN = 6.62, CLAD_OUT = 6.86
/**
 * Bone-tinted dressed stone at an explicit tile count. The design's batching rule: six repeats
 * for every new ashlar surface, never one material per box (`ashlar_wall` already carries 31).
 */
const boneRep = (u, v) => ({ color: bone, roughness: 0.9, map: 'ashlar_wall', mapRepeat: [u, v, 0] })
const stone = (u = 0.5, v = 0.5) => ({ material: boneRep(u, v) })

// --- F1: the close, the precinct, the ground it stands in ------------------------------
// The plaza is the floor every exterior route lands on, so the whole precinct is derived from
// ONE rectangle instead of from the church's centre line. The shipped ring was centred on (0,0):
// that left the east apron 34 m and the south apron 15 m bare and ran two 1.39 m colliders
// through the nave and the transept (`geo-audit.md` §1). Half extents are 41.2 x 34.7 about
// (17, -7.5); every number below is that rectangle plus a constant.
const PAVE = { x: 17, z: -7.5, w: 82.4, d: 69.4, top: -0.01, thick: 1 }
const PAVE_HW = PAVE.w / 2, PAVE_HD = PAVE.d / 2 // 41.2, 34.7
const GATE_HALF = 1.8 // the gate is 3.6 m wide, on the portal axis (x 0)
const LEDGE_TOP = -1.01, LEDGE_W = 3.0
// The plaza is the one surface in the world that is both large AND in full sun, so it is the frame's
// clipping meter: at the shipped 0.86/0.88/0.84 tint plus the 150-intensity close pools it put
// **22.6 % of a ground-level close frame at a channel >= 253** and 2.0 % at pure white
// (`l3/brightness.md`, `out-close`). A 0.74x tint (plus the pool cut below) takes that to 2.1 % /
// 0.15 % and gives the explorer, who is white-on-cream at the old value, something to read against.
box('close-pavement', [PAVE.x, PAVE.top - PAVE.thick / 2, PAVE.z], PAVE.w, PAVE.thick, PAVE.d, limestone,
  { material: { ...floorStone(PAVE.w, PAVE.d), color: [0.64, 0.66, 0.63] } })
// The four sides. The north side is split by the gate; the shipped id stays on its long run.
// Each side is: a 1.4 m parapet on the plaza edge, a 3.0 m ledge 1.01 m below it, and the ledge's
// own wall, which now stands 2.4 m above the ledge (top 1.39, the same line as the plaza parapet)
// so the ledge is a shelf with a wall on both sides and never a lip over nothing.
// The gate is on the portal axis (x 0), which is 17 m west of the pavement's centre.
const GATE_X = 0
const NORTH = [[PAVE.x - PAVE_HW, GATE_X - GATE_HALF, '-w'], [GATE_X + GATE_HALF, PAVE.x + PAVE_HW, '']]
for (const [from, to, suffix] of NORTH) {
  const length = to - from, mid = (from + to) / 2
  box('close-parapet-n' + suffix, [mid, 0.69, PAVE.z + PAVE_HD - 0.25], length, 1.4, 0.5, bone, stone(27, 0.5))
  box('close-terrace-parapet-n' + suffix, [mid, 0.19, PAVE.z + PAVE_HD + 2.75], length, 2.4, 0.5, bone, stone(27, 1.2))
}
box('close-parapet-s', [PAVE.x, 0.69, PAVE.z - PAVE_HD + 0.25], PAVE.w, 1.4, 0.5, bone, stone(27, 0.5))
box('close-terrace-parapet-s', [PAVE.x, 0.19, PAVE.z - PAVE_HD - 2.75], PAVE.w, 2.4, 0.5, bone, stone(27, 1.2))
box('close-parapet-w', [PAVE.x - PAVE_HW + 0.25, 0.69, PAVE.z], 0.5, 1.4, PAVE.d, bone, stone(27, 0.5))
box('close-terrace-parapet-w', [PAVE.x - PAVE_HW - 2.75, 0.19, PAVE.z], 0.5, 2.4, PAVE.d, bone, stone(27, 1.2))
box('close-parapet-e', [PAVE.x + PAVE_HW - 0.25, 0.69, PAVE.z], 0.5, 1.4, PAVE.d, bone, stone(27, 0.5))
box('close-terrace-parapet-e', [PAVE.x + PAVE_HW + 2.75, 0.19, PAVE.z], 0.5, 2.4, PAVE.d, bone, stone(27, 1.2))
for (const side of ['n', 's', 'e', 'w']) {
  const along = side === 'n' || side === 's'
  const sign = side === 'n' || side === 'e' ? 1 : -1
  const place = along ? [PAVE.x, -1.26, PAVE.z + sign * (PAVE_HD + LEDGE_W / 2)]
    : [PAVE.x + sign * (PAVE_HW + LEDGE_W / 2), -1.26, PAVE.z]
  box('close-terrace-' + side, place, along ? PAVE.w : LEDGE_W, 0.5, along ? LEDGE_W : PAVE.d, slate,
    { material: vaultStone(along ? PAVE.w : LEDGE_W, along ? LEDGE_W : PAVE.d) })
  if (along) box('close-inlay-' + side, [PAVE.x, 0.0, PAVE.z + sign * 33.6], 60, 0.02, 0.9,
    side === 'n' ? gold : teal, detail)
}
// The gate stair: three risers of 0.34 m from the precinct ledge up to the plaza, ascending
// toward the church, so someone who drops off the parapet walks back instead of being walled in
// (`geo-audit.md` §2/§3). It fills the gate opening and lands flush with the plaza.
for (const [i, top, z0, z1] of [[0, -0.67, 29.2, 30.0], [1, -0.33, 28.4, 29.2], [2, PAVE.top, 27.2, 28.4]])
  box('precinct-step-' + i, [GATE_X, (top + LEDGE_TOP) / 2, (z0 + z1) / 2],
    2 * GATE_HALF - 0.04, top - LEDGE_TOP, z1 - z0, bone, stone(0.5, top - LEDGE_TOP))
// The ground. One slab, flush under the ledge ring and continuous under every outward face, out
// past the fog far plane, so no outward fall can leave the world (no kill plane, no respawn).
// 2 cm under the ledge top so the two top faces never share a plane. 1000 x 1100, not 400 x 420:
// the rim used to be 160 m out and invisible in fog, and a body that walked off it fell forever
// (`geo-audit.md` N7: y -7897 after 15 s, no respawn). The shadow camera follows the viewer, so a
// plain this size costs nothing.
//
// ALBEDO, NOT MORE LIGHT (`l3/brightness.md`). The whole west approach is inside `ridge-1`'s
// shadow — that 15 m silhouette stands at z 68 over the road, so the sun never reaches the first
// 20 m out of the gate: measured, `SUN 9 -> 0` changes *zero* pixels in the approach's near field
// ((4,14,19) either way). What lights it is ambient only, so the tint is the lever. 0.34/0.40/0.30
// (effective albedo ~0.09 through the ceiling scan) read as a black hole under a 0.07/0.19/0.30
// ambient; 0.78/0.84/0.66 is ~0.2, a dark but ordinary grass/soil albedo, and the plain keeps its
// texture and its cool cast instead of crushing to 0.
box('ground-plain', [PAVE.x, -3.03, PAVE.z], 1000, 4, 1100, [0.2, 0.235, 0.205],
  { material: { map: 'vault_ceiling', mapRepeat: [100, 110, 0], color: [0.9, 0.95, 0.75], roughness: 0.95 } })
// The road out of the gate, heading away from the west door: the one man-made line in the ground.
// Same shadow, same lever: the road is the thing you walk out of the gate on, so it gets the
// biggest lift of the two (its paved scan is already the brighter of the two maps).
box('ground-road', [0, -1.0, 78], 3.4, 0.06, 96, [0.3, 0.3, 0.27],
  { material: { map: 'nave_floor', mapRepeat: [1, 30, 0], color: [0.9, 0.87, 0.8], roughness: 0.94 } })
// No `ground-road-court`: it shared the road's exact -0.970 top over 20.4 m2 with a different tile
// scale, right where the gate stair lands (`geo-audit.md` N1). The road alone is 3.4 m wide.
box('ground-road-fork', [9, -1.004, 62], 18, 0.06, 3.2, [0.3, 0.3, 0.27],
  { material: { map: 'nave_floor', mapRepeat: [4, 2, 0], color: [0.9, 0.87, 0.8], roughness: 0.94 } })

// --- The horizon: village, cypresses, ridge, spires --------------------------------------
// The close was one slab in a flat void: without a horizon the church reads as a model on a
// table. Everything here is box vocabulary in three depth layers, colliders on the 21 solids a
// player can reach and `detail` on everything above them. The
// fog (near 18 / far 85, violet) does the aerial perspective, so the layers are placed by their
// fog fraction rather than by real distance: at 30 m a shape keeps 82% of its colour, at 55 m
// 45%, at 75 m 15%, past 85 m it is the fog colour. So the RIDGE stands at 55-80 m where it is
// darker than the fully hazed ground behind it and reads as a silhouette, and nothing is put
// beyond ~95 m where it would dissolve into the haze. 71 boxes on three flat far colours (the three
// ruins add an ashlar map so they do not read as blank slabs beside the road);
// 21 of them (trunks, house walls, spire shafts, ruins) carry a collider because they stand inside
// the walkable plain, the other 50 are detail.
// The far palette. These three are also in the ridge's shadow at ground level (the band stands at
// 40-80 m, i.e. behind the camera on the approach), so at 0.085-0.135 they were absent, not dark:
// the village and the hills read as cut-outs against the sky, with no face and no texture. Doubling
// them (`l3/brightness.md`) puts them back inside the fog's range as *silhouettes with a lit edge*
// — still an order of magnitude below bone stone, still darker than the hazed plain behind them,
// which is the property `polish.md` §1.1 relies on for the depth read.
const field = [0.17, 0.2, 0.15], slateFar = [0.18, 0.2, 0.25], stoneFar = [0.24, 0.25, 0.27]
const silhouette = (id, x, z, w, h, d, colour) => box(id, [x, -1.03 + h / 2, z], w, h, d, colour, detail)
/**
 * A prop a player can reach — trunk, house wall, spire shaft, ruin — gets a collider. The band is
 * 17 m from the gate and stands inside the walkable plain, and `geo-audit.md` N2 drove straight
 * through a 10 m cypress, a 7 m house and the ruin (grounded the whole way). A painted backdrop
 * has no collider; scenery you can run into must have one. Crowns, roofs, caps and shoulders stay
 * detail: nothing can reach them.
 */
const prop = (id, x, z, w, h, d, colour) => box(id, [x, -1.03 + h / 2, z], w, h, d, colour)
// Cypresses and pines: a trunk and a two-stage crown, nearer than the village so they keep their
// own colour and give the foreground a scale.
for (const [i, x, z, h] of [[0, -7.6, 44, 10], [1, 8.4, 48, 8.5], [2, -13, 55, 12], [3, 15, 57, 9],
  [4, -30, -50, 9], [5, -23, -55, 11], [6, 52, -48, 10], [7, 58, 32, 9]])
  {
    prop('tree-' + i + '-trunk', x, z, 0.5, h * 0.2, 0.5, slateFar)
    // 1.05 / 0.65, not 1.5 / 0.9: at 1.5 m the two nearest cypresses read as olive pillars framing
    // the west front in `frames-polish/after-wide`; a cypress is under a fifth of its height wide.
    box('tree-' + i + '-crown-low', [x, -1.03 + h * 0.2 + h * 0.3, z], 1.05, h * 0.6, 1.05, field, detail)
    box('tree-' + i + '-crown-top', [x, -1.03 + h * 0.8 + h * 0.1, z], 0.65, h * 0.2, 0.65, field, detail)
  }
// Village roofs: 3 boxes each (walls + a two-slab gable), 6 houses at 40-58 m.
for (const [i, x, z, w, h, d, a] of [[0, -22, 52, 7, 4.2, 5.5, 0.42], [1, -11, 60, 6, 3.6, 5, 0.42],
  [2, 24, 46, 8, 4.6, 6, 0.42], [3, 32, 54, 6.5, 3.8, 5, 0.42], [4, -40, -56, 7, 4, 5.5, 0.42],
  [5, 34, -58, 8, 4.4, 6, 0.42]])
  {
    prop('hamlet-' + i + '-wall', x, z, w, h, d, stoneFar)
    for (const side of [-1, 1]) {
      const run = d / 2, rise = run * Math.tan(a)
      box('hamlet-' + i + '-roof-' + side, [x, -1.03 + h + rise / 2, z + side * run / 2], w + 0.5, 0.3, Math.hypot(run, rise),
        slateFar, { ...detail, rotation: [side * a, 0, 0] })
    }
  }
// The ridge line: six long masses at 55-80 m, 7-15 m tall, plus four spires on the crest of the
// band. These are the shapes that read against the sky.
for (const [i, x, z, w, h, d] of [[0, -52, 58, 52, 11, 26], [1, 8, 68, 66, 15, 30],
  [2, 74, 52, 40, 9, 24], [3, -62, -60, 46, 10, 26], [4, 4, -64, 70, 14, 30], [5, 74, -50, 34, 8, 22]])
  {
    // A hill, not a mesa: a body and two shoulders pitched toward a crest, so the far band's top
    // edge is a broken line rather than a wall of rectangles.
    const shoulder = h * 0.45, run = d / 2, a = Math.atan2(shoulder, run)
    silhouette('ridge-' + i, x, z, w, h - shoulder, d, slateFar)
    for (const side of [-1, 1])
      box('ridge-' + i + '-shoulder-' + side, [x, -1.03 + h - shoulder + shoulder / 2, z + side * run / 2],
        w, 0.45, Math.hypot(run, shoulder), slateFar, { ...detail, rotation: [side * a, 0, 0] })
  }
for (const [i, x, z, h] of [[0, -30, 64, 19], [1, 2, 71, 24], [2, 46, 56, 16], [3, 56, -58, 20]]) {
  prop('spire-' + i + '-shaft', x, z, 2.2, h, 2.2, stoneFar)
  box('spire-' + i + '-roof', [x, -1.03 + h + 3.0, z], 1.5, 6.0, 1.5, stoneFar, { ...detail, rotation: [0, Math.PI / 4, 0] })
}
// A broken precinct wall where the road leaves the gate, so the ground has one more landmark.
// Ashlar on the ruins: bare `stoneFar` made three blank concrete slabs beside the road, the largest
// 6.2 m wide and the nearest 12 m from the camera (`frames-polish/after-westfront-far`). The tint
// stays in the far palette; the map is what makes them read as masonry.
for (const [i, x, z, w, h, d] of [[0, -4.6, 38, 5.4, 1.5, 0.6], [1, 4.9, 41, 6.2, 1.1, 0.6], [2, -6.2, 47, 3.0, 0.7, 0.6]])
  box('ruin-' + i, [x, -1.03 + h / 2, z], w, h, d, stoneFar,
    { material: { color: stoneFar, roughness: 0.94, map: 'ashlar_wall', mapRepeat: tiles(w, h, 1.2) } })

// --- F2: the west front — portal, lancets, gable, rose ------------------------------------
// `wall()` cannot cut a doorway (its base band is one box), so the front is built explicitly.
// The shipped window openings (x -4.7..-2.5 and 2.5..4.7, y 13.6..19.6) are kept: the interior
// frames read them, and the design's own pier coordinates contradict its lancet coordinates.
const FRONT = 18.6, FRONT_T = 1.2
box('front-base-w', [-3.9, 6.8, FRONT], 5.2, 13.6, FRONT_T, limestone, { material: boneRep(2.6, 6.8) })
box('front-base-e', [3.9, 6.8, FRONT], 5.2, 13.6, FRONT_T, limestone, { material: boneRep(2.6, 6.8) })
for (const [name, x, w] of [['w1', -5.6, 1.8], ['w2', -1.9, 1.2], ['e1', 1.9, 1.2], ['e2', 5.6, 1.8]])
  box('front-pier-' + name, [x, 16.6, FRONT], w, 6.0, FRONT_T, limestone, { material: boneRep(w / 2, 3) })
box('front-transom-w', [-3.6, 17.32, FRONT], 2.2, 0.12, 1.3, slate, detail)
box('front-transom-e', [3.6, 17.32, FRONT], 2.2, 0.12, 1.3, slate, detail)
box('front-rose-base', [0, 20.3, FRONT], 13, 1.4, FRONT_T, limestone, { material: boneRep(4, 0.5) })
box('front-rose-pier-w', [-4.4, 23.0, FRONT], 4.2, 4.0, FRONT_T, limestone, { material: boneRep(1.5, 1.5) })
box('front-rose-pier-e', [4.4, 23.0, FRONT], 4.2, 4.0, FRONT_T, limestone, { material: boneRep(1.5, 1.5) })
box('front-rose-head', [0, 25.5, FRONT], 13, 1.0, FRONT_T, limestone, { material: boneRep(4, 0.5) })
// Portal: 2.6 x 4.2 door void, gilded jambs, indigo tympanum, gilded hood. No door leaves —
// `colliderEnabled: false` leaves would read as a closed door you walk through. The route is the
// void, and I3 uses it.
box('portal-lintel', [0, 4.9, FRONT], 3.0, 1.4, FRONT_T, bone, stone(1, 0.5))
for (const side of [-1, 1]) {
  // x 1.15..1.45: 0.15 m proud of the reveal (at 1.30), so the gilded jamb is visible from the
  // doorway instead of being a coplanar gold strip inside the wall (`geo-audit.md` §5).
  box('portal-jamb-' + side, [side * 1.3, 2.1, FRONT], 0.3, 4.2, 1.3, gold, { material: GOLD, colliderEnabled: false })
}
box('portal-tympanum', [0, 5.9, FRONT], 3.4, 0.9, 1.25, indigo, INDIGO)
box('portal-tracery', [0, 5.9, 19.28], 3.2, 0.7, 0.06, gold,
  { ...detail, material: { map: 'silk_lattice', mapRepeat: [2, 0.5, 0], roughness: 0.8 } })
box('portal-hood', [0, 6.6, 19.15], 4.2, 0.35, 1.0, gold, { material: GOLD, colliderEnabled: false })
box('portal-threshold', [0, 0.02, FRONT], 2.6, 0.04, 1.3, amber, detail)
// The 2.6 m strip between the two base walls was left open from 6.35 to 13.6: from the close it
// read as a 7 m slot of dark interior cut into the front. Close it and hang a gilded quatrefoil on
// it (the design's tracery band; the piece is 0.03 proud so it never reads as a foothold).
box('front-mid', [0, 9.98, FRONT], 2.7, 7.3, FRONT_T, limestone, { material: boneRep(1, 2.4) })
moonVow('front-mid-vow', 0, 10.6, 19.30, 0.8, gold)
box('front-mid-band', [0, 7.3, 19.24], 2.2, 0.12, 0.1, gold, { ...GOLD, colliderEnabled: false })
// Gable: 4 steps over the 26.0 head, with a gilded Moon Vow on top. The fourth step tops out at the ridge
// (ROOF_RIDGE 29.6), so the west gable now terminates the pitched roof instead of standing in
// front of a flat plane. From the crest (27.46) this is a fourth summit: 0.4 up onto step 2,
// jump onto step 3 at 28.7, then step 4.
const GABLE_STEPS = [[26.45, 6.5], [27.35, 4.3], [28.25, 2.1], [29.15, 1.1]]
for (const [i, [y, w]] of GABLE_STEPS.entries())
  box('gable-step-' + i, [0, y - 0.004, FRONT], w, 0.9, 1.25, bone, stone(0.5, 0.5))
moonVow('gable-vow', 0, 30.15, FRONT, 0.59, gold)
// Rose: 4.6 x 4.0 opening at y 21..25, masked to a circle, per-window rose tint.
box('front-rose-glass', [0, 23.0, 18.72], 4.6, 4.6, 0.08, [1, 1, 1], { colliderEnabled: false, material: glass([2, 2, 0], ROSE) })
for (let i = 0; i < 6; i++) {
  const angle = i * Math.PI / 3 + Math.PI / 6
  box('front-rose-mask-' + i, [Math.cos(angle) * 2.35, 23.0 + Math.sin(angle) * 2.35, 18.78],
    1.35, 1.2, 0.16, indigo, { colliderEnabled: false, rotation: [0, 0, angle] })
}
moonVow('front-window-vow', 0, 23, 18.88, 1.85, gold)
// Upper lancets: the two openings, lapis and emerald, with a gilded sill.
// The strip between `front-pier-w2` and `front-pier-e1` (2.6 wide, 13.6..19.6) was open to the nave
// and read from the close as a purple slot between the two glass lancets. It becomes the blind
// central lancet: stone, 0.06 recessed, gilded quatrefoil. No new lip above the pier tops.
box('front-lancet-mid', [0, 16.6, 18.74], 2.5, 5.9, 0.12, limestone, { material: boneRep(1, 2) })
moonVow('front-lancet-vow', 0, 17.1, 19.12, 0.82, gold)
box('lancet-glass-w', [-3.6, 16.6, 18.72], 2.2, 5.8, 0.08, [1, 1, 1], { colliderEnabled: false, material: glass([1, 3, 0], LAPIS) })
box('lancet-glass-e', [3.6, 16.6, 18.72], 2.2, 5.8, 0.08, [1, 1, 1], { colliderEnabled: false, material: glass([1, 3, 0], EMERALD) })
for (const x of [-3.6, 3.6]) box('lancet-sill-' + x, [x, 13.66, 19.16], 2.4, 0.16, 0.3, gold, { ...GOLD, colliderEnabled: false })

// --- F3: the west flank — nine buttresses, the stair buttress, pinnacles, corbel table ----
// Shafts sit between the shipped aisle windows (slots at z 14, 9, 4, -1, -6, -11, -16, -21,
// 1.8 wide) on a 5 m rhythm: 1.2 / 1.5 m clear of every opening.
const BUTTRESS_Z = [11.5, 6.5, 1.5, -3.5, -18.5, -23.5]
const HIGH_BUTTRESS_Z = [-8.5, -13.5]
for (const z of BUTTRESS_Z) {
  box('bt-foot-' + z, [-17.0, 0.6, z], 1.6, 1.2, 1.6, bone, stone(0.5, 0.5))
  box('bt-shaft-' + z, [-16.9, 6.1, z], 1.4, 9.8, 1.2, bone, stone(0.5, 3.5))
  box('bt-weather-' + z, [-16.95, 11.25, z], 1.5, 0.5, 1.3, bone, stone(0.5, 0.5))
  box('bt-upper-' + z, [-16.7, 12.1, z], 1.0, 1.2, 1.0, bone, stone(0.5, 0.5))
  box('bt-cap-' + z, [-16.75, 12.83, z], 1.1, 0.25, 1.1, bone, stone(0.5, 0.5))
  box('bt-pad-' + z, [-16.9, 13.08, z], 1.4, 0.25, 1.2, bone, stone(0.5, 0.5))
  box('bt-gild-' + z, [-16.9, 13.24, z], 0.5, 0.06, 0.45, gold, { ...GOLD, colliderEnabled: false })
}
for (const z of HIGH_BUTTRESS_Z) {
  box('bt-foot-' + z, [-17.0, 0.6, z], 1.6, 1.2, 1.6, bone, stone(0.5, 0.5))
  box('bt-shaft-' + z, [-16.9, 6.1, z], 1.4, 9.8, 1.2, bone, stone(0.5, 3.5))
  box('bt-weather-' + z, [-16.95, 11.25, z], 1.5, 0.5, 1.3, bone, stone(0.5, 0.5))
  // The missing course: without it the high block floats 1.4 m above `bt-weather` with the
  // route-A pad standing on it (`geo-audit.md` §6).
  box('bt-high-upper-' + z, [-16.9, 12.2, z], 1.4, 1.4, 1.2, bone, stone(0.5, 0.5))
  box('bt-high-' + z, [-16.9, 13.55, z], 1.4, 1.3, 1.2, bone, stone(0.5, 0.5))
  // Pad top flush with the aisle roof deck (14.26): A8 lands here, A9 hops the 1.1 m slot.
  box('bt-high-pad-' + z, [-16.9, 13.99, z], 1.6, 0.54, 1.4, bone, stone(0.5, 0.5))
}
// Stair buttress (route A entry): five setbacks rising 2.6 m each. The design's 0.70 m setbacks
// are below the measured 0.90 m grabbable-top floor (M11), so each tread exposes 1.05 m; the whole
// mass moved out to x -21.6 so A1 has a 1.9 m stance between it and the precinct parapet.
// Each setback gets its own z depth (2 mm apart): five full-height boxes on one 2.4 m depth carry
// five coincident quads per flank with five different tile scales, which reads as a texture bug on
// the first move of route A (`geo-audit.md` §4). Only the top faces are part of the route.
for (const [i, top, depth] of [[0, 2.6, 5.4], [1, 5.2, 4.35], [2, 7.8, 3.3], [3, 10.4, 2.25], [4, AISLE_WALK, 1.2]])
  box('stair-buttress-' + i, [-16.2 - depth / 2, top / 2, 16.5], depth, top, 2.4 - i * 0.004, bone, stone(0.5, 0.5))
box('stair-buttress-gild', [-17.0, AISLE_WALK + 0.02, 16.5], 0.7, 0.04, 1.2, gold, { ...GOLD, colliderEnabled: false })
// Pinnacles stand entirely outside the wall face, so they never block the 13.2 walk.
for (const z of [-3.5, -18.5, -23.5]) {
  box('pin-shaft-' + z, [-16.9, 14.4, z], 1.0, 2.4, 0.8, bone, stone(0.5, 0.5))
  box('pin-cap-' + z, [-16.9, 15.95, z], 1.3, 0.7, 1.1, bone, stone(0.5, 0.5))
  box('pin-quatrefoil-' + z, [-17.56, 14.4, z], 0.04, 1.0, 0.65, gold, { ...detail, material: { color: [0.9, 0.9, 0.9], map: 'vermilion_fins', mapRepeat: [1, 1, 0], roughness: 0.8 } })
}
moonVow('pin-finial-vow', -16.9, 16.9, -23.5, 0.52, gold, 6)
for (const y of [4.4, 10.7]) box('string-' + y, [-16.4, y, -7.5], 0.4, 0.4, 51, bone, stone(17, 0.5))
box('corbel-band', [-16.45, 12.75, -7.5], 0.5, 0.35, 51, bone, stone(17, 0.5))
for (const z of [14, 9, 4, -6, -11, -16, -21]) box('corbel-' + z, [-16.55, 12.45, z], 0.7, 0.5, 0.9, bone, stone(0.5, 0.5))

// --- F4: the nave upper wall 21.0 -> 27.4 -------------------------------------------------
// The back of the vault courses was dark rubble, the biggest facade failure in the file. Clad it
// in bone ashlar. Relief is forbidden at 22.0-27.4 (both galleries walk within 0.28 m of the face
// there: a 0.30 m pilaster leaves a 0.18 m lane and blocks the route), so the vertical rhythm is
// flat indigo panel work at 0.03 proud plus the gilded band under the upper shelf's soffit.
for (const side of [-1, 1]) {
  box('nave-face-' + side, [side * (CLAD_IN + CLAD_OUT) / 2, 24.2, -7.5], CLAD_OUT - CLAD_IN, 6.4, 51, bone,
    { material: boneRep(26, 3) })
  for (const z of [14, 7, 0, -7, -14, -21])
    box('pilaster-' + side + '-' + z, [side * (CLAD_OUT + 0.015), 24.2, z], 0.03, 6.0, 0.7, indigo,
      { ...INDIGO, colliderEnabled: false })
  box('crest-gild-' + side, [side * (CLAD_OUT + 0.07), 24.81, -7.5], 0.14, 0.18, 51, gold,
    { ...GOLD, colliderEnabled: false })
  // Gargoyles: the 0.70 m back is a walk-over step on the crest, the snout hangs over the void.
  for (const z of [2, -17]) {
    box('gargoyle-back-' + side + '-' + z, [side * 7.2, 27.9, z], 0.55, 0.7, 0.8, bone, stone(0.5, 0.5))
    box('gargoyle-snout-' + side + '-' + z, [side * 8.0, 27.75, z], 1.3, 0.35, 0.45, indigo, { ...INDIGO, colliderEnabled: false })
  }
}
// Crest copings: 1.10 m, sitting on the cladding top at the very edge (13.06 m walk between).
// Two 1.8 m notches per side where the crest steps arrive, and the west coping stops at z -25 so
// the crest can step down onto the choir-bay roof (27.0).
const CREST_GAP = [[-10.05, -8.65], [-23.25, -21.85]]
const copingRun = (from, to, side) => {
  const cuts = [[from, to]]
  for (const [a, b] of (side === 1 ? [[-11.75, -8.65], CREST_GAP[1]] : CREST_GAP)) {
    const next = []
    for (const [lo, hi] of cuts) {
      if (b <= lo || a >= hi) next.push([lo, hi])
      else { if (a > lo) next.push([lo, a]); if (b < hi) next.push([b, hi]) }
    }
    cuts.length = 0
    cuts.push(...next)
  }
  return cuts
}
for (const [side, from] of [[-1, -25], [1, -33]])
  for (const [lo, hi] of copingRun(from, 18, side)) {
    box('crest-coping-' + side + '-' + lo, [side * 6.755, 27.95, (lo + hi) / 2], 0.45, 1.1, hi - lo, bone, stone(17, 0.5))
  }
// Crest steps: 0.80 above their shelf, standing ON the shelf near its middle, so the last climb is
// 0.80 (W) then 1.26 (J+) and never a 2.0 grab with a gap, which sits in the measured dead band
// (2.05-2.20). They sit on the shelf rather than hanging beside it: a step cantilevered over the
// gallery gap at z -11.0 clipped the next gap jump's arc (measured, cap 0.95 m).
for (const z of [-9.35, -22.55]) {
  for (const side of [-1, 1]) {
    box('crest-step-' + side + '-' + z, [side * 7.0, (SHELF_TOP + CREST_STEP) / 2, z], 0.9, CREST_STEP - SHELF_TOP, 1.2, bone, stone(0.5, 0.5))
    box('crest-step-corbel-' + side + '-' + z, [side * 6.95, SHELF_TOP - 0.304, z], 0.7, 0.6, 1.0, indigo, INDIGO)
    box('crest-step-lip-' + side + '-' + z, [side * 7.46, CREST_STEP + 0.008, z], 0.05, 0.016, 1.2, amber, detail)
  }
}

// Two descending-depth treads make a continuous approach around the window-side crest.
for (const [i, z, top] of [[0, -10.18, 26.85], [1, -11.12, 27.46]]) {
  box('moon-crest-return-tread-' + i, [7.05, (25.38 + top) / 2, z], 1.50, top - 25.38, 0.96, bone, stone(0.5, 0.5))
  box('moon-crest-return-gilt-' + i, [7.05, top - 0.09, z + 0.49], 1.46, 0.09, 0.024, amber,
    { ...GOLD, colliderEnabled: false })
}

// --- Shared route geometry: galleries, shelves, ladders -----------------------------------
/**
 * Corbel gallery / shelf: a flat teal deck (the route surface, per the readability rule) with an
 * amber lip on its exposed outer edge, carried on bone corbels against the nave face. One collider.
 * `side` +1 = east flank, -1 = west; `z0`/`z1` are the ends (inclusive), `top` the walk surface.
 */
function gallery(id, side, z0, z1, top, { depth = 1.12, inner = 6.72, corbels = 2 } = {}) {
  const length = Math.abs(z0 - z1), centre = (z0 + z1) / 2
  const mid = side * (inner + depth / 2), outer = side * (inner + depth)
  box(id, [mid, top - 0.25, centre], depth, 0.5, length, teal, { roughness: 0.8 })
  box(id + '-lip', [outer + side * 0.02, top + 0.008, centre], 0.05, 0.016, length, amber, detail)
  box(id + '-soffit', [side * (inner + 0.34), top - 0.52, centre], 0.76, 0.1, length - 0.3, indigo, { ...INDIGO, colliderEnabled: false })
  for (let i = 0; i < corbels; i++) {
    const z = z0 - (z0 - z1) * (i + 0.5) / corbels
    box(id + '-corbel-' + i, [side * (inner + 0.34), top - 0.78, z], 0.68, 0.56, 0.9, bone, { ...stone(0.5, 0.5), colliderEnabled: false })
  }
}
/**
 * Flyer: places the *walkable top surface* from (x0,y0) to (x1,y1) — every bar is a rotated box
 * whose top face sits a fixed `drop` under that line. Placing by the top surface is what keeps the
 * low end flush with the pier top instead of sinking a slab through it (measured: a ramp placed by
 * its centre line put the body inside the stone and it fell off the pier).
 *
 * A flyer is masonry, not a plank (`frames-exterior/d5-flyer`), so it is built as three stones
 * laid to the slope, each with its own ashlar repeat (the shipped single 6 m slab stretched one
 * tile over its whole length), under a 0.1 m tread slab that is 0.12 m narrower than the stones
 * so its nosing reads from below, with a haunch thickening toward the wall and amber nosings that
 * say "this is a route" (the deck vocabulary).
 */
function ramp(id, x0, y0, x1, y1, z, depth = 0.8) {
  const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy), angle = Math.atan2(dy, dx)
  const sin = Math.sin(angle), cos = Math.cos(angle)
  const along = (d) => [x0 + dx * (d / len), y0 + dy * (d / len)]
  // `down` is the normal that points away from the walkable side, for either rotation sign.
  const up = [-sin, cos]
  const down = up[1] <= 0 ? up : [-up[0], -up[1]]
  const bar = (name, id2, d0, d1, drop, thickness, width, colour, options) => {
    const [ax, ay] = along(d0), [bx, by] = along(d1)
    const offset = drop + thickness / 2
    box(name + id2, [(ax + bx) / 2 + down[0] * offset, (ay + by) / 2 + down[1] * offset, z],
      d1 - d0, thickness, width, colour, { ...options, rotation: [0, 0, angle] })
  }
  for (let i = 0; i < 3; i++) {
    bar(id + '-plank-', i, (len * i) / 3, (len * (i + 1)) / 3, 0.1, 0.55, depth, bone,
      { material: boneRep(len / 3 / 1.6, 0.62) })
  }
  bar(id + '-tread-', 0, 0, len, 0, 0.1, depth - 0.12, limestone, { material: stone(len / 3.2, 0.5).material })
  for (const side of [-1, 1]) {
    const [ax, ay] = along(0), [bx, by] = along(len)
    box(id + '-nosing-' + side, [(ax + bx) / 2 + down[0] * 0.012, (ay + by) / 2 + down[1] * 0.012, z + side * (depth / 2 - 0.11)],
      len - 0.12, 0.016, 0.06, amber, { ...detail, rotation: [0, 0, angle] })
  }
  // The haunch: the stones thicken toward the wall, so the flyer springs instead of floating.
  bar(id + '-haunch-', 0, len - 2.6, len, 0.65, 1.0, depth - 0.1, bone, { material: boneRep(1, 0.5) })
  bar(id + '-haunch step-', 0, len - 3.4, len - 2.6, 0.65, 0.5, depth - 0.24, bone, { material: boneRep(0.5, 0.5) })
}
/** Ladder rig: the sensor plus the visible rails and rungs that make it legible from outside. */
function ladderRig(id, x, z, bottom, top, width = 1.15, spacing = 0.5) {
  const height = top - bottom, mid = (bottom + top) / 2
  box(id, [x, mid, z], width, height, 0.12, amber, { colliderSensor: true, ladder: true, visible: false,
    ladderGeometry: { spacing, firstRungOffset: 0.22, transitions: true } })
  for (const dx of [-width / 2 + 0.07, width / 2 - 0.07])
    box(id + '-rail-' + dx, [x + dx, mid, z + 0.04], 0.09, height + 0.3, 0.12, slate, detail)
  const rungs = Math.max(2, Math.round(height / spacing))
  for (let i = 0; i < rungs; i++)
    box(id + '-rung-' + i, [x, bottom + 0.22 + i * spacing, z + 0.05], width - 0.14, 0.07, 0.09, amber, detail)
}

// --- F5/F6: the corbel galleries (22.6) and the shelf stair (25.4) ------------------------
// 5.0 m segments on a 6.6 m pitch: 1.6 m running gaps (M17). Segment 4 is centred on the flyers'
// z = -8.5 so the ramp lands on deck, and every upper shelf starts exactly 0.55 m beyond the
// south end of the segment below it (M18; flush stacking is a canopy, never a grab).
const SEGMENTS = [[13.8, 8.8], [7.2, 2.2], [0.6, -4.4], [-6.0, -11.0], [-12.6, -17.6], [-19.2, -23.88]]
// The shelf stair. Its north end is 0.55 m beyond the matching segment's south lip (M18) AND the
// shelf runs away from the segment, not back over it: a shelf that overhangs the takeoff puts a
// 2.3 m ceiling over the jump, so the body is capped 0.45 m up and its hands never reach a 2.8 m
// lip (measured: no grab at all, the body simply ran off the lip and fell 8 m). With the shelf
// extending south the takeoff is under open sky and the grab is a clean 0.55 m / 2.8 m case.
const SHELVES = [[-4.95, -9.95], [-18.15, -23.15]]
for (const side of [-1, 1]) {
  for (const [z0, z1] of SEGMENTS) gallery('gallery-' + side + '-' + z0, side, z0, z1, GALLERY_TOP)
  for (const [z0, z1] of SHELVES) gallery('shelf-' + side + '-' + z0, side, z0, z1, SHELF_TOP, { corbels: 3 })
  // Gargoyle shoulders on the lower gallery: 0.55 m walk-over steps (W), the named rests. They sit
  // flush with the outer lip and are only 0.30 m wide: a 0.50 m block centred in the 1.12 m lane
  // leaves 0.24 m on one side and 0.38 m on the other, so it would pinch the lane shut (measured:
  // the body rode up on the first shoulder at z -4 and stopped).
  for (const z of [6, -4, -14]) {
    box('shoulder-' + side + '-' + z, [side * 7.69, GALLERY_TOP + 0.275, z], 0.3, 0.55, 0.7, bone, stone(0.5, 0.5))
    box('shoulder-snout-' + side + '-' + z, [side * 8.05, GALLERY_TOP + 0.16, z], 0.8, 0.32, 0.4, indigo, { ...INDIGO, colliderEnabled: false })
  }
  for (const z of [5.2, -5.2]) box('banner-' + side + '-' + z, [side * 7.4, GALLERY_TOP - 1.6, z], 0.04, 2.4, 0.8, teal,
    { ...detail, material: z > 0 ? weave(1, 3) : { ...weave(1, 3), map: 'ruby_weave' } })
}
// The choir-bay gallery: a 7.16 m cantilever round the bay's north face onto the choir-bay corner
// pad, which closes the 1.12 x 1.12 notch onto the bay roof walk (13.2 m down if it were missing).
for (const side of [-1, 1]) {
  box('bay-gallery-' + side, [side * 11.42, GALLERY_TOP - 0.25, -24.44], 7.16, 0.5, 1.12, teal, { roughness: 0.8 })
  box('bay-gallery-lip-' + side, [side * 11.42, GALLERY_TOP + 0.008, -25.0], 7.16, 0.016, 0.05, amber, detail)
  for (const x of [9.2, 13.6]) box('bay-gallery-corbel-' + side + '-' + x, [side * x, GALLERY_TOP - 0.78, -24.9], 0.9, 0.56, 0.68, bone, { ...stone(0.5, 0.5), colliderEnabled: false })
  box('gallery-corner-pad-' + side, [side * 7.28, GALLERY_TOP - 0.25, -24.44], 1.12, 0.5, 1.12, teal, { roughness: 0.8 })
}

// --- F7: flyer piers and flyers ------------------------------------------------------------
// Pier x -15.3..-13.9 leaves a 0.9 m lane on the 13.2 walk (you step round it, the walk stays
// continuous) and leaves a 1.1 m attach lane on the aisle roof for the ladder at x -14.6.
// The ramp is the measured 31.7 deg: axis (-15.30,17.25) -> (-7.20,22.24), top surface 0.15 above
// the pier and 0.34 under the gallery tread, so both ends are walk-ups, not grabs.
// The pier top is 19.0, not 17.4: the ramp must leave the pier's *east* edge with its surface at
// the pier top, and 5.0 m of rise over a 6.1 m run is 39 deg. 19.0 gives 3.44 m over 6.06 m =
// 29.6 deg, and a 4.74 m ladder (2.2 s) instead of 3.14 m.
for (const z of [-8.5, -13.5]) {
  box('flyer-pier-' + z, [-14.6, 16.63, z], 1.4, 4.74, 1.3, bone, stone(0.5, 2))
  ramp('flyer-' + z, -13.9, 19.0, -7.84, 22.44, z)
  ladderRig('pier-ladder-' + z, -14.6, z + 0.71, AISLE_ROOF, 19.0)
}
// A blind flyer for rhythm: shorter, no pier, no ladder — it visibly stops short of the gallery.
ramp('flyer-blind', -13.9, 17.6, -9.4, 19.85, 4.7)
box('flyer-blind-corbel', [-14.4, 15.6, 4.7], 0.9, 2.6, 1.8, bone, stone(0.5, 0.5))

// --- F8: the turret ----------------------------------------------------------------------
// Against the west upper wall (top 26.0, z -33..-25), so landing 3 is flush with the wall walk.
// Stacked ladders need each plane +z of the landing it climbs onto and its stance on the landing
// below: hence the receding balconies 1.8 / 2.4 / 3.0 m (characterLadder.ts `atFront`).
const TURRET_Z = -27.6
box('turret-shaft', [-18.3, 13.0, -30.3], 4.2, 26.0, 5.4, bone, { material: boneRep(1.5, 8.5) })
const TURRET = [[8.7, 3.0, -24.54], [17.4, 2.4, -25.14], [26.0, 1.8, -25.74]]
for (const [top, depth, ladderZ] of TURRET) {
  box('turret-landing-' + top, [-18.3, top - 0.25, TURRET_Z + depth / 2], 4.2, 0.5, depth, bone, stone(0.5, 0.5))
  for (const x of [-17.2, -19.4])
    box('turret-corbel-' + top + '-' + x, [x, top - 0.7, TURRET_Z + depth / 2], 1.0, 0.6, depth - 0.3, bone, stone(0.5, 0.5))
}
ladderRig('turret-ladder-1', -18.3, -24.54, 0.0, 8.7, 1.15, 1.2)
ladderRig('turret-ladder-2', -18.3, -25.14, 8.7, 17.4, 1.15, 1.2)
ladderRig('turret-ladder-3', -18.3, -25.74, 17.4, 26.0, 1.15, 1.2)
box('turret-cap', [-18.3, 26.25, -30.3], 4.2, 0.5, 5.4, slate, { material: vaultStone(4.2, 5.4) })
box('turret-cap-band', [-18.3, 26.5, -30.3], 4.4, 0.1, 5.6, gold, { ...GOLD, colliderEnabled: false })
// The finial sits on the cap's outer corner: on the centre line it stands in the walk from the
// north-east landing to the west upper wall walk (measured: the body spawned inside it).
moonVow('turret-finial-vow', -19.9, 27.3, -32.5, 0.77, gold, 6)

// --- F9/F10: the chapel wing and the east flank trim --------------------------------------
// The design's wing buttresses at z 10.6 would sit inside the wall (10.0..11.2); moved out to
// z 11.9 / -17.9. The design's 3-box stack left the pad floating 3.75 m above the shaft, so the
// shaft runs 1.2 -> 14.75 (one new size, reused 10x) and the pad tops the wing walk at 15.0.
for (const flank of [11.9, -17.9]) for (const x of [19, 26.5, 33.5, 42]) {
  box('wing-bt-foot-' + flank + '-' + x, [x, 0.6, flank], 1.6, 1.2, 1.6, bone, stone(0.5, 0.5))
  box('wing-bt-shaft-' + flank + '-' + x, [x, 7.975, flank], 1.4, 13.55, 1.2, bone, stone(0.5, 3.5))
  box('wing-bt-pad-' + flank + '-' + x, [x, 14.875, flank], 1.4, 0.25, 1.4, bone, stone(0.5, 0.5))
}
box('wing-deck', [32, 16.03, -3], 34, 0.06, 26, verdigris, { material: { ...vaultStone(34, 26), color: verdigris } })
for (const z of [-8, 2]) box('wing-lead-roll-' + z, [32, 16.1, z], 32, 0.08, 0.14, slate, detail)
box('wing-ridge', [32, 16.3, -3], 34, 0.48, 1.2, verdigris, { material: { ...vaultStone(25, 1), color: verdigris } })
box('wing-ridge-gild', [32, 16.56, -3], 34, 0.06, 0.14, gold, { ...GOLD, colliderEnabled: false })
// Parapets: 1.2 m, at the roof edges, with the stair opening on the west line. (The design's
// west parapet at x 16.0 would stand 1 m inside the roof and cut the stair it is next to.)
box('wing-parapet-n', [32, WING_ROOF + 0.6, 9.775], 34, 1.2, 0.45, bone, stone(11.5, 0.5))
box('wing-parapet-s', [32, WING_ROOF + 0.6, -15.775], 34, 1.2, 0.45, bone, stone(11.5, 0.5))
box('wing-parapet-w-a', [15.225, WING_ROOF + 0.6, -6.55], 0.45, 1.2, 18.9, bone, stone(6, 0.5))
box('wing-parapet-w-b', [15.225, WING_ROOF + 0.6, 7.55], 0.45, 1.2, 4.9, bone, stone(1.5, 0.5))
// East gable: three 0.44 m steps, each offset in x (not stacked), so each is a plain walk-up inside
// `maxStepHeight` 0.45. Stacking them at one x makes the tallest the obstacle: measured, the body
// stopped dead against the 0.88 m stack and never climbed. The gable replaces the east parapet.
for (const [i, top, x, depth] of [[0, 16.5, 47.95, 8.0], [1, 16.94, 48.9, 5.2], [2, 17.38, 49.6, 2.4]])
  box('wing-gable-' + i, [x, (WING_ROOF + top) / 2, -3], i === 0 ? 1.1 : i === 1 ? 0.8 : 0.6, top - WING_ROOF, depth, bone, stone(0.5, 0.5))
for (const z of [-3, 4, -10]) box('wing-glass-' + z, [50.14, 9.5, z], 0.08, 5.0, 2.2, [1, 1, 1],
  { colliderEnabled: false, material: glass([1, 3, 0], z === 4 ? RUBY : z === -3 ? EMERALD : LAPIS) })
// Corner pinnacles. Stages separated by 1.4 m so each is a jump-onto (M8) onto a standable cap.
for (const x of [48.6, 16.4]) for (const z of [10.4, -16.4]) {
  box('pinnacle-' + x + '-' + z + '-1', [x, (15 + 16.4) / 2, z], 2.2, 1.4, 2.2, bone, stone(0.5, 0.5))
  box('pinnacle-' + x + '-' + z + '-2', [x, (16.4 + 17.8) / 2, z], 1.5, 1.4, 1.5, bone, stone(0.5, 0.5))
  box('pinnacle-' + x + '-' + z + '-3', [x, (17.8 + 19.2) / 2, z], 0.8, 1.4, 0.8, bone, stone(0.5, 0.5))
  moonVow('pinnacle-finial-vow-' + x + '-' + z, x, 19.8, z, 0.58, gold, 6)
}
// Wing stair (E1/E2): three 0.60 m walk-ups from the east aisle roof, 0.8 m treads, so the
// "forgiving" line needs no jump at all.
for (const [i, top] of [[0, 14.86], [1, 15.46], [2, WING_ROOF]])
  box('wing-stair-' + i, [12.6 + i * 0.8 + 0.4, (AISLE_ROOF + top) / 2, 4], 0.8, top - AISLE_ROOF, 2.4, bone, stone(0.5, 0.5))
for (const top of [4.4, 10.7]) box('string-east-' + top, [16.4, top, -7.5], 0.4, 0.4, 51, bone, stone(17, 0.5))
box('corbel-band-east', [16.45, 12.75, -7.5], 0.5, 0.35, 51, bone, stone(17, 0.5))
for (const z of [-27, 14]) box('east-corbel-' + z, [16.55, 12.45, z], 0.7, 0.5, 0.9, bone, stone(0.5, 0.5))

// --- Roof decks: verdigris valleys, indigo crest, lead rolls ------------------------------
// Tinting the aisle vault boxes would turn the interior aisle ceilings green, so the roofs get a
// 0.06 m deck of their own: the route surface is 14.26 / 16.06 / 27.46, the interior unchanged.
box('aisle-roof-deck-w', [-10.75, 14.23, -3.5], 8.4, 0.06, 43, verdigris, { material: { ...vaultStone(8.4, 43), color: verdigris } })
box('aisle-roof-deck-e', [10.75, 14.23, -7.5], 8.4, 0.06, 51, verdigris, { material: { ...vaultStone(8.4, 51), color: verdigris } })
for (const z of [4, -16]) box('aisle-roll-w-' + z, [-10.75, 14.3, z], 8.4, 0.08, 0.14, slate, detail)
for (const z of [0, -12, -28]) box('aisle-roll-e-' + z, [10.75, 14.3, z], 8.4, 0.08, 0.14, slate, detail)
// The nave roof: a real gable with a walkable ridge (author's leftover #1).
// The shipped crest was ONE 13.06 x 51 m flat plane at 27.46 with a decorative gold stripe down
// its middle: from the crest it read as a roof deck (`frames-exterior/d4-crest`). It is now two
// 18.2 deg slopes running from the eave (27.46, the wall head, unchanged) up to a 2.12 m flat
// ridge walk at 29.6. The eave datum and the copings are untouched, so the crest steps (26.2),
// the shelf stair (25.4) and the 1.26 m jump onto the eave keep every number route B/C measured;
// what changes is that the walk is on the RIDGE, with the roof falling away on both sides.
const ROOF_RIDGE_TOP = 29.6, ROOF_EDGE = 6.53, ROOF_DECK_HALF = 1.06
const ROOF_Z0 = -33.4, ROOF_Z1 = 18.4, ROOF_MID = (ROOF_Z0 + ROOF_Z1) / 2, ROOF_LEN = ROOF_Z1 - ROOF_Z0
for (const side of [-1, 1]) {
  const x0 = side * ROOF_EDGE, x1 = 0, y0 = CREST, y1 = ROOF_RIDGE_TOP - 0.3
  const angle = Math.atan2(y1 - y0, x1 - x0), len = Math.hypot(x1 - x0, y1 - y0), thick = 0.42
  // The slab hangs UNDER the walkable line. The normal must be the one that points down: on the
  // east side the rotation is > 90 deg, so local +y already points down and the naive
  // `-cos(angle) * thick / 2` put the slab 0.42 m ABOVE its line (measured: a hairline of the
  // east slab's underside poked through the ridge deck, `frames-polish` iteration 3).
  const up = [-Math.sin(angle), Math.cos(angle)]
  const down = up[1] <= 0 ? up : [-up[0], -up[1]]
  const cx = (x0 + x1) / 2 + down[0] * thick / 2, cy = (y0 + y1) / 2 + down[1] * thick / 2
  // 0.62x the deck's indigo: with one tint for both, the 18.2 deg planes and the flat 2.12 m walk
  // rendered as the same value and the pitched roof still read as one slab from the crest
  // (`frames-polish/after-crest` iteration 1). The deck keeps `indigo`, so the walk reads as the
  // lighter band between the two darker planes and the pitch is legible without any new geometry.
  box('roof-slope-' + side, [cx, cy, ROOF_MID], len, thick, ROOF_LEN, indigo,
    { material: { ...vaultStone(len, ROOF_LEN), color: [indigo[0] * 0.62, indigo[1] * 0.62, indigo[2] * 0.62] },
      rotation: [0, 0, angle] })
  for (let z = -31.8; z < 18; z += 2.0) {
    box('roof-silk-seam-' + side + '-' + z, [(x0 + x1) / 2, (y0 + y1) / 2 + 0.035, z],
      len - 0.12, 0.026, 0.035, amber, { ...detail, rotation: [0, 0, angle] })
  }
}
// The ridge walk: a 2.12 m flat deck that caps both slopes, with gold cresting on its edges
// where the shipped gold ridge stripe was. Same id, same gold, now on the apex.
// 0.66 m thick, not 0.42: its underside is 28.94, below the slope line at the deck edge (29.00), so
// the plate is buried in the roof along its whole width instead of hovering 0.18 m over it
// (`geo-audit.md` N4 measured an open wedge slot under both edges for the full 51.8 m).
box('crest-deck', [0, ROOF_RIDGE_TOP - 0.33, ROOF_MID], 2 * ROOF_DECK_HALF, 0.66, ROOF_LEN, indigo,
  { material: { ...vaultStone(2 * ROOF_DECK_HALF, ROOF_LEN), color: indigo } })
// The gild is a plate on the deck's SIDE faces, not a bar on its top: a 0.26 m bar standing on the
// walking surface passes through the character's shins (design TR9 bans ornament within 2 m above a
// walk; `geo-audit.md` re-audit §5 measured feet 29.61 inside a 29.60-29.86 band). Vertical, proud
// by 0.04, 0.18 tall and below the walk plane, it still reads as the gold ridge line from the
// ground and never touches the route.
for (const side of [-1, 1])
  box('crest-ridge-gild' + (side < 0 ? '-w' : ''), [side * (ROOF_DECK_HALF + 0.02), ROOF_RIDGE_TOP - 0.13, ROOF_MID],
    0.04, 0.18, ROOF_LEN, gold, { ...GOLD, colliderEnabled: false })
// The east gable that closes the roof at the choir end, mirroring the west front's steps.
// 4 mm under the ridge deck: the two top steps sit at the end of the walk and shared its exact
// 29.600 plane, which cost 0.91 m2 of z-fighting right where the player stands (`geo-audit.md` N3).
for (const [i, [y, w]] of GABLE_STEPS.entries())
  box('choir-gable-' + i, [0, y - 0.004, -33.3], w, 0.9, 0.6, bone, stone(0.5, 0.5))

// --- The choir-wall ladder: the 13.2 ring's second vertical artery -------------------------
// The shipped `wall-west-upper` (13.2..26.0, z -33..-25) stands on the flank walk, so the 13.2 ring
// stops dead at z -25: the design's A10/A11 ("walk to the chancel front, then the rose sill") is not
// walkable on the shipped file, and the chancel-aisle walks + rose sill are a walled ledge reachable
// only from inside (I1). Two ladder stages up the wall's +z face reconnect the ring to the 26.0
// wall walk, which is the second way onto the crest.
// Ladder 1 hangs just north of the landing's lip: a ladder *under* a landing is blocked by it
// (measured, the climb stalled at feet 17.23 against the landing underside). Ladder 1's exit moves
// the body -z, i.e. south, onto the landing.
ladderRig('choir-ladder-1', -15.6, -23.54, AISLE_WALK, 19.6, 1.15, 0.55)
box('choir-landing', [-15.6, 19.35, -24.3], 1.4, 0.5, 1.4, bone, stone(0.5, 0.5))
for (const z of [-24.9, -23.95]) box('choir-landing-corbel-' + z, [-15.6, 18.9, z], 1.0, 0.4, 0.5, bone, { ...stone(0.5, 0.5), colliderEnabled: false })
ladderRig('choir-ladder-2', -15.6, -24.8, 19.6, 26.0, 1.15, 0.55)
// Two 0.50 half-steps onto the choir-bay roof (27.0) at the wall walk's south end. A 1.0 m
// jump-onto at a 0 gap does not land here (measured: the body rises at the face, has no horizontal
// speed left at the apex and drops back); two 0.5 walk-ups do.
box('bay-roof-step', [-15.3, 26.25, -29.8], 0.6, 0.5, 2.4, bone, stone(0.5, 0.5))

// --- F11: links and the four corner pads --------------------------------------------------
// The four 1.2 x 1.2 notches where the flank walks meet the front/rear aisle walks: a 13.2 m trap
// without them. T3 and its red check assert one.
for (const x of [-15.6, 15.6]) for (const z of [18.6, -33.6])
  box('corner-pad-' + x + '-' + z, [x, 13.0, z], 1.2, 0.4, 1.2, teal, { roughness: 0.8 })
// Exterior rose sill, I1: 13.0 m wide so it adjoins both chancel-aisle walks (the design's 7.0 m
// sill left a 3.0 m gap to x -6.5, and no move covers 3.0 m: J is 2.40). Top 13.5 = the sill the
// tribune grab already reaches from inside (M19).
box('rose-sill', [0, 13.25, -34.76], 13.0, 0.5, 1.12, bone, stone(4, 0.5))
for (const x of [-4.5, 1.5]) box('rose-sill-corbel-' + x, [x, 12.7, -34.6], 0.6, 0.6, 0.7, bone, { ...stone(0.5, 0.5), colliderEnabled: false })
box('rose-sill-lip', [0, 13.51, -35.3], 13.0, 0.016, 0.05, amber, detail)
// I2: the two broken lights. The west panes at z 4 and -20 are gone (see the glass loop); the
// interior sill turns stepping in from the aisle roof into a stance, not a 14.26 m drop.
for (const z of BROKEN_LIGHT_Z) {
  box('clerestory-sill--1-' + z, [-6.05, 14.16, z], 1.5, 0.2, 1.8, bone, stone(0.5, 0.5))
  box('clerestory-sill-lip--1-' + z, [-5.3, 14.27, z], 0.06, 0.016, 1.8, amber, detail)
  box('clerestory-jamb-w--1-' + z, [-6.5, 16.7, z - 0.94], 0.7, 5.8, 0.12, bone, { material: boneRep(0.5, 2), colliderEnabled: false })
  box('clerestory-jamb-e--1-' + z, [-6.5, 16.7, z + 0.94], 0.7, 5.8, 0.12, bone, { material: boneRep(0.5, 2), colliderEnabled: false })
}

// --- F12: ornament pass ------------------------------------------------------------------
// Chevron copings and quatrefoil plaques, all `colliderEnabled: false`, all clear of every route
// lip by >= 0.6 m so gold never reads as a foothold.
for (const side of [-1, 1]) {
  for (const [i, z] of [12.5, -5.5, -22.5].entries()) {
    box('chevron-' + side + '-' + i, [side * 7.02, 28.56, z], 0.4, 0.06, 1.6, gold, { ...GOLD, colliderEnabled: false })
  }
  for (const z of [-30.5]) box('turret-quatrefoil-' + side + '-' + z, [side * 16.24, 20.0, z], 0.06, 1.15, 0.75, gold, { ...detail, material: { color: [0.9, 0.9, 0.9], map: 'vermilion_fins', mapRepeat: [1, 1, 0], roughness: 0.8 } })
  for (const z of [4]) box('wing-rosette-' + side + '-' + z, [side * 19.5, 7.2, z > 0 ? 11.24 : -17.24], 0.9, 1.2, 0.06, gold, { ...detail, material: { color: [0.9, 0.9, 0.9], map: 'vermilion_fins', mapRepeat: [1, 1, 0], roughness: 0.8 } })
}

// Fin panels on the flank sit below the roof walks and between window bays.
for (const z of [11.5, 6.5, 1.5, -3.5, -18.5, -23.5]) {
  box('flank-fin-relief-' + z, [-16.26, 7.3, z], 0.08, 2.7, 0.82, indigo,
    { ...detail, material: { color: [0.9, 0.9, 0.9], map: 'vermilion_fins', mapRepeat: [1, 1, 0], roughness: 0.8 } })
  for (const edge of [-0.46, 0.46])
    box('flank-fin-thread-' + z + '-' + edge, [-16.32, 7.3, z + edge], 0.035, 2.8, 0.035, amber, detail)
}

// Enamel fin panels articulate the high exterior walls between the pilasters.
// They are flush reliefs, clear of the roof and gallery walking surfaces.
for (const side of [-1, 1]) {
  for (const z of [10.5, 3.5, -3.5, -10.5, -17.5, -24.5, -31]) {
    box('high-wall-fin-panel-' + side + '-' + z, [side * 6.875, 24.15, z], 0.035, 3.1, 1.65,
      [1, 1, 1], { ...detail, material: { map: 'vermilion_fins', mapRepeat: [1, 1, 0], roughness: 0.88 } })
    for (const edge of [-0.86, 0.86])
      box('high-wall-fin-thread-' + side + '-' + z + '-' + edge,
        [side * 6.905, 24.15, z + edge], 0.035, 3.18, 0.035, amber, detail)
  }
}

// --- Lighting -------------------------------------------------------------------------
// Replaced wholesale by the measured lighting lab verdict
// (`.orchestrate/20261231-0100-explorer-parkour/l3/lighting-fog.md`): 39 variants swept on the
// nave, this one wins at nave mean 57.34, p99 162.0, 0.000 % white clipping, max 233. A stronger
// sun was rejected by measurement (91.6 -> 93.8 mean while 0.49 % of the frame clips), and the
// milky fog (near 10 / far 74.3) was rejected for desaturating the far band to lavender.
//
// The teal glass works *because* the 0.8-opacity panes show `skyColor` through them: do not add a
// `skybox` and do not lighten `skyColor`, or the clerestory turns into white holes.
//
// All lamps are static, every `distance` is finite, and none casts a shadow (`loadWorld.ts:132`
// only gives the sun a shadow map). 6 point + 1 spot interior, plus the 7 exterior lamps below =
// 13 point + 1 spot, well inside the 32-per-list schema budget.
//
// --- Brightness pass (`l3/brightness.md`) ---------------------------------------------------
// The look above was chosen on the nave alone. Swept on the *outside* (13 fixed shots, 1600x1000
// @2x) it fell apart in a way the nave could not show, and the two failures have one cause: this
// engine has **no tone mapping**, so the range between "sun on bone stone" and "ambient on anything"
// is the whole image budget. At sun 9 the sunlit plaza put 22.6 % of a ground-level close frame at a
// channel >= 253 while the west approach (which is in `ridge-1`'s shadow — the sun contributes
// literally nothing to it) sat at luminance 4-19 of 255. Cutting the sun and raising the shade
// closes that range in both directions at once: sun 9 -> 4.5 halves the top, ambient x1.86 lifts the
// bottom, and nothing has to be added to the light budget (still 24 of 32). The interior keeps its
// identity because the ambient is still the same teal and the six interior lamps are untouched.
//
// `skyColor` and the fog are untouched on purpose: the teal glass *is* this sky through 0.8-alpha
// panes (see above), and the far band's problem was a shadow, not the fog — `near 18 / far 85` never
// moved the frames in either direction.
const lighting = {
  // Warm neutral fill keeps shaded limestone close to its sunlit colour. Its luminance stays
  // close to the previous blue fill so the exposure meter and exterior contrast stay stable.
  ambientLight: [0.33, 0.31, 0.27],
  skyColor: [0.05, 0.18, 0.22],
  directionalLight: { direction: [1, 2, 1], color: [1, 0.78, 0.5], intensity: 4.5 },
  fog: { color: [0.045, 0.105, 0.17], near: 18, far: 85 },
  spotLights: [
    { position: [0, 7.2, -28.2], target: [0, 1.9, -32.3], color: [1, 0.62, 0.26],
      intensity: 140, distance: 20, angle: 0.5, penumbra: 0.55, decay: 2 },
    { position: [0, 8.5, -27.8], target: [0, 6, -32.8], color: [1, 0.78, 0.50],
      intensity: 90, distance: 14, angle: 0.72, penumbra: 0.8, decay: 2 },
  ],
  pointLights: [
    { position: [2.4, 22.8, 9.7], color: [1, 0.68, 0.32], intensity: 22, distance: 6, decay: 2 },
    { position: [2.4, 21.8, -12.5], color: [0.42, 0.65, 1], intensity: 18, distance: 6, decay: 2 },
    { position: [0, 42.8, -18.7], color: [0.65, 0.87, 1], intensity: 24, distance: 8, decay: 2 },
    { position: [0, 12, 8], color: [0.76, 0.74, 0.71], intensity: 30, distance: 16, decay: 2 },
    { position: [0, 12, -8], color: [0.76, 0.74, 0.71], intensity: 30, distance: 16, decay: 2 },
    { position: [-5, 2.6, 4], color: [0.42, 0.74, 1], intensity: 20, distance: 7, decay: 2 },
    { position: [5, 2.6, -4], color: [0.70, 0.84, 1], intensity: 22, distance: 7, decay: 2 },
    { position: [-5, 2.6, -12], color: [1, 0.55, 0.22], intensity: 26, distance: 7, decay: 2 },
    { position: [5, 2.6, 12], color: [1, 0.55, 0.22], intensity: 26, distance: 7, decay: 2 },
    // Exterior (`design-exterior.md` §3.4). The outside is now far brighter than the nave (the sun
    // is 9), so these are trim: a warm pool on the portal, the rose glowing outward, the two upper
    // lancets read as lit from the close, indigo shade under each gallery so the gilding has
    // something to catch, and the wing's east front.
    // Portal pool 26 -> 16 (`l3/brightness.md`): the lamp stands 1.0 m in front of the tympanum, so
    // its hotspot is the one *white* patch left in the west-approach frame (0.028 % of the frame at
    // luminance >= 253, 0.069 % at a channel >= 253). 16 still lights the recess and the door
    // surround now that ambient is 1.86x; the glow stays, the 255 does not.
    { position: [0, 4.6, 20.2], color: [1, 0.72, 0.4], intensity: 16, distance: 9, decay: 2 },
    { position: [0, 23.0, 18.2], color: [1, 0.55, 0.6], intensity: 40, distance: 5, decay: 2 },
    { position: [-3.6, 16.6, 19.0], color: [0.7, 0.8, 1], intensity: 18, distance: 3.5, decay: 2 },
    { position: [3.6, 16.6, 19.0], color: [0.7, 0.8, 1], intensity: 18, distance: 3.5, decay: 2 },
    { position: [-9.5, 24.5, -6], color: [0.55, 0.62, 1], intensity: 90, distance: 16, decay: 2 },
    { position: [9.5, 24.5, -6], color: [0.55, 0.62, 1], intensity: 90, distance: 16, decay: 2 },
    { position: [52.5, 17.0, -3], color: [1, 0.6, 0.5], intensity: 30, distance: 8, decay: 2 },
    // The close itself: the building throws the whole precinct into shadow and the blue ambient
    // turns bone stone violet. Four broad warm pools (no shadow casting) keep the ring legible.
    // The two north pools sit at z +12, not +19: 6 m from the precinct wall their hotspot landed
    // ON the wall and clipped (0.1695% of the frame at 255 in `frames-polish/after-wide`). Moving
    // them 7 m into the close takes that to 0.0297% with no pixel at 255 and a 0.7% darker mean.
    // 150 -> 60 (`l3/brightness.md`): measured on a ground-level close frame, these four were the
    // *entire* residual clip — with them off that frame reads 0.08 % at a channel >= 253 and max
    // 241.6, with them at 150 it is 22.6 % / 255. The ring no longer needs 150 to be legible
    // (ambient is x1.86 now), so they go back to being what the comment above says they are: a warm
    // accent on the pavement, not the light that renders it.
    { position: [-19, 3.2, 12], color: [1, 0.72, 0.42], intensity: 40, distance: 34, decay: 2 },
    { position: [19, 3.2, 12], color: [1, 0.72, 0.42], intensity: 40, distance: 34, decay: 2 },
    { position: [-19, 3.2, -32], color: [1, 0.72, 0.42], intensity: 40, distance: 34, decay: 2 },
    { position: [36, 3.2, -24], color: [1, 0.72, 0.42], intensity: 40, distance: 34, decay: 2 },
    // Flank fills at walk height: the buttress and parapet faces that face away from the sun were
    // reading as near-black bone. Warm, wide, no shadow casting.
    { position: [-10.5, 12.5, 6], color: [1, 0.78, 0.5], intensity: 60, distance: 20, decay: 2 },
    { position: [-10.5, 12.5, -18], color: [1, 0.78, 0.5], intensity: 60, distance: 20, decay: 2 },
    { position: [10.5, 12.5, 6], color: [1, 0.78, 0.5], intensity: 60, distance: 20, decay: 2 },
    { position: [10.5, 12.5, -18], color: [1, 0.78, 0.5], intensity: 60, distance: 20, decay: 2 },
    // Upper flank fills at gallery height: the clad and the shelf soffits at y 22-27 read as one
    // flat violet band in every long shot (author's leftover #3). Two more lamps, 24 of 32.
    // They sit at z +9, not z -6: the two existing cold gallery shades are at (∓9.5, 24.5, -6)
    // with intensity 90 / distance 16, and stacking a second lamp 0.5 m below them made one
    // 160-intensity composite at the wall (`geo-audit.md` N6). 15 m apart, no surface sees both.
    { position: [-9.5, 24, 9], color: [1, 0.8, 0.56], intensity: 70, distance: 20, decay: 2 },
    { position: [9.5, 24, 9], color: [1, 0.8, 0.56], intensity: 70, distance: 20, decay: 2 },
  ],
}
const world = {
  gravity: [0, -60, 0],
  ...lighting,
  // Camera exposure (eye adaptation). Measured with `test-results/exposure/meter.mjs` against this
  // light set: the nave meters 0.42-1.09, the aisles 0.57-0.73, the close and the gallery decks
  // 3.9-6.5 (the four close lamps alone push a few spots past 50). `referenceLuminance` 4.2 puts an
  // ordinary exterior frame at ~1.0, i.e. on the authored look, and sends the interior to the top of
  // the range.
  //
  // The curve is `aces`, not `linear`, on measured evidence: with a purely linear curve the nave's
  // amber pools sit at 255 before any lift, so more exposure buys white patches, not contrast
  // (first pass: interior mean 88, std 24, 1.11 % channel clipping). ACES rolls the highlights off,
  // so the interior can go to 2.6 - interior mean 124, std 33, p95-p5 spread 104, clipping 0.21 % -
  // while the exterior, which meters at ~1.0, comes out at mean 161 with *zero* clipping instead of
  // 3.4 %. That is the whole reason for the ceiling being above 1: the filmic curve spends it on
  // range rather than on white.
  exposure: {
    referenceLuminance: 4.2,
    minExposure: 0.62,
    maxExposure: 2.6,
    adaptSeconds: 0.9,
    adaptToDarkSeconds: 2.6,
    coverDistance: 40,
    toneMapping: 'aces',
    // The player wakes on the nave floor: open from near-black instead of cutting to the room.
    wakeUp: { from: 0.06, seconds: 3.4 },
  },
  camera: { control: 'follow', mode: 'thirdPerson', target: 'runner', distance: 4.5, height: 2, targetVerticalAngle: 3, safeFollow: true },
  showFrameStats: false,
}
appendCarapace({ box })
appendWings({ box })
appendMoonwalk({ box })
// Bake non-interactive decoration into material- and location-based models.
// The transept shell is walkable, so its original box colliders are retained
// as local colliders on the merged entities.
const shell = /^carapace-transept-shell--?1-\d+-\d+$/
const sourceById = new Map(entities.map(entity => [entity.id, entity]))
const merged = await mergeStaticBoxes(entities, {
  select: entity => entity.colliderEnabled === false || shell.test(entity.id),
})
const mergedById = new Map(merged.entities.map(entity => [entity.id, entity]))
for (const batch of merged.batches) {
  const sources = batch.sourceIds.map(id => sourceById.get(id))
  if (!sources.some(entity => shell.test(entity.id))) continue
  if (!sources.every(entity => shell.test(entity.id))) throw new Error('Mixed shell collision batch')
  const parent = mergedById.get(batch.entityId)
  parent.colliderEnabled = true
  parent.compoundBoxes = sources.map(entity => ({
    position: entity.position.map((value, axis) => value - parent.position[axis]),
    ...(entity.rotation ? { rotation: entity.rotation } : {}),
    width: entity.shape.width,
    height: entity.shape.height,
    depth: entity.shape.depth,
  }))
}
const worldDir = 'public/exampleWorlds/sky_steps'
for (const name of readdirSync(worldDir + '/assets')) {
  if (/^sky-steps-merged-[0-9a-f]{16}\.glb$/.test(name) && !merged.files.has('assets/' + name)) {
    unlinkSync(worldDir + '/assets/' + name)
  }
}
for (const [path, data] of merged.files) writeFileSync(worldDir + '/' + path, data)
Object.assign(assets, merged.assets)
writeFileSync(worldDir + '/world.json', JSON.stringify({ version: '1.0', world, assets, entities: merged.entities }, null, 2) + '\n')
console.log(`Sky Steps: ${entities.length} → ${merged.entities.length} entities, ${merged.files.size} models`)
