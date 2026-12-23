import { it } from 'vitest'
import { loadLabWorld, liveStageState, runLab } from '@/test/avLab/lab'

const enabled = process.env.AV_SCHED_DIAG === '1'
it.skipIf(!enabled)('compares fleet route scheduling work from fresh poses', async () => {
  const ref = { exampleId: 'self_hunt_flexible' }
  const focus = 'entity_1779823253285_brtkx1p'
  for (const seed of (process.env.AV_SCHED_SEEDS ?? '2,6').split(',').map(Number)) {
    for (const enabled of [false, true]) {
      const world = loadLabWorld(ref)
      for (const entity of world.entities) {
        const binding = entity.transformerPipeStack?.find(b => b.pipeId === 'global_av_autopilot')
        if (binding?.params?.memory === true) binding.params = { ...binding.params, memPlanEvery: enabled ? Number(process.env.AV_SCHED_INTERVAL ?? 0.3) : 0.1 }
      }
      const refs = new Map<string, { memory?: Record<string, unknown>; lastPlan?: unknown; lastRegion?: unknown; searches: number; builds: number }>()
      const result = await runLab({ world: ref, preparedWorld: world, focus, seed, frames: Number(process.env.AV_SCHED_FRAMES ?? 600), maxScenes: 0, profile: false,
        onFrame: ({ sim }) => {
          for (const id of sim.getChainEntityIds()) {
            let entry = refs.get(id)
            if (!entry) { entry = { searches: 0, builds: 0 }; refs.set(id, entry) }
            entry.memory ??= liveStageState(sim, world, id, 'route memory')
            const plan = entry.memory?.gridPlan
            if (plan && plan !== entry.lastPlan) { entry.searches++; entry.lastPlan = plan }
            const region = entry.memory?.rg
            if (region && region !== entry.lastRegion) { entry.builds++; entry.lastRegion = region }
          }
        },
      })
      const work = [...refs].filter(([, e]) => e.memory).map(([id, e]) => ({ id, gridSearches: e.searches, regionBuilds: e.builds }))
      console.log('SCHEDULING', JSON.stringify({ seed, enabled, path: result.pathLength, catches: result.catches, events: result.events.length, work }))
    }
  }
}, 900_000)
