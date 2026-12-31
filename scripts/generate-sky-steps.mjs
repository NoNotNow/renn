import { writeFileSync } from 'node:fs'

// Sky Steps is a closed basilica. A tall, narrow nave (x -6.5..6.5, 26 m to the ridge)
// runs between two arcades; lower aisles (ceiling 13.2) flank it and carry the parkour
// galleries, and a lower east transept (x 15..49, z -16..10) holds the side route. The
// five-stage ascent climbs the west aisle and ends on the high tribune over the chancel.
const entities = [{ id: 'runner', name: 'Sky Steps', characterRef: 'explorer-traversal', position: [0, 0.95, 4], rotation: [0, 0, 0] }]
const limestone = [0.85, 0.73, 0.56], amber = [1, 0.62, 0.12], teal = [0.1, 0.42, 0.43]
const clay = [0.69, 0.32, 0.2], slate = [0.17, 0.26, 0.32]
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
  ashlar_wall: { type: 'texture', path: 'assets/ashlar_wall.png' },
  nave_floor: { type: 'texture', path: 'assets/nave_floor.png' },
  vault_ceiling: { type: 'texture', path: 'assets/vault_ceiling.png' },
  stained_glass: { type: 'texture', path: 'assets/stained_glass.png' },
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
const vaultStone = (width, depth) => ({ color: [1, 1, 1], roughness: 0.92, map: 'vault_ceiling',
  mapRepeat: tiles(width, depth, VAULT_TILE) })

/**
 * Base material is flat colour; `options.material` is MERGED into it rather than replacing it, so a
 * caller can add a `map`/`mapRepeat` (or tint/roughen a single surface) without having to restate
 * colour and roughness. Caller keys win, which is what lets `wallStone()` etc. set a tint.
 */
function box(id, position, width, height, depth, color, options = {}) {
  const { material, ...rest } = options
  entities.push({ id, bodyType: 'static', position, shape: { type: 'box', width, height, depth },
    material: { color, roughness: 0.85, ...material }, ...rest })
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
function wall(id, axis, center, length, thickness, y0, y1, slots, band, slotWidth) {
  const [low, high] = band
  const [cx, cz] = center
  const axisCenter = axis === 'z' ? cz : cx
  const baseH = low - y0, headH = y1 - high, bandH = high - low
  const bar = (name, offset, width, y, h, colour, options) => {
    const p = axis === 'z' ? [cx, y, cz + offset] : [cx + offset, y, cz]
    box(id + '-' + name, p, axis === 'z' ? thickness : width, h, axis === 'z' ? width : thickness, colour, options)
  }
  bar('base', 0, length, (y0 + low) / 2, baseH, limestone, { material: wallStone(length, baseH) })
  bar('head', 0, length, (y1 + high) / 2, headH, limestone, { material: wallStone(length, headH) })
  const local = slots.map(s => s - axisCenter).sort((a, b) => a - b)
  let cursor = -length / 2
  local.forEach((slot, index) => {
    const start = slot - slotWidth / 2
    const pierW = start - cursor
    if (pierW > 0.01) bar('pier-' + index, (cursor + start) / 2, pierW, (low + high) / 2, bandH, limestone, { material: wallStone(pierW, bandH) })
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

// --- Floor and outer shell ------------------------------------------------------------
box('nave-floor', [0, -0.5, -7.5], 30, 1, 51, limestone, { material: floorStone(30, 51) })
box('transept-floor', [32, -0.5, -3], 34, 1, 26, limestone, { material: floorStone(34, 26) })
wall('wall-west-lower', 'z', [-15.6, -7.5], 51, 1.2, 0, AISLE_TOP, [14, 9, 4, -1, -6, -11, -16, -21], [5, 10.5], 1.8)
wall('wall-west-upper', 'z', [-15.6, -29], 8, 1.2, AISLE_TOP, RIDGE, [-29], [15, 20], 2)
wall('wall-entrance-aisle-w', 'x', [-10.75, 18.6], 8.5, 1.2, 0, AISLE_TOP, [-10.75], [5, 10.5], 1.8)
wall('wall-entrance-aisle-e', 'x', [10.75, 18.6], 8.5, 1.2, 0, AISLE_TOP, [10.75], [5, 10.5], 1.8)
wall('wall-entrance-nave', 'x', [0, 18.6], 13, 1.2, 0, RIDGE, [-3.6, 3.6], [13.6, 19.6], 2.2)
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
    box('arcade-column-' + side + '-' + z, [side * HALF_NAVE, ARCADE_TOP / 2, z], 0.55, ARCADE_TOP, 0.55, clay)
    box('arcade-capital-' + side + '-' + z, [side * HALF_NAVE, ARCADE_TOP - 0.2, z], 0.95, 0.4, 0.95, amber)
    box('arcade-base-' + side + '-' + z, [side * HALF_NAVE, 0.25, z], 0.85, 0.5, 0.85, slate)
  }
  for (let i = 0; i < columns.length - 1; i++) {
    arch('arcade-arch-' + side + '-' + i, 'yz', side * HALF_NAVE, columns[i], columns[i + 1], 6.6, ARCADE_TOP - 0.15, 0.45, limestone)
    box('arcade-keystone-' + side + '-' + i, [side * HALF_NAVE, ARCADE_TOP - 0.15, (columns[i] + columns[i + 1]) / 2], 0.65, 0.5, 0.5, slate)
  }
  // Triforium band above the capitals, with the tribune opening cut out at the choir.
  box('triforium-' + side, [side * HALF_NAVE, (ARCADE_TOP + AISLE_TOP) / 2, -5.5], 0.5, AISLE_TOP - ARCADE_TOP, 47, limestone,
    { material: wallStone(47, AISLE_TOP - ARCADE_TOP) })
  for (let z = 16; z > -28; z -= 4) {
    box('triforium-blind-arch-' + side + '-' + z, [side * HALF_NAVE, 11.3, z], 0.62, 2.4, 1.8, slate, detail)
  }
  // Clerestory: tall lancets that show the bright sky above the aisle roofs.
  wall('clerestory-' + side, 'z', [side * HALF_NAVE, -7.5], 51, 0.6, AISLE_TOP, SPRING,
    [12, 4, -4, -12, -20, -28], [13.8, 19.6], 1.8)
  for (const z of [12, 4, -4, -12, -20, -28]) {
    box('clerestory-mullion-' + side + '-' + z, [side * HALF_NAVE, 16.7, z], 0.75, 5.8, 0.16, slate, detail)
  }
}
// --- Stained glass ----------------------------------------------------------------
// The clerestory lancets and the rose are real openings. Each gets a thin glass pane set in
// the opening: no collider (`colliderEnabled: false`), so the parkour route and every collision
// volume are exactly as they were, and the pane sits 12-20 m above the climb. Opacity < 1 keeps
// the sky behind the pane contributing, which is what makes a 0.15-linear-albedo scan read as
// luminous glass in a dim interior without an emissive slot.
const glass = (repeat) => ({ color: [1, 1, 1], roughness: 0.25, map: 'stained_glass',
  mapRepeat: repeat, opacity: 0.8 })
for (const side of [-1, 1]) {
  for (const z of [12, 4, -4, -12, -20, -28]) {
    box('clerestory-glass-' + side + '-' + z, [side * HALF_NAVE, 16.7, z], 0.08, 5.8, 1.8, [1, 1, 1],
      { colliderEnabled: false, material: glass([1, 3, 0]) })
  }
}
// Choir rose window: a real opening in the chancel wall, masked to a circle by slate
// plates and crossed by amber tracery, so the light through it is the brightest surface.
box('rose-glass', [0, 16.6, -33.75], 6.2, 6.2, 0.08, [1, 1, 1],
  { colliderEnabled: false, material: glass([2, 2, 0]) })
for (let i = 0; i < 16; i++) {
  const angle = i * Math.PI / 8 + Math.PI / 16
  box('rose-mask-' + i, [Math.cos(angle) * 3.72, 16.6 + Math.sin(angle) * 3.72, -33.45],
    1.55, 1.45, 0.3, slate, { colliderEnabled: false, rotation: [0, 0, angle] })
}
for (let i = 0; i < 8; i++) {
  box('rose-tracery-' + i, [0, 16.6, -33.3], 0.2, 5.9, 0.22, amber, { colliderEnabled: false, rotation: [0, 0, i * Math.PI / 8] })
}
for (let i = 0; i < 12; i++) {
  const angle = i * Math.PI / 6 + Math.PI / 12
  box('rose-ring-' + i, [Math.cos(angle) * 2.95, 16.6 + Math.sin(angle) * 2.95, -33.3],
    0.95, 0.5, 0.3, limestone, { colliderEnabled: false, rotation: [0, 0, angle] })
}
// --- Nave floor: processional inlay and two banks of pews ------------------------------
for (const z of [14, 8, 2, -4, -10, -16, -22, -28]) {
  box('floor-inlay-' + z, [0, 0.01, z], 5.2, 0.02, 0.5, teal, detail)
}
box('floor-carpet', [0, 0.008, -5], 2.2, 0.016, 46, clay, detail)
for (let i = 0; i < 6; i++) {
  const z = 8 - i * 3.2
  for (const side of [-1, 1]) {
    box('pew-seat-' + side + '-' + i, [side * 4.6, 0.24, z], 3.2, 0.48, 0.8, clay)
    box('pew-back-' + side + '-' + i, [side * 4.6, 0.62, z - 0.5], 3.2, 0.28, 0.14, clay)
  }
}
// --- Chancel: raised altar platform at the far end ------------------------------------
box('chancel-step-1', [0, 0.15, -29.7], 14, 0.3, 1, limestone)
box('chancel-step-2', [0, 0.3, -30.7], 14, 0.6, 1, limestone)
box('chancel-step-3', [0, 0.45, -31.7], 14, 0.9, 1, limestone)
box('chancel-floor', [0, 0.45, -32.4], 14, 0.9, 1.4, clay)
box('altar', [0, 1.4, -32.3], 2.8, 1, 1, limestone, { material: wallStone(2.8, 1) })
box('altar-cloth', [0, 1.92, -32.3], 2.9, 0.06, 1.1, amber, detail)
for (const x of [-1.15, 1.15]) box('candle-' + x, [x, 2.1, -32.3], 0.1, 0.4, 0.1, amber)
// --- Main route: grip deck, gap, landing, ladder, lookout, staircase -------------------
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
// --- West ascent, stage 1: running staircase (floor -> 3.0), hugging the west wall ----
for (let i = 0; i < 12; i++) {
  const top = (i + 1) * 0.25
  box('west-step-' + i, [-13, top / 2, 6 - (i + 0.5) * 0.5], 4, top, 0.5, i % 2 ? limestone : teal)
}
walkway('west-landing', -15, -2, 4, 4, 3, clay)
box('west-landing-pier', [-11.4, 1.3, -3.6], 0.5, 2.6, 0.5, clay)
// Stage 2: sensor ladder 3.0 -> 6.0, exiting onto the west gallery.
box('west-ladder', [-13, 4.5, -3.8], 1.15, 3, 0.12, amber, { colliderSensor: true, ladder: true, visible: false })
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
platform('high-tribune', -5, -31, 16, 4, 11.6, clay)
for (const x of [-12.6, -8.2, -3.8, 0.6, 2.4]) box('tribune-corbel-' + x, [x, 11.2, -31], 0.6, 0.6, 0.6, limestone, detail)
for (const x of [0.4, 1.3, 2.2]) box('tribune-baluster-' + x, [x, 12.1, -29.2], 0.16, 1, 0.16, limestone, detail)
box('tribune-rail', [1.3, 12.6, -29.2], 2.4, 0.14, 0.2, amber, detail)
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
// --- Lighting -------------------------------------------------------------------------
// A closed basilica needs its own light; the world-level `pointLights` / `spotLights` lists are the
// engine's only way to add real lamps (see agent-context/feature-world-update-reload.md). One warm
// lamp over the altar, two cool "daylight" pools down the nave, one over the west ascent galleries
// and one in the east transept. All are static, all cast no shadows, and every `distance` is finite
// (9-16 m).
//
// What the numbers actually do (measured against this world, script + frames in
// `.orchestrate/20261231-0100-explorer-parkour/l3/textures-integration.md` §lights):
//  - A finite `distance` is a falloff window, not a wall. Each reach sphere contains 12-353 entity
//    boxes, and nothing stops a lamp at a wall face: the nave points at y = 10 sit under the
//    triforium band and spill onto the aisle side of walls up to 16 m away, which reads as room
//    spill rather than as a second lamp.
//  - Near a surface a lamp is brighter than the sun. At its nearest surface each lamp delivers
//    4.2-5.5 (nave / aisle points), 2.5 in-cone for the altar spot, 0.8 for the transept point,
//    against the sun's `directionalLight` 3.2. The sun is still the brightest thing in every frame
//    because the lamps hang in mid-air and lose it to 1/d^2 before they reach a surface.
//  - The renderer runs `NoToneMapping`, so radiance clips at 1.0 per channel rather than rolling
//    off. The altar spot's worst in-cone bound is the amber altar cloth at ~1.26 linear before
//    N.L, i.e. a clipped cloth is possible in principle; no frame shows it (peak channel 242/255
//    in `07-choir-altar.png`). Values below are kept as measured - see the report before changing.
const lighting = {
  spotLights: [
    // Warm altar lamp in the choir, hung clear of the high tribune (slab at 11.2, z -33..-29) so
    // the cone lands on the altar, the chancel floor and the chancel wall below the rose (the cone
    // axis is 45 deg down with a 0.5 rad half-angle: 16-74 deg below horizontal). In-cone irradiance
    // tops out at 2.51 on the altar cloth 6.3 m away; the tribune underside 4.1 m above the lamp is
    // outside the cone, which is why the lamp can hang that close to it.
    { position: [0, 7.2, -28.2], target: [0, 1.9, -32.3], color: [1, 0.76, 0.45],
      intensity: 110, distance: 14, angle: 0.5, penumbra: 0.55, decay: 2 },
  ],
  pointLights: [
    // Clerestory daylight pooling on the nave floor, north and south half. Reach 16 from y = 10
    // does pass the vault springing (21) and touches the ridge (26): the ribbed ceiling is the
    // darkest surface because the vault map's albedo is 0.09 linear, not because it is unlit.
    { position: [0, 10, 8], color: [0.7, 0.82, 1], intensity: 170, distance: 16, decay: 2 },
    { position: [0, 10, -8], color: [0.7, 0.82, 1], intensity: 170, distance: 16, decay: 2 },
    // Aisle pools from the tall aisle windows (band 5-10.5): one over the west ascent galleries,
    // one in the east transept over the side route. Low intensity, but small apertures: the west
    // lamp's nearest surface (a gallery lip 2 m away) gets 5.49, the brightest local irradiance in
    // the level, so it reads as a bright lip and a soft wall wash rather than as a dim fill.
    { position: [-11.5, 8.5, -16], color: [0.66, 0.79, 1], intensity: 22, distance: 9, decay: 2 },
    { position: [31, 9, -3], color: [0.66, 0.79, 1], intensity: 34, distance: 12, decay: 2 },
  ],
}
const world = {
  gravity: [0, -60, 0], ambientLight: [0.44, 0.46, 0.52], skyColor: [0.86, 0.9, 0.95],
  directionalLight: { direction: [1, 2, 1], color: [1, 0.9, 0.74], intensity: 3.2 },
  ...lighting,
  camera: { control: 'follow', mode: 'thirdPerson', target: 'runner', distance: 4.5, height: 2, targetVerticalAngle: 3 },
}
writeFileSync('public/exampleWorlds/sky_steps/world.json', JSON.stringify({ version: '1.0', world, assets, entities }, null, 2) + '\n')
