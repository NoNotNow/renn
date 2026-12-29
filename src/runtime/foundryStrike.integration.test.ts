import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it, vi } from 'vitest'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { createPhysicsWorld } from '@/physics/rapierPhysics'
import { RenderItemRegistry } from './renderItemRegistry'
import { createRegistryGameAPI } from '@/scripts/registryGameApi'
import { ScriptRunner } from '@/scripts/scriptRunner'
import type { Entity, RennWorld, Vec3 } from '@/types/world'
import { ModelMotion } from './modelMotion'

const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8'))
const update = new Function('ctx', world.scripts['foundry-sentinel-fist-strike'].source) as (ctx: object) => void

describe('Foundry sentinel visible strike contact', () => {
  it.each([
    { name: 'human in front', id: 'explorer-player', offset: [0, 0, -4.2], size: [1, 1.8, 1], yaw: 0 },
    { name: 'human to the right', id: 'explorer-player', offset: [3.1, 0, -2.33], size: [1, 1.8, 1], yaw: 0 },
    { name: 'human to the left after turning', id: 'explorer-player', offset: [-3.6, 0, 1], size: [1, 1.8, 1], yaw: Math.PI / 2 },
    { name: 'driven car', id: 'plaza-coupe', offset: [0, -.4, -4.2], size: [1.9, .8, 3.9], yaw: 0 },
  ])('scores only on visible contact with $name', async ({ id, offset, size, yaw }) => {
    const bytes = readFileSync('public/global/characters/foundry-sentinel.glb')
    const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
    const resolver = { loadModel: vi.fn().mockResolvedValue(gltf) } as unknown as DisposableAssetResolver
    const origin: Vec3 = [435, 7.3, -195]
    const root = await buildEntityMesh(
      { type: 'box', width: 3.5, height: 13.8, depth: 3 }, undefined,
      origin, [0, yaw, 0], [1, 1, 1], resolver, 'global-foundry-sentinel',
      [0, 0, 0], [0, Math.PI, 0], [14.3, 14.3, 14.3],
    )
    const motion = new ModelMotion(root)
    const socket = root.getObjectByName('R_StrikeSocket')!
    expect(socket).toBeDefined()
    const position: Vec3 = [origin[0] + offset[0]!, 1.3 + offset[1]!, origin[2] + offset[2]!]
    const target: Entity = {
      id, bodyType: 'static', position,
      ...(id === 'explorer-player' ? { characterRef: 'explorer-fast' } : { model: 'plaza-coupe' }),
      shape: { type: 'box', width: size[0]!, height: size[1]!, depth: size[2]! },
    }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    mesh.position.fromArray(position)
    const physicsWorld: RennWorld = { version: '1.0', world: {}, entities: [target] }
    const physics = await createPhysicsWorld(physicsWorld, [{ entity: target, mesh }])
    type Pose = { shoulder: number; elbow: number; waist: number; weight: number; target: Vec3 | null }
    let pose: Pose = { shoulder: 0, elbow: 0, waist: 0, weight: 0, target: null }
    let hits = 0, distanceAtHit = Infinity
    const fist = () => socket.getWorldPosition(new THREE.Vector3()).toArray() as Vec3
    const record = () => {
      hits++
      distanceAtHit = physics.getColliderPointDistance(id, fist()) ?? Infinity
    }
    const impact = vi.fn(() => { if (id === 'plaza-coupe') record() })
    const ctx = {
      entity: { id: 'baked-visual-nocturne-sentinel-west' }, dt: 1 / 60,
      getCurrentAvatar: () => id,
      getEntity: (key: string) => key === id ? target : undefined,
      getPosition: (key: string) => key === id ? position : origin,
      getForwardVector: () => [-Math.sin(yaw), 0, -Math.cos(yaw)],
      getModelPoint: () => fist(),
      getColliderPointDistance: (key: string, p: Vec3) => physics.getColliderPointDistance(key, p),
      getDamage: () => 0, setDamage: record, applyImpact: impact,
      setTransformerParam: (_id: string, _type: string, _name: string, value: Pose) => { pose = value },
    }
    try {
      for (let frame = 0; frame < 240 && !hits; frame++) {
        update(ctx)
        motion.setJoints(undefined, [{ nodeName: 'Waist', pitch: pose.waist },
          { nodeName: 'R_Shoulder', pitch: pose.shoulder }, { nodeName: 'R_Elbow', pitch: pose.elbow }])
        motion.setStrike(pose.target ? { position: pose.target, weight: pose.weight } : undefined)
        motion.advance(root.position, 1 / 60)
      }
      expect(hits).toBe(1)
      expect(impact).toHaveBeenCalledOnce()
      expect(distanceAtHit).toBeLessThanOrEqual(.20)
    } finally { physics.dispose() }
  })

  it.each(['explorer-player', 'plaza-coupe'])('runs the complete game loop against %s', async targetId => {
    const sentinel = world.entities.find((e: Entity) => e.id === 'baked-visual-nocturne-sentinel-west') as Entity
    const target: Entity = {
      id: targetId, bodyType: 'static', position: [435, targetId === 'plaza-coupe' ? .86 : 1.3, -199.2],
      ...(targetId === 'plaza-coupe' ? { model: 'plaza-coupe' } : { characterRef: 'explorer-fast' }),
      shape: { type: 'box', width: targetId === 'plaza-coupe' ? 1.9 : 1,
        height: targetId === 'plaza-coupe' ? .8 : 1.8, depth: targetId === 'plaza-coupe' ? 3.9 : 1 },
    }
    const floor: Entity = { id: 'floor', bodyType: 'static', position: [435, -.1, -195],
      shape: { type: 'box', width: 100, height: 1, depth: 100 } }
    const gltf = await new GLTFLoader().parseAsync(
      Uint8Array.from(readFileSync('public/global/characters/foundry-sentinel.glb')).buffer, '')
    const resolver = { loadModel: vi.fn().mockResolvedValue(gltf) } as unknown as DisposableAssetResolver
    const root = await buildEntityMesh(sentinel.shape, undefined, sentinel.position!, sentinel.rotation ?? [0, 0, 0],
      [1, 1, 1], resolver, sentinel.model, sentinel.modelPosition, sentinel.modelRotation, sentinel.modelScale)
    const loaded = [{ entity: sentinel, mesh: root }, ...[target, floor].map(entity => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
      mesh.position.fromArray(entity.position!)
      return { entity, mesh }
    })]
    const testWorld = { ...world, entities: [sentinel, target, floor] } as RennWorld
    const physics = await createPhysicsWorld(testWorld, loaded)
    const registry = RenderItemRegistry.create(loaded, physics, undefined, { current: targetId }, testWorld.transformers)
    const api = createRegistryGameAPI({ getRegistry: () => registry, getPhysicsWorld: () => physics,
      entities: testWorld.entities, timeRef: { current: 0 } })
    api.getCurrentAvatar = () => targetId
    const impulse = vi.spyOn(api, 'applyImpact')
    const scripts = new ScriptRunner(testWorld, api, () => null, loaded)
    let minGap = Infinity
    try {
      await new Promise(resolve => setTimeout(resolve, 0))
      for (let frame = 0; frame < 240; frame++) {
        registry.executeTransformers(1 / 60, undefined, frame)
        physics.step(1 / 60)
        registry.syncFromPhysics(1 / 60)
        scripts.runOnUpdate(1 / 60)
        const point = api.getModelPoint(sentinel.id, 'R_StrikeSocket')
        if (point) minGap = Math.min(minGap, api.getColliderPointDistance(targetId, point) ?? Infinity)
        if (api.getDamage() || impulse.mock.calls.length) break
      }
      if (targetId === 'plaza-coupe') {
        expect(impulse.mock.calls.length, `minimum gap ${minGap}, guard ${api.getPosition(sentinel.id)}`).toBe(1)
      }
      else expect(api.getDamage(), `minimum gap ${minGap}`).toBe(15)
    } finally { registry.clear(); physics.dispose() }
  })

  it('compares the fist with the interpolated target, including its rotation', async () => {
    const target: Entity = { id: 'moving-car', bodyType: 'kinematic', position: [0, 0, 0],
      shape: { type: 'box', width: 2, height: 2, depth: 8 } }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 8), new THREE.MeshBasicMaterial())
    const world: RennWorld = { version: '1.0', world: {}, entities: [target] }
    const loaded = [{ entity: target, mesh }]
    const physics = await createPhysicsWorld(world, loaded)
    const registry = RenderItemRegistry.create(loaded, physics)
    const api = createRegistryGameAPI({ getRegistry: () => registry, getPhysicsWorld: () => physics,
      entities: world.entities, timeRef: { current: 0 } })
    try {
      physics.step(1 / 60)
      // The visible pose is between physics steps, as in the browser.
      mesh.position.set(10, 0, 0)
      mesh.rotation.y = Math.PI / 2
      expect(physics.getColliderPointDistance(target.id, [13, 0, 0])).toBeGreaterThan(5)
      expect(api.getColliderPointDistance(target.id, [13, 0, 0])).toBeCloseTo(0)
      expect(api.getColliderPointDistance(target.id, [15, 0, 0])).toBeCloseTo(1)
      const impact = vi.spyOn(physics, 'applyImpact')
      api.applyImpact(target.id, [0, 10, 0], [13, 0, 0])
      const contact = impact.mock.calls[0]![2]
      expect(contact[0]).toBeCloseTo(0)
      expect(contact[1]).toBeCloseTo(0)
      expect(contact[2]).toBeCloseTo(3)
    } finally { registry.clear(); physics.dispose() }
  })
})
