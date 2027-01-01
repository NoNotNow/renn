import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { WorldSimulator } from '@/test/helpers/worldSimulator'
import { createSkyStepsCameraTrace, summarizeCameraTrace } from '@/test/helpers/skyStepsCameraTrace'

// Each case loads the shipped world afresh and starts on a supported deck.
async function windowLadder(start: [number, number, number], yaw = 0) {
  const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/sky_steps/world.json', 'utf8')))
  const runner = world.entities.find(e => e.id === 'runner')!
  runner.position = start
  runner.rotation = [0, yaw, 0]
  const sim = await WorldSimulator.create(world, 0)
  ;(sim.getRegistry() as unknown as { controlledEntityIdRef: { current: string } }).controlledEntityIdRef = { current: 'runner' }
  sim.runFrames(30)
  const pos = () => sim.getPosition('runner')
  const state = () => sim.getPhysicsWorld().getCharacterMotionState('runner')!
  const frame = (keys: Parameters<typeof sim.setInput>[0]) => { sim.setInput(keys); sim.runFrames(1) }
  const trace = () => createSkyStepsCameraTrace(world.entities, sim, { ...world.world.camera,
    mode: world.world.camera?.mode ?? 'thirdPerson', target: world.world.camera?.target ?? 'runner', safeFollow: true }, 'ladder')
  return { sim, pos, state, frame, trace }
}

describe('Sky Steps deliberate window ladder traversal', () => {
  it.each([{ w: true }, { s: true }])('does not attach from ordinary movement $0', async keys => {
    const course = await windowLadder([8.3, 18.435, 11.4])
    try {
      for (let i = 0; i < 45; i++) {
        course.frame(keys)
        expect(course.state().ladderPhase).toBeUndefined()
      }
    } finally { course.sim.dispose() }
  })

  it.each(['up', 'down'] as const)('crosses the upper lip smoothly going %s', async direction => {
    const course = await windowLadder(direction === 'up' ? [8.3, 18.435, 11.4] : [8.3, 23.535, 9.8])
    const trace = course.trace()
    let sawLadder = false, sawTransition = false, previous = course.pos()
    let maxTransitionStep = 0, lastProgress = 0
    try {
      for (let i = 0; i < 400; i++) {
        course.frame(direction === 'up' ? { arrowUp: true } : { arrowDown: true })
        trace.sample()
        const motion = course.state(), p = course.pos(), transition = motion.ladder?.transition
        if (motion.ladderPhase !== undefined) sawLadder = true
        if (transition) {
          sawTransition = true
          expect(transition.kind).toBe(direction === 'up' ? 'exit' : 'enter')
          expect(transition.progress).toBeGreaterThanOrEqual(lastProgress - 1e-6)
          lastProgress = transition.progress
          maxTransitionStep = Math.max(maxTransitionStep, Math.hypot(...p.map((v, j) => v - previous[j])))
        }
        previous = p
        if (sawTransition && (direction === 'up'
          ? motion.ladderPhase === undefined && motion.grounded && p[1] > 23.4
          : motion.ladderPhase === undefined && motion.grounded && p[1] < 18.6)) break
      }
      expect(sawLadder).toBe(true)
      expect(sawTransition).toBe(true)
      expect(course.state().grounded).toBe(true)
      expect(course.pos()[1]).toBeGreaterThan(direction === 'up' ? 23.4 : 18.2)
      expect(course.pos()[1]).toBeLessThan(direction === 'up' ? 23.8 : 18.6)
      expect(maxTransitionStep).toBeLessThan(0.06)
      const summary = summarizeCameraTrace(trace.frames)
      if (process.env.SKY_LADDER_METRICS) console.log(direction, { maxTransitionStep, ...summary })
      expect(summary.cameraCollisionFrames).toBe(0)
      expect(summary.cameraJumps).toBe(0)
    } finally { trace.dispose(); course.sim.dispose() }
  }, 30000)
})
