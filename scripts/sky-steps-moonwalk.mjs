// The outer Moon Vow route springs from the ridge and winds around the east
// roof slope. Its last platform is a small observatory beneath the paired moons.
export function appendMoonwalk({ box }) {
  const teal = [0.035, 0.06, 0.16], blue = [0.035, 0.045, 0.13]
  const crimson = [0.39, 0.025, 0.018], gold = [0.72, 0.37, 0.075]
  const pearl = [0.76, 0.94, 1], dark = [0.025, 0.075, 0.12]
  const gilt = { roughness: 0.28, metalness: 0.6, colliderEnabled: false }
  const inlay = { colliderEnabled: false, roughness: 0.55 }
  // [x, z, width, depth, top]. The narrow fourth stone is a balance
  // landing. The two changes of direction keep the ridge visible on return.
  const stones = [
    [2.3, 2, 2.2, 2.4, 30.2],
    [4.65, 0, 1.45, 1.7, 31.5],
    [6.8, -2, 1.6, 1.6, 32.8],
    [7.3, -4.8, 0.9, 2.2, 33.4],
    [6.2, -7.65, 1.4, 1.7, 34.7],
    [3.8, -9.8, 1.7, 1.7, 36],
    [1.5, -11.2, 1.8, 1.7, 37.3],
    [0.2, -13.6, 2.4, 2, 38.6],
    [0, -17.5, 5, 4.5, 39.2],
  ]
  for (const [i, [x, z, w, d, top]] of stones.entries()) {
    const id = 'moonwalk-stone-' + i
    // A solid cap and a stepped corbel carry each stone to the roof.
    box(id, [x, top - 0.18, z], w, 0.36, d, teal, { roughness: 0.72 })
    box(id + '-corbel', [x, top - 0.51, z], w * 0.79, 0.32, d * 0.79, blue)
    const foot = 27.1, head = top - 0.67
    // Keep the original ridge walk clear. Outboard posts sit on the roof
    // slopes, with short crossheads carrying the landings above the ridge.
    const posts = i === stones.length - 1
      ? [[-1.85, z - 1.45], [-1.85, z + 1.45], [1.85, z - 1.45], [1.85, z + 1.45]]
      : [[x < 2.2 ? 2.05 : Math.min(x, 6.1), z]]
    for (const [k, [px, pz]] of posts.entries()) {
      box(id + '-pier-' + k, [px, (foot + head) / 2, pz],
        i === stones.length - 1 ? 0.72 : 0.56, head - foot, 0.56, dark)
      box(id + '-collar-' + k, [px, head - 0.65, pz], 0.7, 0.16, 0.7, gold, gilt)
      // Narrow ribs and the forked capitals catch the sun below each tread.
      box(id + '-rib-' + k, [px, (foot + head) / 2, pz + 0.285],
        0.075, head - foot - 0.2, 0.035, gold, gilt)
      for (const dir of [-1, 1]) {
        const run = Math.min(d * 0.29, 0.75), rise = 0.75
        box(id + '-capital-' + k + '-' + dir,
          [px, head - rise / 2, pz + dir * run / 2], 0.27, 0.26,
          Math.hypot(run, rise) + 0.12, blue,
          { rotation: [-dir * Math.atan2(rise, run), 0, 0] })
      }
    }
    if (i !== stones.length - 1) {
      const px = posts[0][0]
      if (Math.abs(px - x) > 0.15)
        box(id + '-crosshead', [(px + x) / 2, head - 0.16, z],
          Math.abs(px - x) + 0.56, 0.32, 0.56, blue)
    } else {
      for (const pz of [z - 1.45, z + 1.45])
        box(id + '-crosshead-' + pz, [x, head - 0.15, pz], 4.4, 0.3, 0.7, blue)
    }
    // Gold seams sit flush on the cap's sides, clear of the landing surface.
    for (const side of [-1, 1]) {
      box(id + '-edge-x-' + side, [x + side * (w / 2 + 0.012), top - 0.10, z],
        0.025, 0.12, d * 0.96, gold, gilt)
      box(id + '-edge-z-' + side, [x, top - 0.10, z + side * (d / 2 + 0.012)],
        w * 0.96, 0.12, 0.025, gold, gilt)
    }
    // A flush diamond marks the middle of each landing.
    const size = Math.min(w, d) * 0.24
    box(id + '-seed-mark', [x, top + 0.006, z], size, 0.012, size, crimson,
      { ...inlay, rotation: [0, Math.PI / 4, 0] })
  }

  // The shrine's broad red fins shelter a single woven cocoon. Their gold
  // veins follow the curved rays, with all ornament clear of the landing.
  const z = -19.35, base = 39.35
  const stroke = (id, x0, y0, x1, y1, depth, width, colour, thickness = 0.08, solid = false) => {
    box(id, [(x0 + x1) / 2, (y0 + y1) / 2, depth],
      Math.hypot(x1 - x0, y1 - y0) + 0.035, width, thickness, colour,
      { ...inlay, colliderEnabled: solid, rotation: [0, 0, Math.atan2(y1 - y0, x1 - x0)] })
  }
  for (const side of [-1, 1]) {
    for (let ray = 0; ray < 4; ray++) {
      const t = ray / 3
      const point = u => [
        side * ((1 - u) ** 2 * 0.48 + 2 * (1 - u) * u * (7.1 + 1.5 * t) + u * u * (0.48 + 1.5 * t)),
        base + u * (7.1 - 2.8 * t),
      ]
      for (let n = 0; n < 16; n++) {
        const [x0, y0] = point(n / 16), [x1, y1] = point((n + 1) / 16)
        stroke('cocoon-fin-' + side + '-' + ray + '-' + n, x0, y0, x1, y1, z,
          0.46 - 0.055 * ray, crimson, 0.30, true)
        stroke('cocoon-fin-thread-' + side + '-' + ray + '-' + n, x0, y0, x1, y1, z + 0.17,
          0.055, gold, 0.035)
      }
    }
  }
  // Faceted core and crossed strands form an open gold weave around it.
  for (let n = 0; n < 13; n++) {
    const t = (n + 0.5) / 13, w = 0.16 + 1.28 * Math.sin(Math.PI * t)
    box('moonwalk-cocoon-core-' + n, [0, 41.48 + n * 0.21, z], w, 0.21, 0.48,
      [0.16, 0.055, 0.022], { roughness: 0.8 })
  }
  for (const side of [-1, 1]) {
    for (let n = 0; n < 12; n++) {
      const p = t => [side * 0.80 * Math.sin(Math.PI * t), 41.35 + t * 2.8]
      const [x0, y0] = p(n / 12), [x1, y1] = p((n + 1) / 12)
      stroke('cocoon-rim-' + side + '-' + n, x0, y0, x1, y1, z + 0.27, 0.10, gold)
    }
    for (let n = -2; n <= 2; n++) {
      const y = 42.75 + n * 0.36
      stroke('cocoon-weft-' + side + '-' + n, -side * 0.57, y - 0.29,
        side * 0.57, y + 0.29, z + 0.29, 0.05, gold)
    }
  }
}
