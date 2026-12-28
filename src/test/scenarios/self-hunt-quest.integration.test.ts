import { readFileSync, existsSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createPhysicsWorld, initRapier } from '@/physics/rapierPhysics'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { AvatarSession } from '@/runtime/avatarSession'
import { createGameAPI } from '@/scripts/gameApi'
import { ScriptRunner } from '@/scripts/scriptRunner'
import { hasModelMotion, ModelMotion } from '@/runtime/modelMotion'
import type { RennWorld } from '@/types/world'

const directory = 'public/exampleWorlds/self_hunt_rebuild'
const ids = ['explorer-player', 'plaza-coupe', 'self-hunt-fox-guide', 'self-hunt-shrine-key']
const readWorld = () => JSON.parse(readFileSync(directory + '/world.json', 'utf8')) as RennWorld

beforeAll(async () => { await initRapier() })

describe('self hunt shrine encounter', () => {
  it('loads the white fox with nine moving tail pivots', async () => {
    const bytes = readFileSync(directory + '/assets/white-kitsune.glb')
    const data = Uint8Array.from(bytes).buffer
    const gltf = await new GLTFLoader().parseAsync(data, '')
    expect(hasModelMotion(gltf.scene)).toBe(true)
    const tails: THREE.Object3D[] = []
    gltf.scene.traverse(node => { if (/^Tail\d+$/.test(node.name)) tails.push(node) })
    expect(tails).toHaveLength(9)
    const rest = tails.map(tail => tail.quaternion.clone())
    const motion = new ModelMotion(gltf.scene)
    for (let frame = 0; frame < 30; frame++) motion.advance(new THREE.Vector3(), 1 / 60)
    expect(tails.every((tail, i) => tail.quaternion.angleTo(rest[i]!) > .0001)).toBe(true)
  })

  it('ships the encounter assets and a start beside the wreck', () => {
    const world = readWorld()
    for (const id of ['white-kitsune', 'hunt-wreck', 'shrine-key']) {
      const asset = world.assets?.[id]
      expect(asset?.type).toBe('model')
      expect(existsSync(directory + '/' + asset?.path)).toBe(true)
    }
    const start = world.entities.find(e => e.id === 'explorer-player')!.position!
    const wreck = world.entities.find(e => e.id === 'self-hunt-wreck')!.position!
    expect(Math.hypot(start[0] - wreck[0], start[2] - wreck[2])).toBeLessThan(16)
  })

  it('moves the guide and transfers control after collecting the key', async () => {
    const original = readWorld()
    const entities = ids.map(id => structuredClone(original.entities.find(e => e.id === id)!))
    for (const entity of entities) {
      delete entity.transformers
    }
    const world: RennWorld = {
      version: '1.0', world: { gravity: [0, 0, 0], camera: { target: 'explorer-player', mode: 'thirdPerson' } },
      entities, scripts: original.scripts,
    }
    const loaded = entities.map(entity => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
      mesh.position.fromArray(entity.position ?? [0, 0, 0])
      return { entity, mesh }
    })
    const physics = await createPhysicsWorld(world, loaded)
    const controlled = { current: 'explorer-player' as string | null }
    const registry = RenderItemRegistry.create(loaded, physics, () => null, controlled)
    const session = new AvatarSession({
      entities, worldCamera: world.world.camera, getCameraController: () => null,
      controlledEntityIdRef: controlled,
    })
    const game = createGameAPI(
      id => registry.getPosition(id),
      (id, x, y, z) => registry.setPosition(id, [x, y, z]),
      id => registry.getRotation(id),
      (id, x, y, z) => registry.setRotation(id, [x, y, z]),
      undefined, undefined, () => physics, () => registry, entities, { current: 0 },
      undefined, undefined, session,
    )
    const runner = new ScriptRunner(world, game, () => null, loaded)
    try {
      physics.step(1 / 60)
      registry.syncFromPhysics(1 / 60)
      const foxStart = game.getPosition('self-hunt-fox-guide')!
      registry.setPosition('explorer-player', [-15, 1.1, -116])
      physics.step(1 / 60)
      registry.syncFromPhysics(1 / 60)
      runner.runOnUpdate(1 / 60)
      physics.step(1 / 60)
      registry.syncFromPhysics(1 / 60)
      const foxNext = game.getPosition('self-hunt-fox-guide')!
      expect(Math.hypot(foxNext[0] - foxStart[0], foxNext[2] - foxStart[2])).toBeGreaterThan(0)
      expect(game.getPosition('self-hunt-shrine-key')![1]).toBeLessThan(-900)
      expect(session.getCurrentAvatarId()).toBe('explorer-player')
      registry.setPosition('explorer-player', [2, 1, -22])
      physics.step(1 / 60)
      registry.syncFromPhysics(1 / 60)
      runner.runOnUpdate(1 / 60)
      expect(session.getCurrentAvatarId()).toBe('plaza-coupe')
      physics.step(1 / 60)
      registry.syncFromPhysics(1 / 60)
      expect(game.getPosition('explorer-player')![1]).toBeLessThan(-900)
      session.setCurrentAvatar('explorer-player')
      runner.runOnUpdate(1 / 60)
      physics.step(1 / 60)
      registry.syncFromPhysics(1 / 60)
      expect(game.getPosition('explorer-player')![1]).toBeGreaterThan(0)
    } finally {
      physics.dispose()
      for (const { mesh } of loaded) {
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    }
  })
})
