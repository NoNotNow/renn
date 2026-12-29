import type { PhysicsWorld } from '@/physics/rapierPhysics'
import type { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import type { GameTesterSnapshot } from '../snapshot'
import { restoreSnapshotEntities } from './entityState'
import { restoreGameTesterTransformerState } from './transformerState'

/** Restore bodies again after script animation sampling, before restoring transformers. */
export function restoreOrderedSnapshotState(
  registry: RenderItemRegistry,
  physics: PhysicsWorld | null,
  simulation: GameTesterSnapshot['simulation'],
  options: {
    afterEntities: () => string[]
    restoreScripts: (scripts: NonNullable<GameTesterSnapshot['simulation']['scripts']>) => string[] | null
    host: 'browser' | 'headless'
  },
): { entitiesComplete: boolean; errors: string[]; warnings: string[]; aborted: boolean } {
  const initial = restoreSnapshotEntities(registry, physics, simulation.entities, simulation.grabs)
  let entitiesComplete = initial.ok
  const errors: string[] = []
  const warnings: string[] = []
  if (options.host === 'headless' || initial.ok) warnings.push(...initial.warnings)
  else errors.push(...initial.warnings)
  errors.push(...options.afterEntities())
  if (simulation.scripts) {
    const scriptWarnings = options.restoreScripts(simulation.scripts)
    if (scriptWarnings === null) {
      errors.push('Script runtime unavailable')
    } else {
      if (options.host === 'headless' && scriptWarnings.length) {
        warnings.push(...scriptWarnings)
        return { entitiesComplete, errors, warnings, aborted: true }
      }
      errors.push(...scriptWarnings)
      const reapplied = restoreSnapshotEntities(registry, physics, simulation.entities, simulation.grabs)
      entitiesComplete &&= reapplied.ok
      if (options.host === 'headless' || reapplied.ok) warnings.push(...reapplied.warnings)
      else errors.push(...reapplied.warnings)
    }
  }
  if (simulation.transformers) {
    const transformerWarnings = restoreGameTesterTransformerState(registry, simulation.transformers)
    if (options.host === 'headless' && transformerWarnings.length) {
      warnings.push(...transformerWarnings)
      return { entitiesComplete, errors, warnings, aborted: true }
    }
    errors.push(...transformerWarnings)
  }
  return { entitiesComplete, errors, warnings, aborted: false }
}
