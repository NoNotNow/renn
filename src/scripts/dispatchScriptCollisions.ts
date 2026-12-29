import type { PhysicsWorld } from '@/physics/rapierPhysics'
import type { ScriptRunner } from '@/scripts/scriptRunner'

/** Deliver each contact in physics order, rereading the runner after each callback. */
export function dispatchScriptCollisions(
  getRunner: () => Pick<ScriptRunner, 'runOnCollision'> | null,
  collisions: ReturnType<PhysicsWorld['getCollisions']>,
  skipEntityIds?: ReadonlySet<string>,
): void {
  for (const { entityIdA, entityIdB, impact } of collisions) {
    getRunner()!.runOnCollision(entityIdA, entityIdB, impact, skipEntityIds)
    getRunner()!.runOnCollision(entityIdB, entityIdA, impact, skipEntityIds)
  }
}
