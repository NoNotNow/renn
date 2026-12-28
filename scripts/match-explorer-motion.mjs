// Usage: node scripts/match-explorer-motion.mjs /path/41_02.bvh /path/41_03.bvh
import { buildMotionIndex, matchMotion, predictTrajectory } from './explorer-motion-matching.mjs'
const [train, validation] = process.argv.slice(2)
if (!train || !validation) throw new Error('Provide CMU 41_02.bvh and 41_03.bvh')
const index = buildMotionIndex(train, '41_02')
const heldOut = buildMotionIndex(validation, '41_03')
const cases = [[0, 1.5, 0], [1.5, 0, 0], [-1.5, 0, 0], [0, -1.5, 0], [0, 0, 1.5]]
for (const [lateral, forward, yawRate] of cases) {
  const best = matchMotion(index, { trajectory: predictTrajectory(lateral, forward, yawRate) })
  console.log(JSON.stringify({ lateral, forward, yawRate, frame: best?.candidate.frame, cost: best?.cost }))
}
let cost = 0, n = 0
for (const query of heldOut.filter((_, i) => i % 10 === 0)) {
  const best = matchMotion(index, query)
  if (best) { cost += best.cost; n++ }
}
console.log(JSON.stringify({ trainingFrames: index.length, validationQueries: n, meanHeldOutCost: cost/n }))
