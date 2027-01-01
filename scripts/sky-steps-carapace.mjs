// The sanctuary sits inside a ribbed, paired carapace. Solid cells form the
// convex shell and the entrance's rising flight. The thin gilded seams are inlay.
export function appendCarapace({ box }) {
  const ink = [0.026, 0.039, 0.12], red = [0.42, 0.028, 0.018]
  const ivory = [0.90, 0.82, 0.68], gold = [0.72, 0.37, 0.075]
  const inlay = { colliderEnabled: false, roughness: 0.8 }
  // Overlapping solid stones follow the section's curved line. Thin gold
  // veins are inset in the exposed face of each structural rib.
  const spar = (id, x0, y0, x1, y1, z, thickness, depth, colour, thread = false) => {
    const length = Math.hypot(x1 - x0, y1 - y0) + 0.075
    const rotation = [0, 0, Math.atan2(y1 - y0, x1 - x0)]
    const x = (x0 + x1) / 2, y = (y0 + y1) / 2
    box(id, [x, y, z], length, thickness, depth, colour, { rotation })
    if (thread) box(id + '-thread', [x, y, z + depth / 2 + 0.012],
      length * 0.97, 0.065, 0.028, gold, { ...inlay, rotation })
  }
  const tread = (side, i) => {
    const t = (i + 1) / 20
    return {
      x: side * (2.3 + 8.45 * t),
      z: 25.3 - 7.2 * t + 1.4 * Math.sin(Math.PI * t),
      y: 14.2 * t,
      angle: Math.atan2(7.2 - 1.4 * Math.PI * Math.cos(Math.PI * t), side * 8.45),
    }
  }
  for (const side of [-1, 1]) {
    const steps = Array.from({ length: 20 }, (_, i) => tread(side, i))
    // Two hollow, load-bearing wings swell out of the portal. Each broad
    // lamella arches from its inner foot to its outer foot and tapers forward.
    for (let j = 0; j < 11; j++) {
      const z = 19.35 + (j + 0.5) * 0.57, u = (z - 19.35) / 6.27
      const outer = 2.62 + 6.3 * Math.pow(1 - u, 0.68)
      const height = 0.65 + 11.6 * Math.pow(1 - u, 0.76)
      const point = t => {
        const x = 1.58 + (outer - 1.58) * t
        let y = 0.12 + height * Math.pow(Math.sin(Math.PI * t), 0.72)
        // Keep the walk up each wing free of projecting shell stones.
        for (const step of steps) {
          if (Math.abs(side * x - step.x) < 0.86 && Math.abs(z - step.z) < 1.05)
            y = Math.min(y, Math.max(0.12, step.y - 0.28))
        }
        return [side * x, y]
      }
      for (let k = 0; k < 18; k++) {
        const [x0, y0] = point(k / 18), [x1, y1] = point((k + 1) / 18)
        spar('carapace-shoulder-' + side + '-' + j + '-' + k, x0, y0, x1, y1,
          z, Math.min(1.0, 0.32 + height * 0.065), 0.59, j % 3 === 0 ? red : ink, j % 3 === 0)
      }
    }
    for (const [i, s] of steps.entries()) {
      // The deep haunch carries the tread to the ground. Its direction follows
      // the curved route, so the short edge is always in the direction of travel.
      const id = 'carapace-entry-step-' + side + '-' + i
      const rotation = [0, s.angle, 0]
      box(id, [s.x, (s.y - 0.12) / 2, s.z], 0.54, s.y - 0.12, 1.35,
        i % 4 === 0 ? red : ink, { rotation })
      box(id + '-tread', [s.x, s.y - 0.06, s.z], 0.55, 0.12, 1.39, ivory, { rotation })
      for (const edge of [-1, 1]) {
        const dx = Math.sin(s.angle) * edge * 0.61, dz = Math.cos(s.angle) * edge * 0.61
        box(id + '-thread-' + edge, [s.x + dx, s.y + 0.005, s.z + dz],
          0.52, 0.012, 0.045, gold, { ...inlay, rotation })
      }
    }
  }
  // The high front opens between two rising flight fans. Each fan is a
  // continuous stone web between load-bearing rays, swept back into the roof.
  const spar3 = (id, a, b, thickness, breadth, colour, thread = false) => {
    const d = b.map((v, k) => v - a[k]), h = Math.hypot(d[0], d[2])
    const rotation = [0, Math.atan2(-d[2], d[0]), Math.atan2(d[1], h)]
    const p = a.map((v, k) => (v + b[k]) / 2)
    const length = Math.hypot(...d) + 0.10
    box(id, p, length, thickness, breadth, colour, { rotation })
    if (thread) box(id + '-thread', [p[0], p[1], p[2] + breadth / 2 + 0.02],
      length * 0.94, 0.055, 0.035, gold, { ...inlay, rotation })
  }
  for (const side of [-1, 1]) {
    const ray = (r, t) => [
      side * (6.6 + (2.8 - 1.15 * r - 6.6) * t + (2.4 + 0.75 * r) * Math.sin(Math.PI * t)),
      17.4 + (16.1 - 2.45 * r) * t,
      18.65 + 1.05 * t - r * 1.4 * Math.sin(Math.PI * t),
    ]
    const divisions = 16, rays = 4
    for (let r = 0; r < rays; r++) {
      for (let j = 0; j < divisions; j++) {
        const t = (j + 0.5) / divisions
        spar3('carapace-front-ray-' + side + '-' + r + '-' + j,
          ray(r / (rays - 1), j / divisions), ray(r / (rays - 1), (j + 1) / divisions),
          0.25 + 0.55 * (1 - t), 0.24 + 0.62 * (1 - t), r % 2 ? red : ink, true)
      }
    }
    for (let r = 0; r < rays - 1; r++) {
      for (let j = 1; j < divisions - 1; j++) {
        const t = (j + 0.5) / divisions
        spar3('carapace-front-web-' + side + '-' + r + '-' + j,
          ray(r / (rays - 1), t), ray((r + 1) / (rays - 1), t),
          0.92, 0.42, r === 1 ? red : ink)
      }
    }
  }
  // Six solid steps rise from the ridge onto each high flight tip.
  // The treads follow the fan's front face and rest on its upper stonework.
  for (const side of [-1, 1]) {
    const angle = Math.atan2(-2.6, side * 2.8)
    for (let i = 0; i < 6; i++) {
      const t = (i + 1) / 6, x = side * 2.8 * t, z = 17.1 + 2.6 * t
      const top = 29.6 + 3.9 * t, bottom = 28.7
      box('carapace-tip-step-' + side + '-' + i, [x, (bottom + top - 0.10) / 2, z],
        0.57, top - 0.10 - bottom, 1.10, ink, { rotation: [0, angle, 0] })
      box('carapace-tip-tread-' + side + '-' + i, [x, top - 0.05, z],
        0.58, 0.10, 1.12, ivory, { rotation: [0, angle, 0] })
    }
  }
  // The eave turns around the front into a rising, swept side crest. The
  // notches at the old crossings preserve the walk from the galleries.
  for (const side of [-1, 1]) {
    for (const [z0, z1] of [[-7.1, 17.8], [-32.2, -25.2]]) {
      const curve = t => [
        side * (6.08 + 0.16 * Math.sin(Math.PI * t)),
        27.5 + 2.8 * Math.pow(Math.sin(Math.PI * t), 1.25),
        z0 + (z1 - z0) * t,
      ]
      for (let j = 0; j < Math.ceil((z1 - z0) / 0.9); j++) {
        const n = Math.ceil((z1 - z0) / 0.9), a = curve(j / n), b = curve((j + 1) / n)
        spar3('carapace-eave-' + side + '-' + z0 + '-' + j, a, b, 0.56, 0.78, red, false)
        const z = (a[2] + b[2]) / 2, top = (a[1] + b[1]) / 2
        box('carapace-eave-root-' + side + '-' + z0 + '-' + j,
          [side * 6.13, (27.2 + top) / 2 - 0.10, z], 0.36, top - 27.2 + 0.20,
          (z1 - z0) / n + 0.025, ink)
        box('carapace-eave-inlay-' + side + '-' + z0 + '-' + j,
          [side * 6.56, top + 0.01, z], 0.035, 0.075, (z1 - z0) / n + 0.03, gold, inlay)
      }
    }
  }
  // An arched canopy projects from the portal. Its soffit leaves the full
  // central doorway clear, and each rib is carried by the two shoulders.
  for (let j = 0; j < 7; j++) {
    const z = 19.35 + j * 0.54
    const t = j / 6, half = 1.86 - 0.12 * t, crown = 6.7 - 1.35 * t
    const point = (side, u) => [
      side * half * Math.cos(u * Math.PI / 2),
      4.25 + (crown - 4.25) * Math.sin(u * Math.PI / 2),
    ]
    for (const side of [-1, 1]) {
      for (let i = 0; i < 7; i++) {
        const [x0, y0] = point(side, i / 7), [x1, y1] = point(side, (i + 1) / 7)
        const angle = Math.atan2(y1 - y0, x1 - x0)
        const len = Math.hypot(x1 - x0, y1 - y0) + 0.10
        box('carapace-portal-rib-' + j + '-' + side + '-' + i,
          [(x0 + x1) / 2, (y0 + y1) / 2, z], len, 0.50, 0.56,
          j % 2 ? red : ink, { rotation: [0, 0, angle] })
        if (j === 6 || j === 0)
          box('carapace-portal-thread-' + j + '-' + side + '-' + i,
            [(x0 + x1) / 2, (y0 + y1) / 2, z + 0.285], len, 0.06, 0.035,
            gold, { ...inlay, rotation: [0, 0, angle] })
      }
    }
  }
  // Raised dorsal lobes follow the roof in pitched, overlapping courses.
  // Leave the ridge, window ladder and transverse roof crossings clear.
  for (const side of [-1, 1]) {
    for (const [z0, z1] of [[5.0, 17.6], [-32.2, -25.2]]) {
      const rows = Math.ceil((z1 - z0) / 1.2), dz = (z1 - z0) / rows
      for (let j = 0; j < rows; j++) {
        const z = z0 + (j + 0.5) * dz, u = (j + 0.5) / rows
        const rise = 2.05 * Math.pow(Math.sin(Math.PI * u), 0.72)
        const point = t => {
          const x = 1.36 + 4.9 * t
          const roof = 27.46 + (6.53 - x) * 1.84 / 6.53
          return [side * x, roof + 0.12 + rise * Math.pow(Math.sin(Math.PI * t), 1.1)]
        }
        for (let k = 0; k < 14; k++) {
          const [x0, y0] = point(k / 14), [x1, y1] = point((k + 1) / 14)
          spar('carapace-dorsal-' + side + '-' + z0 + '-' + j + '-' + k, x0, y0, x1, y1,
            z, 0.42, dz + 0.035, j % 4 === 0 ? red : ink, j % 4 === 0)
        }
        // Short stone piers tie the curved roof to the pitched deck.
        for (const t of [0.27, 0.5, 0.73]) {
          const [x, y] = point(t), roof = 27.46 + (6.53 - Math.abs(x)) * 1.84 / 6.53
          box('carapace-dorsal-pier-' + side + '-' + z0 + '-' + j + '-' + t,
            [x, (roof + y) / 2 - 0.13, z], 0.32, y - roof + 0.26, 0.45, ink)
        }
      }
    }
  }
  // The transept's paired silk chambers swell above the roof. The open channel
  // between them retains the original ridge walk and its east gable landing.
  // Shallow overlapping courses make the shell a continuous, walkable mass.
  for (const side of [-1, 1]) {
    const x0 = 24.5, x1 = 46.3, z0 = -3 + side * 1.65, z1 = -3 + side * 10.1
    const nx = 28, nz = 18, dx = (x1 - x0) / nx, dz = Math.abs(z1 - z0) / nz
    for (let i = 0; i < nx; i++) {
      const u = (i + 0.5) / nx, x = x0 + u * (x1 - x0)
      for (let j = 0; j < nz; j++) {
        const v = (j + 0.5) / nz, z = z0 + side * v * Math.abs(z1 - z0)
        // The old approach follows z=4 to x=30.3, then turns to the
        // ridge. Recess this lane into the shell with broad shoulders.
        const distance = Math.min(
          Math.hypot(Math.max(0, x - 30.3), z - 4),
          Math.hypot(x - 30.3, Math.max(-2 - z, 0, z - 4)))
        const clearance = Math.max(0, Math.min(1, (distance - 1.45) / 1.5))
        const fade = side > 0 ? clearance * clearance * (3 - 2 * clearance) : 1
        const height = 5.5 * Math.pow(Math.sin(Math.PI * u), 1.35)
          * Math.pow(Math.sin(Math.PI * v), 1.65) * fade
        const top = 16.06 + height
        const colour = i % 4 === 0 ? red : ink
        box('carapace-transept-shell-' + side + '-' + i + '-' + j,
          [x, (16.01 + top) / 2, z], dx + 0.014, top - 16.01, dz + 0.014, colour)
        if (i % 4 === 0)
          box('carapace-transept-thread-' + side + '-' + i + '-' + j,
            [x, top + 0.012, z], 0.065, 0.022, dz + 0.008, gold, inlay)
      }
    }
  }

}
