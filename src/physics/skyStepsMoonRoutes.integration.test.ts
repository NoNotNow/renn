import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { WorldSimulator } from '@/test/helpers/worldSimulator'

async function interiorCourse(fromFloor = false) {
  const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/sky_steps/world.json', 'utf8')))
  const runner = world.entities.find(e => e.id === 'runner')!
  if (!fromFloor) {
    runner.position = [1.45, 12.54, -30.5]
    runner.rotation = [0, Math.PI, 0]
  }
  const sim = await WorldSimulator.create(world, 0)
  ;(sim.getRegistry() as unknown as { controlledEntityIdRef: { current: string } }).controlledEntityIdRef = { current: 'runner' }
  const pos = () => sim.getPosition('runner')
  const state = () => sim.getPhysicsWorld().getCharacterMotionState('runner')!
  const step = (keys: Parameters<typeof sim.setInput>[0], frames: number) => {
    sim.setInput(keys)
    sim.runFrames(frames)
  }
  const until = (keys: Parameters<typeof sim.setInput>[0], ready: () => boolean, frames: number) => {
    sim.setInput(keys)
    for (let i = 0; i < frames && !ready(); i++) sim.runFrames(1)
    expect(ready(), JSON.stringify({ position: pos(), motion: state() })).toBe(true)
  }
  sim.runFrames(60)
  return { sim, pos, state, step, until }
}

function floorToTribune(course: Awaited<ReturnType<typeof interiorCourse>>) {
  const { step, until, pos, state } = course
  const tap = (keys: Parameters<typeof step>[0]) => {
    step({ ...keys, arrowUp: true }, 1)
    step(keys, 1)
  }
  until({ s: true }, () => pos()[2] > 14, 300)
  until({ arrowLeft: true }, () => pos()[0] < -11.9, 700)
  until({ w: true }, () => pos()[2] < 0.4, 600)
  until({ w: true }, () => state().ladderPhase !== undefined, 300)
  until({ w: true, arrowUp: true }, () => pos()[2] < -4.2 && state().grounded, 400)
  until({ w: true }, () => pos()[2] < -8.35, 300)
  for (const far of [-13.4, -18.4, -23.4]) {
    tap({ w: true })
    until({ w: true }, () => pos()[2] < far && state().grounded, 300)
  }
  tap({ w: true })
  until({ w: true }, () => state().mantle?.phase === 'hang', 200)
  const startX = pos()[0]
  until({ arrowRight: true }, () => pos()[0] - startX > 2.9, 700)
  expect(Math.abs(state().mantle?.shimmy ?? 0)).toBeGreaterThan(2.7)
  tap({})
  until({}, () => state().grounded, 200)
  until({ w: true }, () => pos()[2] < -28.2, 300)
  tap({})
  until({}, () => state().mantle?.phase === 'hang', 200)
  tap({})
  until({}, () => state().grounded && pos()[1] > 12.4, 300)
}

function reachLip(course: Awaited<ReturnType<typeof interiorCourse>>) {
  const { step, until, pos, state } = course
  until({ w: true }, () => pos()[2] > -17.5, 700)
  expect(pos()[1]).toBeGreaterThan(17.8)
  // Stop before turning so the running velocity does not carry the actor off the launch.
  step({}, 60)
  step({ a: true }, 39)
  until({ w: true }, () => pos()[0] > 2, 80)
  until({ w: true, arrowUp: true }, () => state().mantle?.phase === 'hang', 100)
  expect(pos()[2]).toBeLessThan(-15)
}

function finishInterior(course: Awaited<ReturnType<typeof interiorCourse>>) {
  const { sim, pos, state, until, step } = course
  const startZ = pos()[2]
  sim.setInput({ arrowRight: true })
  for (let i = 0; i < 700 && pos()[2] <= -9.4; i++) {
    sim.runFrames(1)
    expect(state().mantle?.phase).toBe('hang')
  }
  expect(pos()[2]).toBeGreaterThan(-9.4)
  expect(pos()[2] - startZ).toBeGreaterThan(6.5)
  expect(Math.abs(state().mantle?.shimmy ?? 0)).toBeGreaterThan(6.5)
  until({ arrowUp: true }, () => state().grounded && pos()[1] > 20.2, 140)
  step({ d: true }, 39)
  until({ w: true }, () => pos()[2] > -8.8, 100)
  until({ w: true, arrowUp: true }, () => state().grounded && pos()[2] > -7.4 && pos()[1] > 20.5, 60)
  // Each narrow beam has its own gap. The jump buffer waits for the edge.
  const beams = [
    { launch: -6.05, landed: -4.3, height: 20.9 },
    { launch: -2.95, landed: -0.8, height: 21.3 },
    { launch: 0.15, landed: 2.3, height: 21.7 },
    { launch: 3.25, landed: 5.2, height: 22.3 },
    { launch: 6.35, landed: 8.2, height: 22.8 },
  ]
  for (const beam of beams) {
    until({ w: true }, () => pos()[2] > beam.launch, 60)
    until({ w: true, arrowUp: true }, () =>
      state().grounded && pos()[2] > beam.landed && pos()[1] > beam.height, 60)
  }
  expect(pos()[2]).toBeGreaterThan(8.2)
}

function windowToGallery(course: Awaited<ReturnType<typeof interiorCourse>>) {
  const { sim, pos, state } = course
  const targets = [[4.15, 12.25], [5.45, 12.2], [6.9, 12], [8.3, 11.8]]
  let index = 0, phase: 'waypoints' | 'turn' | 'ladder' = 'waypoints'
  for (let frame = 0; frame < 2500; frame++) {
    const p = pos(), motion = state(), q = sim.getRotation('runner')
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y))
    if (phase === 'waypoints') {
      const [x, z] = targets[index]
      if (Math.hypot(x - p[0], z - p[2]) < 0.24) {
        if (++index === targets.length) phase = 'turn'
        continue
      }
      const desired = Math.atan2(-(x - p[0]), -(z - p[2]))
      const error = Math.atan2(Math.sin(desired - yaw), Math.cos(desired - yaw))
      sim.setInput({ shift: true, w: Math.abs(error) < 0.16, a: error > 0.06, d: error < -0.06 })
    } else if (phase === 'turn') {
      const error = Math.atan2(Math.sin(-yaw), Math.cos(-yaw))
      if (Math.abs(error) < 0.07) {
        phase = 'ladder'
        sim.setInput({ w: true, arrowUp: true })
        continue
      }
      sim.setInput({ a: error > 0.025, d: error < -0.025 })
    } else {
      if (motion.grounded && p[1] > 23.4 && p[2] < 10.3) return
      sim.setInput({ w: true, arrowUp: true })
    }
    sim.runFrames(1)
    expect(pos()[1]).toBeGreaterThan(15)
  }
  throw new Error('Window ladder did not reach gallery ' + JSON.stringify({ position: pos(), motion: state() }))
}

function galleryToRidge(course: Awaited<ReturnType<typeof interiorCourse>>) {
  const { sim, pos, state, step, until } = course
  const yaw = () => {
    const q = sim.getRotation('runner')
    return Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y))
  }
  step({ s: true, arrowLeft: true, d: true }, 4)
  until({ arrowLeft: true }, () => pos()[0] < 7.35, 100)
  step({}, 30)
  for (const [edge, landing, height] of [[8.95, 7.0, 23.4], [2.35, 0.4, 23.4]]) {
    until({ w: true }, () => pos()[2] < edge, 200)
    step({ w: true, arrowUp: true }, 1)
    until({ w: true }, () => pos()[2] < landing && state().grounded && pos()[1] > height, 200)
  }
  until({ w: true }, () => pos()[2] < -3.9, 200)
  step({ w: true, arrowUp: true }, 1)
  until({ w: true }, () => state().mantle?.phase === 'hang', 140)
  step({ arrowUp: true }, 1)
  until({}, () => state().grounded && pos()[1] > 26, 200)
  until({ w: true }, () => pos()[2] < -6.3, 150)
  step({}, 40)
  until({ shift: true, arrowRight: true }, () => pos()[0] > 7.28, 80)
  step({}, 40)
  until({ w: true }, () => pos()[2] < -8.3, 90)
  until({ shift: true, w: true }, () => pos()[2] < -8.98 && pos()[1] > 26.9, 100)
  until({ shift: true, w: true }, () => pos()[1] > 28.1, 100)
  until({ shift: true, w: true }, () => pos()[2] < -11.0 && state().grounded, 140)
  until({ arrowLeft: true }, () => pos()[1] > 30.4, 500)
  until({ arrowLeft: true }, () => pos()[0] < 0.35, 200)
  step({}, 30)
  until({ a: true }, () => Math.abs(yaw() - Math.PI) < 0.05, 160)
  until({ w: true }, () => pos()[2] > -9.35, 100)
}

function ridgeToObservatory(course: Awaited<ReturnType<typeof interiorCourse>>) {
  const { sim, pos, state, until } = course
  until({ shift: true, w: true }, () => pos()[2] > 4.3, 600)
  const targets = [
    [2.3, 2, 30.2], [4.65, 0, 31.5], [6.8, -2, 32.8],
    [7.3, -4.8, 33.4], [6.2, -7.65, 34.7], [3.8, -9.8, 36],
    [1.5, -11.2, 37.3], [0.2, -13.6, 38.6], [0, -17.5, 39.2],
  ]
  let index = 0, lastJump = -100
  for (let frame = 0; frame < 5000 && index < targets.length; frame++) {
    const p = pos(), motion = state(), q = sim.getRotation('runner')
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y))
    const [x, z, top] = targets[index]
    const distance = Math.hypot(x - p[0], z - p[2])
    if (motion.grounded && p[1] > top + 0.65 && distance < 0.85) {
      index++
      lastJump = -100
      continue
    }
    const desired = Math.atan2(-(x - p[0]), -(z - p[2]))
    const error = Math.atan2(Math.sin(desired - yaw), Math.cos(desired - yaw))
    const jump = (motion.mantle?.phase === 'hang' && frame - lastJump > 2) ||
      (motion.grounded && distance < 2.15 && Math.abs(error) < 0.22 && frame - lastJump > 20)
    if (jump) lastJump = frame
    sim.setInput({ shift: true, w: Math.abs(error) < 0.24, a: error > 0.065, d: error < -0.065, arrowUp: jump })
    sim.runFrames(1)
    expect(pos()[1]).toBeGreaterThan(28.8)
  }
  expect(index, JSON.stringify({ position: pos(), motion: state() })).toBe(targets.length)
}

describe('Sky Steps interior moon route', () => {
  it('reaches the Moon Observatory continuously from the church floor', async () => {
    const course = await interiorCourse(true)
    try {
      floorToTribune(course)
      const { step, until, pos } = course
      step({ w: true }, 30)
      step({}, 60)
      until({ arrowRight: true }, () => pos()[0] > 0.85, 400)
      step({}, 60)
      step({ a: true }, 79)
      reachLip(course)
      finishInterior(course)
      windowToGallery(course)
      galleryToRidge(course)
      ridgeToObservatory(course)
    } finally { course.sim.dispose() }
  })

  it('cannot walk or jump through the canopy after pulling up at the near end', async () => {
    const course = await interiorCourse()
    const { sim, pos, state, until, step } = course
    try {
      reachLip(course)
      until({ arrowUp: true }, () => state().grounded && pos()[1] > 20.2, 140)
      step({ arrowRight: true }, 180)
      expect(pos()[2]).toBeLessThan(-15.1)
      const blockedAt = pos()[2]
      sim.setInput({ arrowRight: true, arrowUp: true })
      let peakY = pos()[1]
      for (let i = 0; i < 100; i++) {
        sim.runFrames(1)
        peakY = Math.max(peakY, pos()[1])
      }
      // Even at the jump apex the body cannot reach the canopy top at 23.5 m.
      expect(peakY).toBeLessThan(23.5)
      expect(pos()[2]).toBeLessThan(blockedAt + 0.1)
      expect(pos()[1]).toBeLessThan(20.5)
      expect(state().grounded).toBe(true)
    } finally { sim.dispose() }
  })
})
