import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { createGlobalCharacterPlacement, getGlobalCharacter, resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { createPhysicsWorld } from '@/physics/rapierPhysics'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import type { RawInput } from '@/types/transformer'
import type { Entity, RennWorld } from '@/types/world'

describe('shared guards in a new world', () => {
  it.each(['foundry-sentinel', 'nox-vine', 'tracked-hauler', 'surveyor', 'maintenance-drone'])(
    'moves the selected %s with its shared controls and collider', async ref => {
      const placement = createGlobalCharacterPlacement(ref, 'guard')
      const definition = getGlobalCharacter(ref).entity
      const height = definition.shape?.type === 'box' ? definition.shape.height : 2
      placement.position = [0, height / 2 + .05, 0]
      const world: RennWorld = resolveGlobalCharacters({ version: '1.0', world: { gravity: [0, -9.81, 0] },
        entities: [placement, { id: 'floor', bodyType: 'static', position: [0, -.5, 0],
          shape: { type: 'box', width: 200, height: 1, depth: 200 } }] })
      const entity = world.entities[0]!
      const files: Record<string, string> = {
        'global-foundry-sentinel': 'foundry-sentinel', 'global-nox-vine': 'nox-vine',
        'global-tracked-hauler': 'tracked-hauler',
        'global-surveyor': 'surveyor', 'global-maintenance-drone': 'maintenance-drone',
      }
      const resolver = { loadModel: async (id: string, loader: GLTFLoader) => loader.parseAsync(
        Uint8Array.from(readFileSync(`public/global/characters/${files[id]}.glb`)).buffer, '',
      ) } as unknown as DisposableAssetResolver
      const mesh = await buildEntityMesh(entity.shape, undefined, entity.position!, entity.rotation ?? [0, 0, 0],
        entity.scale ?? [1, 1, 1], resolver, entity.model, entity.modelPosition, entity.modelRotation, entity.modelScale)
      const floor = world.entities[1] as Entity
      const floorMesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
      floorMesh.position.fromArray(floor.position!)
      const loaded = [{ entity, mesh }, { entity: floor, mesh: floorMesh }]
      const physics = await createPhysicsWorld(world, loaded)
      const raw: RawInput = {
        keys: { w: true, s: false, a: false, d: false, space: false, shift: false,
          arrowUp: ref === 'maintenance-drone', arrowDown: false, arrowLeft: false, arrowRight: false },
        wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 }, lookYaw: 0,
      }
      const registry = RenderItemRegistry.create(loaded, physics, () => raw, { current: 'guard' }, world.transformers)
      try {
        await new Promise(resolve => setTimeout(resolve, 0))
        const start = mesh.position.clone()
        for (let frame = 0; frame < 60; frame++) {
          registry.executeTransformers(1 / 60, undefined, frame)
          physics.step(1 / 60)
          registry.syncFromPhysics(1 / 60)
        }
        expect(mesh.position.z).toBeLessThan(start.z - 1)
        if (ref === 'maintenance-drone') expect(mesh.position.y).toBeGreaterThan(start.y + 1)
        expect(registry.get('guard')?.modelMotion).toBeTruthy()
      } finally { registry.clear(); physics.dispose() }
    },
  )
})
