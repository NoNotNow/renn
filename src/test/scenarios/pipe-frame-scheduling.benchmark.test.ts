import { it } from 'vitest'
import fs from 'node:fs'
import { loadLabWorld } from '@/test/avLab/lab'
import { installDeterminism } from '@/test/avLab/determinism'
import { WorldSimulator, DEFAULT_DT } from '@/test/helpers/worldSimulator'
import { setTransformerProfilerEnabled } from '@/runtime/transformerProfilerBridge'

/** Opt-in headless comparison. The existing scoped, decimated planner stages
 * identify candidates; control and safety stages retain their normal cadence. */
it.skipIf(process.env.PIPE_FRAME_BENCH !== '1')('measures staggered planner stages from fresh poses', async () => {
  setTransformerProfilerEnabled(false)
  const rows: unknown[] = []
  const frames = Number(process.env.PIPE_FRAME_BENCH_FRAMES ?? 300)
  const steps = Number(process.env.PIPE_FRAME_BENCH_STEPS ?? 2)
  const keepPhysicsRate = process.env.PIPE_FRAME_BENCH_MODE !== 'same'
  const mode = keepPhysicsRate ? 'approximate-physics-rate' : 'same-interval'
  const error = console.error, warn = console.warn
  try {
    console.error = () => {}; console.warn = () => {}
    for (const seed of [2, 6]) for (const scheduled of [false, true, true, false]) {
      const world = loadLabWorld({ exampleId: 'self_hunt_flexible' })
      let scopes = 0
      for (const entity of world.entities) for (const binding of entity.transformerPipeStack ?? []) {
        if (binding.pipeId !== 'global_av_autopilot' || !binding.scopeParams) continue
        for (const [key, params] of Object.entries(binding.scopeParams)) {
          if (!(Number(params.tickEvery) > 1)) continue
          const { tickEvery, ...rest } = params
          if (scheduled) binding.scopeParams[key] = { ...rest, tickEveryFrame: keepPhysicsRate ? Math.ceil(Number(tickEvery) / steps) : tickEvery }
          scopes++
        }
      }
      const det = installDeterminism(seed)
      const sim = await WorldSimulator.create(world, 0)
      const times: number[] = []
      try {
        for (let frame = 0; frame < frames; frame++) {
          const start = performance.now()
          sim.runFrameSteps(steps)
          const elapsed = performance.now() - start
          det.advance(DEFAULT_DT * steps)
          if (frame >= 30) times.push(elapsed)
        }
      } finally { sim.dispose(); det.restore() }
      const sorted = [...times].sort((a, b) => a - b)
      rows.push({ seed, scheduled, scopes, frames, steps, mode, meanMs: times.reduce((a, b) => a + b, 0) / times.length, p95Ms: sorted[Math.floor(.95 * sorted.length)], p99Ms: sorted[Math.floor(.99 * sorted.length)] })
    }
  } finally { console.error = error; console.warn = warn }
  fs.mkdirSync('test-results/pipe-scheduling', { recursive: true })
  fs.writeFileSync('test-results/pipe-scheduling/frame-benchmark.json', JSON.stringify(rows, null, 2) + '\n')
  console.log('PIPE_FRAME_BENCH', JSON.stringify(rows))
}, 900_000)
