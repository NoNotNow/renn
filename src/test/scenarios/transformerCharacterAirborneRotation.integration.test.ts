import { beforeAll, expect, it } from 'vitest'
import { initRapier } from '@/physics/rapierPhysics'
import { WorldSimulator } from '@/test/helpers/worldSimulator'
import type { RennWorld } from '@/types/world'

beforeAll(initRapier)

function makeWorld(): RennWorld {
  return {
    version: '1.0', world: { gravity: [0, -9.81, 0] },
    transformers: {
      input: { type: 'input', priority: 0, inputMapping: { keyboard: { a: 'left', d: 'right', space: 'jump', shift: 'pose' } } },
      drive: { type: 'custom', priority: 10, code: `function transform(input) {
        const turn = (input.actions.left || 0) - (input.actions.right || 0);
        const motion = { jump: !!input.actions.jump, crouch: false };
        if (input.actions.pose) return {
          addRotation: [0, 1, 0],
          setPose: { position: input.position, rotation: [0, 0.2, 0] },
          characterMotion: motion
        };
        return { ...(turn ? { addRotation: [0, turn * 0.02, 0] } : {}), characterMotion: motion };
      }` },
    },
    entities: [
      { id: 'floor', bodyType: 'static', position: [0, -0.5, 0], shape: { type: 'box', width: 40, height: 1, depth: 40 } },
      { id: 'actor', bodyType: 'kinematic', position: [0, 0.92, 0], shape: { type: 'capsule', radius: 0.3, height: 1.8 },
        characterController: { verticalMotion: { jumpSpeed: 5 } }, transformers: ['input', 'drive'] },
    ],
  }
}

function yaw(sim: WorldSimulator): number {
  const q = sim.getPhysicsWorld().getBody('actor')!.rotation()
  return 2 * Math.atan2(q.y, q.w)
}

it('retains authored takeoff spin and ignores opposing transformer rotation in flight', async () => {
  const neutral = await WorldSimulator.create(makeWorld(), 0)
  const opposing = await WorldSimulator.create(makeWorld(), 0)
  try {
    for (const sim of [neutral, opposing]) {
      sim.runFrames(10)
      expect(sim.getPhysicsWorld().isCharacterGrounded('actor')).toBe(true)
      sim.setInput({ a: true })
      sim.runFrames(5)
      sim.setInput({ space: true })
      sim.runFrames(1)
      expect(sim.getPhysicsWorld().isCharacterGrounded('actor')).toBe(false)
    }
    const takeoff = yaw(neutral)
    neutral.clearInput()
    opposing.setInput({ d: true })
    neutral.runFrames(15)
    opposing.runFrames(15)
    expect(yaw(neutral) - takeoff).toBeGreaterThan(0.2)
    expect(yaw(opposing)).toBeCloseTo(yaw(neutral), 5)
    opposing.clearInput()
    opposing.runFrames(120)
    expect(opposing.getPhysicsWorld().isCharacterGrounded('actor')).toBe(true)
    const landed = yaw(opposing)
    opposing.setInput({ d: true })
    opposing.runFrames(1)
    expect(yaw(opposing)).toBeCloseTo(landed - 0.02, 4)
  } finally { neutral.dispose(); opposing.dispose() }
})

it('keeps setPose rotation after addRotation and permits explicit script rotation', async () => {
  const sim = await WorldSimulator.create(makeWorld(), 0)
  try {
    sim.runFrames(10)
    sim.setInput({ shift: true })
    sim.runFrames(1)
    expect(yaw(sim)).toBeCloseTo(0.2, 4)
    sim.setInput({ space: true })
    sim.runFrames(1)
    expect(sim.getPhysicsWorld().isCharacterGrounded('actor')).toBe(false)
    sim.getPhysicsWorld().setRotation('actor', [0, 1, 0])
    expect(yaw(sim)).toBeCloseTo(1, 4)
  } finally { sim.dispose() }
})
