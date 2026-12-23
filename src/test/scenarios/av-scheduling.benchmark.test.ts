import { it } from 'vitest'
import fs from 'node:fs'
import { loadLabWorld } from '@/test/avLab/lab'
import { installDeterminism } from '@/test/avLab/determinism'
import { WorldSimulator, DEFAULT_DT } from '@/test/helpers/worldSimulator'
import { setTransformerProfilerEnabled } from '@/runtime/transformerProfilerBridge'

async function measure(seed: number, interval: number) {
  const world = loadLabWorld({ exampleId: 'self_hunt_flexible' })
  const car = world.entities.find(e => e.id === 'entity_1779823253285_brtkx1p')!
  const binding = car.transformerPipeStack![0]
  binding.params = { ...binding.params, memPlanEvery: interval }
  const det = installDeterminism(seed)
  const sim = await WorldSimulator.create(world, 0)
  const times: number[] = []
  try {
    for (let f = 0; f < 630; f++) {
      const start = performance.now()
      sim.runFrames(1)
      const elapsed = performance.now() - start
      det.advance(DEFAULT_DT)
      if (f >= 30) times.push(elapsed)
    }
  } finally { sim.dispose(); det.restore() }
  const sorted = [...times].sort((a, b) => a - b)
  return { mean: times.reduce((a, b) => a + b, 0) / times.length, p95: sorted[Math.floor(.95 * sorted.length)], p99: sorted[Math.floor(.99 * sorted.length)] }
}

it.skipIf(process.env.AV_SCHED_BENCH !== '1')('measures isolated alternating scheduling frame times', async () => {
  setTransformerProfilerEnabled(false)
  const error = console.error, warn = console.warn
  const rows: unknown[] = []
  try {
    console.error = () => {}; console.warn = () => {}
    for (const seed of [2, 6]) for (const interval of [0.1, 0.3, 0.3, 0.1])
      rows.push({ seed, interval, ...await measure(seed, interval) })
  } finally { console.error = error; console.warn = warn }
  fs.mkdirSync('test-results/transformer-scheduling', { recursive: true })
  fs.writeFileSync('test-results/transformer-scheduling/frame-benchmark.json', JSON.stringify(rows, null, 2) + '\n')
  console.log('FRAME_BENCH', JSON.stringify(rows))
}, 900_000)
