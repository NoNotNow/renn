// The paired flight walls of the transept. Broad, swept spars carry a stepped
// walk. The outer vanes peel away from the spar to leave daylight between them.
export function appendWings({ box }) {
  const ink = [0.022, 0.035, 0.12], blue = [0.045, 0.075, 0.22]
  const red = [0.52, 0.035, 0.025], gold = [0.72, 0.37, 0.075]
  const ivory = [0.91, 0.83, 0.68]
  const gilt = { colliderEnabled: false, roughness: 0.3, metalness: 0.55 }
  const mix = (a, b, t) => a + (b - a) * t

  // A succession of overlapping, pitched stones follows a curve in elevation.
  // The changing breadth and lateral offset give each vane a tapered plan.
  function spar(id, point, count, colour, thickness, breadth, threadSide) {
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count
      const [x0, y0, z0] = point(i / count)
      const [x1, y1, z1] = point((i + 1) / count)
      const x = (x0 + x1) / 2, y = (y0 + y1) / 2, z = (z0 + z1) / 2
      const h = thickness(t), w = breadth(t)
      const length = Math.hypot(x1 - x0, y1 - y0) + 0.19
      const rotation = [0, 0, Math.atan2(y1 - y0, x1 - x0)]
      box(id + '-stone-' + i, [x, y, z], length, h, w, colour, { rotation })
      if (threadSide) {
        box(id + '-vein-' + i, [x, y, z + threadSide * (w / 2 + 0.015)],
          length * 0.96, Math.min(0.10, h * 0.23), 0.035, gold, { ...gilt, rotation })
      }
    }
  }

  for (const side of [-1, 1]) {
    const wall = side > 0 ? 11.2 : -17.2
    const zAt = d => wall + side * d
    // The accessible central spar rises from the plaza at x=54 to x=22.
    // Each tread rises 0.365 m, within the character's walk-up height.
    const steps = 44, run = 32 / (steps - 1), rise = 16.06 / steps
    for (let i = 0; i < steps; i++) {
      const t = i / (steps - 1), x = 54 - 32 * t
      const z = zAt(mix(4.8, 1.6, t)), top = rise * (i + 1)
      const width = mix(1.6, 2.0, t)
      box('wing-walk-' + side + '-' + i, [x, top - 0.18, z],
        run + 0.035, 0.36, width, i % 4 === 0 ? ivory : blue)
      box('wing-walk-seam-' + side + '-' + i, [x, top - 0.17, z + side * (width / 2 + 0.013)],
        run * 0.92, 0.09, 0.025, gold, gilt)
    }
    const walkSpar = t => [
      mix(54.4, 21.7, t), mix(rise / 2 - 0.5, 15.55, t),
      zAt(mix(4.84, 1.57, t)),
    ]
    spar('wing-spine-' + side, walkSpar, 12, red, () => 0.72, t => mix(1.45, 1.85, t), side)

    // Turn onto the roof over its parapet. The middle tread straddles the
    // coping; the remaining steps descend onto the roof deck.
    const turn = [[1.0, 16.42], [0.2, 16.78], [-0.6, 17.14],
      [-1.4, 17.50], [-2.2, 17.14], [-3.0, 16.78], [-3.8, 16.42]]
    for (const [i, [offset, top]] of turn.entries()) {
      box('wing-roof-turn-' + side + '-' + i, [22, top - 0.24, zAt(offset)],
        1.95, 0.48, 0.83, i === 3 ? ivory : blue)
    }

    // Three flight feathers sweep out beyond the walking spar. Their tips
    // lift and separate, making the wall's silhouette read as a wing.
    for (let vane = 0; vane < 3; vane++) {
      const rootX = 18.1 + vane * 1.3, tipX = 49.5 + vane * 2.25
      const point = t => [
        mix(rootX, tipX, t),
        mix(14.8 - vane * 1.6, 14.0 + vane * 2.5, t)
          - (4.7 + vane * 0.6) * Math.sin(Math.PI * t) + (5.0 + vane) * t ** 5,
        zAt(mix(0.7, 7.0 + vane * 1.85, t) + 2.8 * Math.sin(Math.PI * t)),
      ]
      spar('wing-vane-' + side + '-' + vane, point, 24,
        vane === 1 ? blue : red,
        t => mix(1.25, 0.16, t) + 2.7 * Math.sin(Math.PI * t) ** 0.7,
        t => mix(1.65, 0.24, t) + 1.25 * Math.sin(Math.PI * t), side)

      // The outer two fins have a staircase on the crown. Each tread is
      // seated in the spar and rises less than the explorer's climb height.
      if (vane > 0) {
        const topAt = t => point(t)[1] +
          (mix(1.25, 0.16, t) + 2.7 * Math.sin(Math.PI * t) ** 0.7) / 2 + 0.13
        const start = 0.46, first = topAt(start), last = topAt(1)
        const n = Math.ceil((last - first) / 0.58)
        let previous = start
        for (let k = 1; k <= n; k++) {
          const top = mix(first, last, k / n)
          let lo = previous, hi = 1
          for (let q = 0; q < 24; q++) {
            const mid = (lo + hi) / 2
            if (topAt(mid) < top) lo = mid
            else hi = mid
          }
          const end = (lo + hi) / 2, a = point(previous), b = point(end)
          const x = (a[0] + b[0]) / 2, z = (a[2] + b[2]) / 2
          box('wing-flight-tread-' + side + '-' + vane + '-' + k,
            [x, top - 0.39, z], b[0] - a[0] + 0.055, 0.78,
            Math.max(0.82, Math.abs(b[2] - a[2]) + 0.70), k % 4 === 0 ? ivory : blue)
          previous = end
        }
        // A short crosswalk leads from the main wing stair to each fin.
        const t = 0.46, dest = point(t), x = dest[0]
        const wt = (54 - x) / 32
        const fromZ = zAt(mix(4.8, 1.6, wt)), fromY = 16.06 * wt
        const toY = topAt(t)
        const count = Math.ceil(Math.abs(dest[2] - fromZ) / 0.65)
        for (let k = 1; k <= count; k++) {
          const u = k / count, top = mix(fromY, toY, u)
          box('wing-flight-link-' + side + '-' + vane + '-' + k,
            [x, top - 0.32, mix(fromZ, dest[2], u)], 0.95, 0.64,
            Math.abs(dest[2] - fromZ) / count + 0.06, k % 3 === 0 ? ivory : ink)
        }
      }
    }

    // Raking supports spring from the plaza to the central spar.
    for (const [i, x] of [29, 37, 45].entries()) {
      const t = (54 - x) / 32
      const top = 16.06 * t - 0.65
      const z = zAt(mix(4.8, 1.6, t))
      const point = u => [
        mix(x - 5.3, x, u), mix(0.55, top, u) - 0.8 * Math.sin(Math.PI * u),
        mix(zAt(0.55), z, u),
      ]
      spar('wing-rake-' + side + '-' + i, point, 5, ink,
        u => mix(1.15, 0.60, u), u => mix(1.6, 0.95, u), side)
      box('wing-rake-foot-' + side + '-' + i, [x - 5.3, 0.25, zAt(0.55)],
        1.9, 0.5, 2.0, ivory)
    }
  }

  // Three broad flying sails clasp the nave above the west aisle. Their
  // fanning ends land below the wall walk, keeping its walking surface clear.
  for (const [i, z] of [13.7, 5, -1].entries()) {
    const height = t => mix(12.2, 26.0, t) + 3.9 * Math.sin(Math.PI * t)
    const spread = t => Math.min(i === 0 ? 1.15 : 2.85, (2.5 + 2.6 * Math.sin(Math.PI * t)) * (1 - t) ** 0.7)
    spar('west-flight-sail-' + i, t => [mix(-18.0, -6.8, t), height(t), z], 14,
      ink, t => 0.48 + 1.05 * Math.sin(Math.PI * t),
      t => Math.max(0.45, 2 * spread(t)), 0)
    for (const branch of [-1, 1]) {
      const point = t => [
        mix(-18.0, -6.8, t),
        height(t),
        z + branch * spread(t),
      ]
      spar('west-flight-rib-' + i + '-' + branch, point, 14,
        branch > 0 ? red : blue, t => mix(0.55, 1.0, t),
        t => mix(0.5, 1.05, t), branch)
      const heel = t => [mix(-18.0, -15.8, t), mix(12.2, 9.0, t),
        z + branch * (i === 0 && branch > 0 ? 1.65 : 2.5)]
      spar('west-flight-heel-' + i + '-' + branch, heel, 3,
        ink, () => 0.65, () => 0.70, branch)
    }
  }
}
