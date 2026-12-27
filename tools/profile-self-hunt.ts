import { readFileSync } from 'node:fs'
import { WorldSimulator } from '../src/test/helpers/worldSimulator'
import type { RennWorld } from '../src/types/world'

// Each invocation starts from the poses in the shipped document.
const world = JSON.parse(readFileSync(
  new URL('../public/exampleWorlds/self_hunt_rebuild/world.json', import.meta.url), 'utf8',
)) as RennWorld
const sim = await WorldSimulator.create(world, 0)
try {
  sim.runFrames(30)
  const frames = sim.runFramesTimed(200)
  const mean = (key: 'transformersMs' | 'physicsStepMs' | 'syncMs' | 'totalMs') =>
    Number((frames.reduce((sum, frame) => sum + frame[key], 0) / frames.length).toFixed(3))
  console.log(JSON.stringify({
    frames: frames.length,
    transformersMs: mean('transformersMs'),
    physicsMs: mean('physicsStepMs'),
    syncMs: mean('syncMs'),
    totalMs: mean('totalMs'),
  }, null, 2))
} finally {
  sim.dispose()
}
