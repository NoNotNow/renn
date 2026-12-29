import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from '@/physics/rapierPhysics'
import type { Entity, RennWorld } from '@/types/world'

/**
 * Tester report b2afb81b: "Der Astronaut kann nicht über nicht mal über kleine
 * Hindernisse gehen." The captured explorer stands at [193.97, 0.935, 373.21],
 * 0.29 m in front of the plastered plaza (`polynesia-002`, a 0.42 m high static
 * box) and never gets on top of it.
 *
 * This scenario replays exactly that approach with the real world data: the real
 * `ground`, the real plaza collider and the real `explorer-player` entity (shape
 * and `characterController` are read from world.json, not restated here), stepped
 * through the real per-frame kinematic-character path of PhysicsWorld.
 */

const WORLD_FILE = 'public/exampleWorlds/self_hunt_rebuild/world.json'

/** Physics timestep of the runtime (`simulation.dt` of the report capture). */
const DT = 1 / 60
/** Captured walking pace of the explorer (walkSpeed 3, runSpeed 3.6 in `explorer-walking`). */
const WALK_SPEED = 4.2
const FRAMES = 240

/** `polynesia-002`: box at y 0.21 with height 0.42 -> top face 0.42. */
const PLAZA_TOP = 0.42
/** South face of `polynesia-002`: z 391 - 35 / 2. */
const PLAZA_SOUTH_EDGE_Z = 373.5
/** Captured x/z of the explorer; it stands `ground` level 2.5 m before the edge. */
const START_X = 193.97
const START_Z = PLAZA_SOUTH_EDGE_Z - 2.5
/** Capsule `height` 1.85 -> the body origin sits 0.925 above the feet. */
const CAPSULE_HALF_HEIGHT = 1.85 / 2

beforeAll(async () => { await initRapier() })

const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())

function loadWorld(): RennWorld {
  return resolveGlobalCharacters(JSON.parse(readFileSync(WORLD_FILE, 'utf8')) as RennWorld)
}

function entityOf(world: RennWorld, id: string): Entity {
  const found = world.entities.find(entity => entity.id === id)
  if (!found) throw new Error(`entity "${id}" is missing from ${WORLD_FILE}`)
  return found
}

/** Walks the explorer straight onto the plaza edge and reports where it ended up. */
function walkOntoPlaza(speed: number, frames = FRAMES) {
  const source = loadWorld()
  const physics = new PhysicsWorld([0, -9.81, 0])
  try {
    physics.addEntity(entityOf(source, 'ground'), mesh())
    physics.addEntity(entityOf(source, 'polynesia-002'), mesh())
    const explorer = entityOf(source, 'explorer-player')
    physics.addEntity({ ...explorer, position: [START_X, 0.935, START_Z] }, mesh())
    const rotation = explorer.rotation ?? [0, 0, 0]

    for (let frame = 0; frame < frames; frame++) {
      const position = physics.getBody(explorer.id)!.translation()
      physics.setNextKinematicPose(
        explorer.id, position.x, position.y, position.z + speed * DT, rotation,
      )
      physics.step(DT)
    }

    const end = physics.getBody(explorer.id)!.translation()
    return {
      maxStepHeight: explorer.characterController?.maxStepHeight,
      x: end.x, y: end.y, z: end.z,
      feet: end.y - CAPSULE_HALF_HEIGHT,
    }
  } finally {
    physics.dispose()
  }
}

describe('explorer steps onto the plaza curb', () => {
  it('climbs the 0.42 m plaza edge instead of being stopped by it', () => {
    const walk = walkOntoPlaza(WALK_SPEED)
    // Crossed the edge by at least a metre: the curb no longer stops forward motion.
    expect(walk.z, `walk ${JSON.stringify(walk)}`).toBeGreaterThan(PLAZA_SOUTH_EDGE_Z + 1)
    // Standing on the plaza: body origin one capsule half height above the top face.
    expect(walk.y, `walk ${JSON.stringify(walk)}`).toBeCloseTo(PLAZA_TOP + CAPSULE_HALF_HEIGHT, 1)
  })

  it('climbs the same curb at full run speed', () => {
    // 12 m/s for 1 s stays well inside the 35 m deep plaza (5 s would run off the far edge).
    const walk = walkOntoPlaza(12, 60)
    expect(walk.z, `run ${JSON.stringify(walk)}`).toBeGreaterThan(PLAZA_SOUTH_EDGE_Z + 1)
    expect(walk.y, `run ${JSON.stringify(walk)}`).toBeCloseTo(PLAZA_TOP + CAPSULE_HALF_HEIGHT, 1)
  })
})
