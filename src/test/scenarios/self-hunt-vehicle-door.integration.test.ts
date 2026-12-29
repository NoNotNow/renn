import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { readFileSync } from 'node:fs'
import { beforeAll, expect, it } from 'vitest'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { initRapier, createPhysicsWorld } from '@/physics/rapierPhysics'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { AvatarSession } from '@/runtime/avatarSession'
import { createGameAPI } from '@/scripts/gameApi'
import type { Entity, RennWorld } from '@/types/world'

beforeAll(async () => { await initRapier() })
it('allows entry at the parked Plaza Coupe after settling in the authored world', async () => {
  const dir = 'public/exampleWorlds/self_hunt_rebuild'
  const original = resolveGlobalCharacters(JSON.parse(readFileSync(dir + '/world.json', 'utf8')) as RennWorld)
  const entities = original.entities.filter(e => e.id === 'ground' || e.id === 'explorer-player' ||
    (e.position && Math.hypot(e.position[0] - 2, e.position[2] + 22) < 14 && Math.abs(e.position[1]) < 8))
    .map(e => structuredClone(e))
  for (const entity of entities) delete entity.transformers
  const world: RennWorld = { version: '1.0', world: { ...original.world }, entities, scripts: {} }
  const car = entities.find(e => e.id === 'plaza-coupe')!
  const bytes = Uint8Array.from(readFileSync(dir + '/assets/plaza-coupe.glb')).buffer
  const gltf = await new GLTFLoader().parseAsync(bytes, '')
  const resolver = { loadModel: async () => gltf } as unknown as DisposableAssetResolver
  const loaded = await Promise.all(entities.map(async entity => {
    const mesh = entity.id === car.id
      ? await buildEntityMesh(entity.shape, undefined, entity.position!, entity.rotation!, entity.scale ?? [1,1,1],
        resolver, entity.model, entity.modelPosition, entity.modelRotation, entity.modelScale)
      : new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    if (entity.id !== car.id) {
      mesh.position.fromArray(entity.position ?? [0,0,0])
      mesh.rotation.set(...(entity.rotation ?? [0,0,0]))
    }
    return { entity, mesh }
  }))
  const physics = await createPhysicsWorld(world, loaded)
  const controlled = { current: 'explorer-player' as string | null }
  const registry = RenderItemRegistry.create(loaded, physics, () => null, controlled)
  const session = new AvatarSession({ entities, worldCamera: world.world.camera,
    getCameraController: () => null, controlledEntityIdRef: controlled })
  const api = createGameAPI(id => registry.getPosition(id), (id,x,y,z) => registry.setPosition(id,[x,y,z]),
    id => registry.getRotation(id), (id,x,y,z) => registry.setRotation(id,[x,y,z]),
    id => registry.getUpVector(id), id => registry.getForwardVector(id), () => physics, () => registry,
    entities, {current: 0}, undefined, undefined, session)
  try {
    for (let i=0; i<180; i++) {
      physics.step(1/60)
      registry.syncFromPhysics(1/60)
    }
    const velocity = physics.getLinearVelocity(car.id)!
    expect(Math.hypot(velocity[0], velocity[2])).toBeLessThan(.01)
    expect(Math.abs(velocity[1])).toBeGreaterThan(.5)
    expect(api.isVehicleStopped(car.id)).toBe(true)
    const door = api.getVehicleDoorPosition(car.id)!
    expect(door).toBeTruthy()
    registry.setPosition('explorer-player', door)
    session.setInteractionDown(true)
    const script = original.scripts?.['self-hunt-fox-encounter']
    if (!script || typeof script === 'string') throw new Error('Missing encounter script')
    const state = { hasKey: true, canBoard: true, nearVehicle: true, boarded: false,
      interactionWasDown: false, vehiclePhase: 'OnFoot' }
    const ctx = { ...api, dt: 1/60, selfHuntEncounter: state,
      getPosition: (id: string) => id === 'self-hunt-fox-guide' ? [0, 0, 0] : api.getPosition(id) }
    new Function('ctx', script.source)(ctx)
    expect(state.vehiclePhase).toBe('ApproachingDoor')
    const obstacle: Entity = { id: 'door-obstacle', bodyType: 'static',
      shape: { type: 'box', width: .8, height: 1.8, depth: .8 },
      position: [door[0], door[1], door[2]] }
    physics.addEntity(obstacle, new THREE.Mesh())
    physics.step(1/60)
    expect(api.getVehicleDoorPosition(car.id)).toBeNull()
    const pos = api.getPosition(car.id)!
    registry.setPosition(car.id, [pos[0], pos[1] + 10, pos[2]])
    physics.step(1/60)
    registry.syncFromPhysics(1/60)
    expect(api.isVehicleStopped(car.id)).toBe(false)
  } finally { physics.dispose(); for (const {mesh} of loaded) {
    mesh.geometry.dispose(); for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.dispose()
  } }
})
