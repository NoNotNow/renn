import test from 'node:test'
import assert from 'node:assert/strict'
import { matchMotion, predictTrajectory } from './explorer-motion-matching.mjs'

test('straight paths retain signed forward and sideways displacement', () => {
  assert.deepEqual(predictTrajectory(2, -1, 0)[2], [1, -0.5, 0])
})

test('positive yaw curves forward travel toward local +X', () => {
  const [x, z, yaw] = predictTrajectory(0, 1, Math.PI)[2]
  assert.ok(Math.abs(x - 1 / Math.PI) < 1e-10)
  assert.ok(Math.abs(z - 1 / Math.PI) < 1e-10)
  assert.equal(yaw, Math.PI / 2)
})

test('matching chooses trajectory and pose together, with deterministic ties', () => {
  const trajectory = predictTrajectory(0, 1, 0)
  const feet = [[0, 0, 0], [0, 0, 0]]
  const a = { trial: 'a', frame: 2, trajectory, feet }
  const b = { trial: 'b', frame: 4, trajectory, feet: [[2, 0, 0], [0, 0, 0]] }
  assert.equal(matchMotion([b, a], { trajectory, feet }).candidate, a)
  assert.equal(matchMotion([a, a], { trajectory, feet }).candidate, a)
  assert.equal(matchMotion([a, b], { trajectory, feet }, { excludeTrial: 'a' }).candidate, b)
  assert.equal(matchMotion([a], { trajectory: [[NaN]] }), null)
})
