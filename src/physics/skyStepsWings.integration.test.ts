import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { WorldSimulator } from '@/test/helpers/worldSimulator'
import type { RennWorld } from '@/types/world'

function loadWorld(): RennWorld {
  return resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/sky_steps/world.json', 'utf8')))
}

async function startCourse(position: [number, number, number], yaw = 0) {
  const world = loadWorld()
  const runner = world.entities.find(e => e.id === 'runner')!
  runner.position = position
  runner.rotation = [0, yaw, 0]
  const sim = await WorldSimulator.create(world, 0)
  ;(sim.getRegistry() as unknown as { controlledEntityIdRef: { current: string } }).controlledEntityIdRef = { current: 'runner' }
  const pos = () => sim.getPosition('runner')
  const state = () => sim.getPhysicsWorld().getCharacterMotionState('runner')!
  sim.runFrames(60)
  return { sim, pos, state }
}

/** Steer using the same keyboard inputs as a player. Each waypoint must be
 * reached while supported at the specified elevation. */
function follow(course: Awaited<ReturnType<typeof startCourse>>, points: [number, number, number][], allowJump = false) {
  const { sim, pos, state } = course
  let index = 0, bestDistance = Infinity, stalled = 0, lastJump = -100
  for (let frame = 0; frame < 3600 && index < points.length; frame++) {
    const p = pos(), q = sim.getRotation('runner')
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y))
    const [x, z, y] = points[index]
    const distance = Math.hypot(x - p[0], z - p[2])
    if (distance < 0.65 && state().grounded && p[1] > y + 0.7) {
      index++
      bestDistance = Infinity
      stalled = 0
      continue
    }
    const desired = Math.atan2(-(x - p[0]), -(z - p[2]))
    const error = Math.atan2(Math.sin(desired - yaw), Math.cos(desired - yaw))
    if (distance < bestDistance - 0.03) {
      bestDistance = distance
      stalled = 0
    } else stalled++
    const jump = allowJump && stalled > 25 && state().grounded && frame - lastJump > 35
    if (jump) { lastJump = frame; stalled = 0 }
    if (stalled > 160) break
    sim.setInput({ w: Math.abs(error) < 0.2, a: error > 0.06, d: error < -0.06,
      shift: distance < 1.6, arrowUp: jump })
    sim.runFrames(1)
    if (p[1] < -1) break
  }
  expect(index, JSON.stringify({ position: pos(), motion: state(), target: points[index] })).toBe(points.length)
}

describe('Sky Steps carved exterior routes', () => {
  it.each([1, -1])('walks the %s transept wing from the plaza onto its roof', async side => {
    const wall = side > 0 ? 11.2 : -17.2
    const course = await startCourse([55.3, 0.95, wall + side * 4.8], Math.PI / 2)
    try {
      const points: [number, number, number][] = []
      for (const i of [8, 17, 26, 35, 43]) {
        const t = i / 43
        points.push([54 - 32 * t, wall + side * (4.8 - 3.2 * t), 16.06 * (i + 1) / 44])
      }
      for (const [offset, top] of [[1, 16.42], [-0.6, 17.14], [-1.4, 17.5], [-3, 16.78], [-3.8, 16.42], [-5, 16.06]]) {
        points.push([22, wall + side * offset, top])
      }
      follow(course, points)
      expect(course.state().grounded).toBe(true)
      expect(course.pos()[1]).toBeGreaterThan(16.7)
    } finally { course.sim.dispose() }
  }, 120_000)

  it.each([1, -1])('walks the %s entrance shell onto the aisle roof', async side => {
    const course = await startCourse([side * 2.3, 0.95, 25.9], Math.PI)
    try {
      const points: [number, number, number][] = []
      for (const i of [3, 7, 11, 15, 19]) {
        const t = (i + 1) / 20
        points.push([side * (2.3 + 8.45 * t), 25.3 - 7.2 * t + 1.4 * Math.sin(Math.PI * t), 14.2 * t])
      }
      follow(course, points)
      expect(course.pos()[1]).toBeGreaterThan(14.9)
      expect(course.state().grounded).toBe(true)
    } finally { course.sim.dispose() }
  }, 120_000)

  it.each([1, -1])('walks from the nave ridge onto the %s high flight tip', async side => {
    const course = await startCourse([0, 30.525, 14.2], Math.PI)
    try {
      const points: [number, number, number][] = [[0, 16.7, 29.6]]
      for (let i = 0; i < 6; i++) {
        const t = (i + 1) / 6
        points.push([side * 2.8 * t, 17.1 + 2.6 * t, 29.6 + 3.9 * t])
      }
      follow(course, points)
      expect(course.pos()[1]).toBeGreaterThan(34.1)
      expect(course.state().grounded).toBe(true)
    } finally { course.sim.dispose() }
  }, 120_000)

  it.each([1, -1])('climbs onto the %s transept shell from the roof edge', async side => {
    const course = await startCourse([35.4, 16.985, -3 + side * 10.6], side > 0 ? 0 : Math.PI)
    try {
      const points: [number, number, number][] = []
      for (const v of [0.9, 0.8, 0.7, 0.6, 0.5]) {
        const height = 5.5 * Math.pow(Math.sin(Math.PI * v), 1.65)
        points.push([35.4, -3 + side * (1.65 + 8.45 * v), 16.06 + height])
      }
      follow(course, points, true)
      expect(course.pos()[1]).toBeGreaterThan(22.1)
      expect(course.state().grounded).toBe(true)
    } finally { course.sim.dispose() }
  }, 120_000)

  it.each([1, -1])('walks from the nave ridge onto the %s convex roof shell', async side => {
    const course = await startCourse([0, 30.525, 11.3], side > 0 ? -Math.PI / 2 : Math.PI / 2)
    try {
      const points: [number, number, number][] = []
      const world = loadWorld()
      for (const k of [0, 2, 4, 6]) {
        const entity = world.entities.find(e => e.id === `carapace-dorsal-${side}-5-5-${k}`)!
        const angle = entity.rotation![2]
        const shape = entity.shape as { height: number }
        points.push([entity.position![0], entity.position![2],
          entity.position![1] + shape.height / (2 * Math.abs(Math.cos(angle)))])
      }
      follow(course, points)
      expect(course.pos()[1]).toBeGreaterThan(31.3)
      expect(course.state().grounded).toBe(true)
    } finally { course.sim.dispose() }
  }, 120_000)

  it.each([[1, 1], [1, 2], [-1, 1], [-1, 2]])('climbs from the wing stair to side %s vane %s tip', async (side, vane) => {
    const world = loadWorld()
    const links = world.entities.filter(e => e.id.startsWith(`wing-flight-link-${side}-${vane}-`))
      .sort((a, b) => Number(a.id.split('-').at(-1)) - Number(b.id.split('-').at(-1)))
    const treads = world.entities.filter(e => e.id.startsWith(`wing-flight-tread-${side}-${vane}-`))
      .sort((a, b) => Number(a.id.split('-').at(-1)) - Number(b.id.split('-').at(-1)))
    expect(links.length).toBeGreaterThan(0)
    expect(treads.length).toBeGreaterThan(10)
    const x = links[0].position![0], t = (54 - x) / 32
    const wall = side > 0 ? 11.2 : -17.2
    const course = await startCourse([x, 16.06 * t + 0.925, wall + side * (4.8 - 3.2 * t)], side > 0 ? Math.PI : 0)
    try {
      const points: [number, number, number][] = [...links, ...treads].map(e => {
        const [x, y, z] = e.position!
        return [x, z, y + (e.shape as { height: number }).height / 2]
      })
      follow(course, points, true)
      expect(course.state().grounded).toBe(true)
      expect(course.pos()[1]).toBeGreaterThan(points.at(-1)![2] + 0.7)
    } finally { course.sim.dispose() }
  }, 120_000)

  it('creates solid colliders for the new load-bearing masonry', async () => {
    const course = await startCourse([0, 0.95, 4])
    try {
      const world = loadWorld()
      const groups: [RegExp, number][] = [
        [/^wing-walk--?1-\d+$/, 88],
        [/^wing-roof-turn--?1-\d+$/, 14],
        [/^carapace-entry-step--?1-\d+$/, 40],
        [/^carapace-entry-step--?1-\d+-tread$/, 40],
        [/^wing-spine--?1-stone-\d+$/, 24],
        [/^wing-vane--?1-\d+-stone-\d+$/, 144],
        [/^wing-flight-tread--?1-/, 92],
        [/^wing-flight-link--?1-/, 30],
        [/^wing-rake--?1-\d+-stone-\d+$/, 30],
        [/^west-flight-sail-\d+-stone-\d+$/, 42],
        [/^carapace-tip-step--?1-\d+$/, 12],
        [/^carapace-tip-tread--?1-\d+$/, 12],
        [/^west-flight-rib-\d+--?1-stone-\d+$/, 84],
        [/^wing-rake-foot-/, 6],
        [/^carapace-shoulder--?1-\d+-\d+$/, 396],
        [/^carapace-dorsal-(?!.*thread)/, 578],
        [/^carapace-front-ray-(?!.*thread)/, 128],
        [/^carapace-front-web-(?!.*thread)/, 84],
        [/^carapace-eave--?1-/, 72],
        [/^carapace-eave-root-/, 72],
        [/^carapace-portal-rib-/, 98],
      ]
      const masses = groups.flatMap(([pattern, count]) => {
        const matches = world.entities.filter(e => pattern.test(e.id))
        expect(matches.length, String(pattern)).toBe(count)
        return matches
      })
      const physics = course.sim.getPhysicsWorld()
      // The transept shell is batched visually. Each original stone remains an
      // individual box collider on its batch's fixed body.
      const shell = world.entities.filter(e => e.compoundBoxes?.length)
      expect(shell.reduce((count, e) => count + e.compoundBoxes!.length, 0)).toBe(1008)
      for (const batch of shell) {
        expect(batch.colliderEnabled).not.toBe(false)
        for (const box of batch.compoundBoxes!) {
          const center = box.position.map((value, axis) => value + batch.position![axis]) as [number, number, number]
          const distance = physics.getColliderPointDistance(batch.id, center)
          expect(distance, batch.id).not.toBeNull()
          expect(distance!, batch.id).toBeLessThan(1e-4)
        }
      }
      for (const mass of masses) {
        expect(mass.colliderEnabled, mass.id).not.toBe(false)
        expect(mass.colliderSensor, mass.id).not.toBe(true)
        const distance = physics.getColliderPointDistance(mass.id, mass.position!)
        expect(distance, mass.id).not.toBeNull()
        expect(distance!, mass.id).toBeLessThan(1e-4)
      }
    } finally { course.sim.dispose() }
  }, 120_000)
})
