import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { WorldSimulator } from '@/test/helpers/worldSimulator'

async function interiorCourse() {
  const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/sky_steps/world.json', 'utf8')))
  const runner = world.entities.find(e => e.id === 'runner')!
  runner.position = [1.45, 12.54, -30.5]
  runner.rotation = [0, Math.PI, 0]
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

describe('Sky Steps interior moon route', () => {
  it('uses the hanging lip to get past the low canopy and pull up at its far end', async () => {
    const course = await interiorCourse()
    const { sim, pos, state, until, step } = course
    try {
      reachLip(course)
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
    } finally { sim.dispose() }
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
