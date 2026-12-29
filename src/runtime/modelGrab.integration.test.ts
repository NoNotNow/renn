import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from '@/physics/rapierPhysics'
import { createTransformerChain } from '@/transformers/transformerRegistry'
import type { Entity } from '@/types/world'
import type { TransformerDef } from '@/types/transformer'
import { RenderItemRegistry } from './renderItemRegistry'

beforeAll(async () => { await initRapier() })

describe('animated socket grab', () => {
  it('uses the world-scale socket, holds against drive output, and launches with the authored velocity', async () => {
    const physics = new PhysicsWorld([0, 0, 0])
    const owner: Entity = {
      id: 'owner', bodyType: 'kinematic', position: [0, 0, 0], scale: [2, 1, 1],
      shape: { type: 'box', width: 1, height: 1, depth: 1 },
    }
    const target: Entity = {
      id: 'target', bodyType: 'dynamic', position: [4.2, 0, 0], linearDamping: 0,
      shape: { type: 'box', width: 1, height: 1, depth: 1 },
    }
    const geometry = new THREE.BoxGeometry(1, 1, 1)
    const material = new THREE.MeshBasicMaterial()
    const ownerMesh = new THREE.Mesh(geometry, material)
    ownerMesh.scale.set(...owner.scale!)
    const socket = new THREE.Object3D()
    socket.name = 'Socket'
    socket.position.set(2, 0, 0)
    ownerMesh.add(socket)
    const targetMesh = new THREE.Mesh(geometry, material)
    targetMesh.position.set(...target.position!)
    const entities = [{ entity: owner, mesh: ownerMesh }, { entity: target, mesh: targetMesh }]
    try {
      for (const { entity, mesh } of entities) {
        physics.addEntity(entity, mesh)
        physics.syncBodyToCache(entity.id)
      }
      const registry = RenderItemRegistry.create(entities, physics)
      registry.get('owner')!.transformerChain = await createTransformerChain([{
        type: 'custom',
        code: `function transform(input, dt, params, state) {
          state.ticks = (state.ticks || 0) + 1;
          if (state.ticks === 3) {
            input.modelThrow = {targetId: "target", velocity: [30, 12, 0]};
            return {};
          }
          input.modelGrab = {targetId: "target", socketName: "Socket", reach: 0.4, preserveContact: true};
          return {};
        }`,
      }])
      registry.get('target')!.transformerChain = await createTransformerChain([{
        type: 'custom',
        code: `function transform(input, dt, params, state) {
          state.ticks = (state.ticks || 0) + 1;
          if (state.ticks < 2) return {};
          return {setPose: {position: [50, 0, 0], rotation: [0, 0, 0]}};
        }`,
      }])
      const dt = 1 / 60
      registry.executeTransformers(dt)
      expect(physics.getGrabbedEntityId('owner')).toBe('target')
      physics.step(dt)
      registry.syncFromPhysics(dt)
      expect(physics.getBody('target')!.translation().x).toBeCloseTo(4.2, 2)

      socket.position.y += 1
      registry.executeTransformers(dt)
      physics.step(dt)
      registry.syncFromPhysics(dt)
      expect(physics.getGrabbedEntityId('owner')).toBe('target')
      expect(physics.getBody('target')!.translation().x).toBeCloseTo(4.2, 1)
      expect(physics.getBody('target')!.translation().y).toBeGreaterThan(0.5)

      registry.executeTransformers(dt)
      expect(physics.getGrabbedEntityId('owner')).toBeUndefined()
      const body = physics.getBody('target')!
      expect(body.linvel().x).toBeCloseTo(30)
      expect(body.linvel().y).toBeCloseTo(12)
      expect(body.translation().x).toBeCloseTo(4.2, 1)
      physics.step(dt)
      expect(body.linvel().x).toBeCloseTo(30)
      expect(body.linvel().y).toBeCloseTo(12)
    } finally {
      physics.dispose()
      geometry.dispose()
      material.dispose()
    }
  })

  it('grabs the closest body in socket reach when the request names no target', async () => {
    const physics = new PhysicsWorld([0, 0, 0])
    const owner: Entity = {
      id: 'owner', bodyType: 'kinematic', position: [0, 0, 0], scale: [2, 1, 1],
      shape: { type: 'box', width: 1, height: 1, depth: 1 },
    }
    const near: Entity = {
      id: 'near', bodyType: 'dynamic', position: [4.15, 0, 0],
      shape: { type: 'box', width: 1, height: 1, depth: 1 },
    }
    const far: Entity = {
      id: 'far', bodyType: 'dynamic', position: [4.45, 0, 0],
      shape: { type: 'box', width: 1, height: 1, depth: 1 },
    }
    const outOfReach: Entity = {
      id: 'outOfReach', bodyType: 'dynamic', position: [9, 0, 0],
      shape: { type: 'box', width: 1, height: 1, depth: 1 },
    }
    const geometry = new THREE.BoxGeometry(1, 1, 1)
    const material = new THREE.MeshBasicMaterial()
    const ownerMesh = new THREE.Mesh(geometry, material)
    ownerMesh.scale.set(...owner.scale!)
    const socket = new THREE.Object3D()
    socket.name = 'Socket'
    socket.position.set(2, 0, 0)
    ownerMesh.add(socket)
    const entities = [{ entity: owner, mesh: ownerMesh }]
    for (const entity of [near, far, outOfReach]) {
      const mesh = new THREE.Mesh(geometry, material)
      mesh.position.set(...entity.position!)
      entities.push({ entity, mesh })
    }
    try {
      for (const { entity, mesh } of entities) {
        physics.addEntity(entity, mesh)
        physics.syncBodyToCache(entity.id)
      }
      const registry = RenderItemRegistry.create(entities, physics)
      registry.get('owner')!.transformerChain = await createTransformerChain([{
        type: 'custom',
        code: `function transform(input) {
          input.modelGrab = {socketName: "Socket", reach: 0.5, nearest: true};
          return {};
        }`,
      }])
      registry.executeTransformers(1 / 60)
      expect(physics.getGrabbedEntityId('owner')).toBe('near')
    } finally {
      physics.dispose()
      geometry.dispose()
      material.dispose()
    }
  })
})

describe('nearest model socket grabs', () => {
  it('keeps the original body attached as the socket moves, then releases and reacquires', async () => {
    const physics = new PhysicsWorld([0, 0, 0])
    const shape = { type: 'box' as const, width: 0.3, height: 0.3, depth: 0.3 }
    const entities: Entity[] = [
      { id: 'owner', bodyType: 'kinematic', position: [0, 0, 0], shape, transformers: ['grab'] },
      { id: 'first', bodyType: 'dynamic', position: [2, 0, 0], shape },
      { id: 'second', bodyType: 'dynamic', position: [2, 0, 2], shape },
    ]
    const loaded = entities.map(entity => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshBasicMaterial())
      mesh.position.fromArray(entity.position ?? [0, 0, 0])
      if (entity.id === 'owner') {
        const socket = new THREE.Object3D()
        socket.name = 'socket'
        socket.position.set(2, 0, 0)
        mesh.add(socket)
      }
      physics.addEntity(entity, mesh)
      return { entity, mesh }
    })
    const transformers: Record<string, TransformerDef> = {
      grab: {
        type: 'custom',
        code: `function transform(input) {
          if (input.frameIndex < 60 || input.frameIndex === 61)
            input.modelGrab = { socketName: 'socket', reach: 5, nearest: true };
          if (input.frameIndex === 62)
            input.modelGrab = { socketName: 'socket', reach: 5, targetId: 'first' };
          return {};
        }`,
      },
    }
    const registry = RenderItemRegistry.create(loaded, physics, undefined, { current: 'owner' }, transformers)
    const socket = loaded[0]!.mesh.getObjectByName('socket')!
    const step = (frame: number) => {
      registry.executeTransformers(1 / 60, undefined, frame)
      physics.step(1 / 60)
      registry.syncFromPhysics(1 / 60)
    }
    try {
      await registry.waitForTransformerInitialization()
      step(0)
      expect(physics.getGrabbedEntityId('owner')).toBe('first')
      for (let frame = 1; frame < 60; frame++) {
        socket.position.y = Math.min(1, frame / 30)
        step(frame)
        expect(physics.getGrabbedEntityId('owner')).toBe('first')
      }
      expect(physics.getBody('first')!.translation().y).toBeGreaterThan(0.7)
      expect(physics.getBody('second')!.translation().y).toBeCloseTo(0, 2)

      step(60)
      expect(physics.getGrabbedEntityId('owner')).toBeUndefined()
      socket.position.set(2, 0, 2)
      step(61)
      expect(physics.getGrabbedEntityId('owner')).toBe('second')
      step(62)
      expect(physics.getGrabbedEntityId('owner')).toBe('first')
      step(63)
      expect(physics.getGrabbedEntityId('owner')).toBeUndefined()
    } finally {
      registry.clear()
      physics.dispose()
      for (const { mesh } of loaded) {
        mesh.geometry.dispose()
        ;(mesh.material as THREE.Material).dispose()
      }
    }
  })
})
