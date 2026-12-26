import { describe, it, expect, beforeAll } from 'vitest'
import * as THREE from 'three'
import { PhysicsWorld, initRapier, createPhysicsWorld } from './rapierPhysics'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import type { Entity, RennWorld } from '@/types/world'
import type { LoadedEntity } from '@/loader/loadWorld'

// Initialize Rapier before tests
beforeAll(async () => {
  await initRapier()
})

describe('PhysicsWorld', () => {
  it('creates a physics world with default gravity', () => {
    const pw = new PhysicsWorld()
    expect(pw).toBeDefined()
    pw.dispose()
  })

  it('creates a physics world with custom gravity', () => {
    const pw = new PhysicsWorld([0, -20, 0])
    expect(pw).toBeDefined()
    pw.dispose()
  })

  it('can change gravity after creation', () => {
    const pw = new PhysicsWorld()
    expect(() => pw.setGravity([0, -5, 0])).not.toThrow()
    pw.dispose()
  })

  it('adds a static entity', () => {
    const pw = new PhysicsWorld()
    const entity: Entity = {
      id: 'ground',
      bodyType: 'static',
      shape: { type: 'box', width: 10, height: 0.5, depth: 10 },
      position: [0, -0.25, 0],
    }
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(10, 0.5, 10),
      new THREE.MeshBasicMaterial()
    )
    
    expect(() => pw.addEntity(entity, mesh)).not.toThrow()
    expect(pw.getBody('ground')).toBeDefined()
    pw.dispose()
  })

  it('omits visual-only colliders and restores them on shape updates', () => {
    const pw = new PhysicsWorld()
    const entity: Entity = {
      id: 'foliage', bodyType: 'static', colliderEnabled: false,
      shape: { type: 'box', width: 1, height: 3, depth: 1 },
    }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 3, 1), new THREE.MeshBasicMaterial())
    pw.addEntity(entity, mesh)
    const body = pw.getBody(entity.id)!
    expect(body.numColliders()).toBe(0)
    pw.updateShape(entity.id, { ...entity, colliderEnabled: true }, mesh)
    expect(body.numColliders()).toBe(1)
    pw.updateShape(entity.id, entity, mesh)
    expect(body.numColliders()).toBe(0)
    pw.dispose()
  })

  it('keeps physics for hidden visuals', () => {
    const pw = new PhysicsWorld()
    const entity: Entity = {
      id: 'proxy', bodyType: 'static', visible: false,
      shape: { type: 'box', width: 1, height: 3, depth: 1 },
    }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 3, 1), new THREE.MeshBasicMaterial())
    pw.addEntity(entity, mesh)
    expect(pw.getBody(entity.id)?.numColliders()).toBe(1)
    pw.dispose()
  })

  it('adds a dynamic entity', () => {
    const pw = new PhysicsWorld()
    const entity: Entity = {
      id: 'ball',
      bodyType: 'dynamic',
      shape: { type: 'sphere', radius: 0.5 },
      position: [0, 5, 0],
      mass: 1,
      restitution: 0.5,
      friction: 0.3,
    }
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.5),
      new THREE.MeshBasicMaterial()
    )
    
    expect(() => pw.addEntity(entity, mesh)).not.toThrow()
    const body = pw.getBody('ball')
    expect(body).toBeDefined()
    expect(body?.isDynamic()).toBe(true)
    pw.dispose()
  })

  it('steps the physics simulation', () => {
    const pw = new PhysicsWorld()
    const entity: Entity = {
      id: 'ball',
      bodyType: 'dynamic',
      shape: { type: 'sphere', radius: 0.5 },
      position: [0, 5, 0],
    }
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.5),
      new THREE.MeshBasicMaterial()
    )
    pw.addEntity(entity, mesh)
    
    const initialY = pw.getBody('ball')?.translation().y
    expect(initialY).toBe(5)
    
    // Step physics multiple times
    for (let i = 0; i < 10; i++) {
      pw.step(1 / 60)
    }
    
    const newY = pw.getBody('ball')?.translation().y
    // Ball should have fallen due to gravity
    expect(newY).toBeLessThan(5)
    pw.dispose()
  })

  it('removeEntity clears body and collider maps', () => {
    const pw = new PhysicsWorld()
    const entity: Entity = {
      id: 'ball',
      bodyType: 'dynamic',
      shape: { type: 'sphere', radius: 0.5 },
      position: [0, 5, 0],
    }
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.5),
      new THREE.MeshBasicMaterial()
    )
    pw.addEntity(entity, mesh)
    expect(pw.getBody('ball')).toBeDefined()
    pw.removeEntity('ball')
    expect(pw.getBody('ball')).toBeUndefined()
    pw.dispose()
  })

  it('applies custom sleep after continuous low velocities when world.sleeping is configured', () => {
    const sleeping = {
      linearThreshold: 0.4,
      angularThreshold: 0.5,
      timeUntilSleep: 0.2,
    }
    const pw = new PhysicsWorld([0, 0, 0], sleeping)
    const entity: Entity = {
      id: 'box',
      bodyType: 'dynamic',
      shape: { type: 'box', width: 1, height: 1, depth: 1 },
      position: [0, 10, 0],
      mass: 1,
    }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    pw.addEntity(entity, mesh)
    pw.setLinearVelocity('box', 0, 0, 0)
    pw.setAngularVelocity('box', 0, 0, 0)

    const dt = 1 / 60
    const steps = Math.ceil(sleeping.timeUntilSleep / dt) + 3
    for (let i = 0; i < steps; i++) {
      pw.step(dt)
    }

    expect(pw.getBody('box')?.isSleeping()).toBe(true)
    pw.dispose()
  })

  it('enableBodyFromCulling refreshes cached transform so isSleeping is not stale before next step', () => {
    const sleeping = {
      linearThreshold: 0.4,
      angularThreshold: 0.5,
      timeUntilSleep: 0.2,
    }
    const pw = new PhysicsWorld([0, 0, 0], sleeping)
    const entity: Entity = {
      id: 'box',
      bodyType: 'dynamic',
      shape: { type: 'box', width: 1, height: 1, depth: 1 },
      position: [0, 10, 0],
      mass: 1,
    }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    pw.addEntity(entity, mesh)
    pw.setLinearVelocity('box', 0, 0, 0)
    pw.setAngularVelocity('box', 0, 0, 0)

    const dt = 1 / 60
    const steps = Math.ceil(sleeping.timeUntilSleep / dt) + 3
    for (let i = 0; i < steps; i++) {
      pw.step(dt)
    }

    expect(pw.getBody('box')?.isSleeping()).toBe(true)
    expect(pw.getCachedTransform('box')?.isSleeping).toBe(true)

    pw.disableBodyForCulling('box')
    for (let i = 0; i < 8; i++) {
      pw.step(dt)
    }
    expect(pw.getCachedTransform('box')?.isSleeping).toBe(true)

    pw.enableBodyFromCulling('box')
    expect(pw.getBody('box')?.isSleeping()).toBe(false)
    expect(pw.getCachedTransform('box')?.isSleeping).toBe(false)

    pw.dispose()
  })

  it('wakeDynamicAndRefreshTransformCache wakes sleeping dynamic body and updates cache', () => {
    const sleeping = {
      linearThreshold: 0.4,
      angularThreshold: 0.5,
      timeUntilSleep: 0.2,
    }
    const pw = new PhysicsWorld([0, 0, 0], sleeping)
    const entity: Entity = {
      id: 'box',
      bodyType: 'dynamic',
      shape: { type: 'box', width: 1, height: 1, depth: 1 },
      position: [0, 10, 0],
      mass: 1,
    }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    pw.addEntity(entity, mesh)
    pw.setLinearVelocity('box', 0, 0, 0)
    pw.setAngularVelocity('box', 0, 0, 0)

    const dt = 1 / 60
    const steps = Math.ceil(sleeping.timeUntilSleep / dt) + 3
    for (let i = 0; i < steps; i++) {
      pw.step(dt)
    }
    expect(pw.getBody('box')?.isSleeping()).toBe(true)
    expect(pw.getCachedTransform('box')?.isSleeping).toBe(true)

    pw.wakeDynamicAndRefreshTransformCache('box')
    expect(pw.getBody('box')?.isSleeping()).toBe(false)
    expect(pw.getCachedTransform('box')?.isSleeping).toBe(false)

    pw.dispose()
  })

  it('syncs physics to mesh transforms via registry', () => {
    const pw = new PhysicsWorld()
    const entity: Entity = {
      id: 'ball',
      bodyType: 'dynamic',
      shape: { type: 'sphere', radius: 0.5 },
      position: [0, 5, 0],
    }
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.5),
      new THREE.MeshBasicMaterial()
    )
    mesh.position.set(0, 5, 0)
    pw.addEntity(entity, mesh)

    const registry = RenderItemRegistry.create([{ entity, mesh }], pw)

    // Step physics
    for (let i = 0; i < 10; i++) {
      pw.step(1 / 60)
    }
    registry.syncFromPhysics()

    // Mesh position should be updated
    expect(mesh.position.y).toBeLessThan(5)
    pw.dispose()
  })

  it('sets entity position', () => {
    const pw = new PhysicsWorld()
    const entity: Entity = {
      id: 'box',
      bodyType: 'dynamic',
      shape: { type: 'box', width: 1, height: 1, depth: 1 },
      position: [0, 0, 0],
    }
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial()
    )
    pw.addEntity(entity, mesh)
    
    pw.setPosition('box', 5, 10, 15)
    
    const pos = pw.getBody('box')?.translation()
    expect(pos?.x).toBe(5)
    expect(pos?.y).toBe(10)
    expect(pos?.z).toBe(15)
    pw.dispose()
  })

  it('setLinearVelocity sets body linear velocity', () => {
    const pw = new PhysicsWorld([0, 0, 0])
    const entity: Entity = {
      id: 'ball',
      bodyType: 'dynamic',
      shape: { type: 'sphere', radius: 0.5 },
      position: [0, 0, 0],
    }
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.5),
      new THREE.MeshBasicMaterial()
    )
    pw.addEntity(entity, mesh)
    pw.applyImpulse('ball', 1, 2, 3)
    const before = pw.getBody('ball')?.linvel()
    expect(before?.x).not.toBe(0)
    pw.setLinearVelocity('ball', 0, 0, 0)
    const after = pw.getBody('ball')?.linvel()
    expect(after?.x).toBe(0)
    expect(after?.y).toBe(0)
    expect(after?.z).toBe(0)
    pw.dispose()
  })

  it('getLinearVelocity returns setLinearVelocity values for dynamic body', () => {
    const pw = new PhysicsWorld([0, 0, 0])
    const entity: Entity = {
      id: 'dyn',
      bodyType: 'dynamic',
      shape: { type: 'sphere', radius: 0.5 },
      position: [0, 0, 0],
    }
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.5),
      new THREE.MeshBasicMaterial()
    )
    pw.addEntity(entity, mesh)
    pw.setLinearVelocity('dyn', 1.25, -2, 3.5)
    expect(pw.getLinearVelocity('dyn')).toEqual([1.25, -2, 3.5])
    pw.dispose()
  })

  it('applies impulse to dynamic body', () => {
    const pw = new PhysicsWorld([0, 0, 0]) // No gravity for this test
    const entity: Entity = {
      id: 'ball',
      bodyType: 'dynamic',
      shape: { type: 'sphere', radius: 0.5 },
      position: [0, 0, 0],
    }
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.5),
      new THREE.MeshBasicMaterial()
    )
    pw.addEntity(entity, mesh)
    
    pw.applyImpulse('ball', 10, 0, 0)
    pw.step(1 / 60)
    
    const pos = pw.getBody('ball')?.translation()
    // Ball should have moved in x direction
    expect(pos?.x).toBeGreaterThan(0)
    pw.dispose()
  })

  it('applies entity.mass to dynamic trimesh via setMass when volume cannot be computed', () => {
    const pw = new PhysicsWorld()
    const entity: Entity = {
      id: 'trimesh-obj',
      bodyType: 'dynamic',
      shape: { type: 'trimesh', model: 'test-model' },
      position: [0, 0, 0],
      mass: 42,
    }
    const trimeshMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial()
    )
    trimeshMesh.userData.isTrimeshSource = true
    trimeshMesh.userData.trimeshScene = trimeshMesh

    pw.addEntity(entity, trimeshMesh)

    const body = pw.getBody('trimesh-obj')
    expect(body).toBeDefined()
    expect(body?.isDynamic()).toBe(true)
    expect(body?.mass()).toBe(42)
    pw.dispose()
  })

  it('creates trimesh collider when entity has modelRotation and modelScale', () => {
    const pw = new PhysicsWorld()
    const entity: Entity = {
      id: 'trimesh-rot',
      bodyType: 'static',
      shape: { type: 'trimesh', model: 'test-model' },
      position: [0, 0, 0],
      modelRotation: [0, Math.PI / 2, 0],
      modelScale: [2, 1, 1],
    }
    const trimeshMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial()
    )
    trimeshMesh.userData.isTrimeshSource = true
    trimeshMesh.userData.trimeshScene = trimeshMesh
    pw.addEntity(entity, trimeshMesh)
    const body = pw.getBody('trimesh-rot')
    expect(body).toBeDefined()
    pw.dispose()
  })

  it('creates colliders for different shapes', () => {
    const pw = new PhysicsWorld()
    
    const shapes: Array<{ entity: Entity; geometry: THREE.BufferGeometry }> = [
      {
        entity: { id: 'box', shape: { type: 'box', width: 2, height: 1, depth: 3 } },
        geometry: new THREE.BoxGeometry(2, 1, 3),
      },
      {
        entity: { id: 'sphere', shape: { type: 'sphere', radius: 1.5 } },
        geometry: new THREE.SphereGeometry(1.5),
      },
      {
        entity: { id: 'cylinder', shape: { type: 'cylinder', radius: 0.5, height: 2 } },
        geometry: new THREE.CylinderGeometry(0.5, 0.5, 2),
      },
      {
        entity: { id: 'capsule', shape: { type: 'capsule', radius: 0.3, height: 1.5 } },
        geometry: new THREE.CapsuleGeometry(0.3, 1.5 - 0.6),
      },
      {
        entity: { id: 'plane', shape: { type: 'plane' } },
        geometry: new THREE.PlaneGeometry(100, 100),
      },
    ]
    
    for (const { entity, geometry } of shapes) {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
      expect(() => pw.addEntity(entity, mesh)).not.toThrow()
      expect(pw.getBody(entity.id)).toBeDefined()
    }
    
    pw.dispose()
  })

  describe('isEntityTouchingAny', () => {
    it('returns false when entity has no collider', () => {
      const pw = new PhysicsWorld()
      expect(pw.isEntityTouchingAny('nonexistent')).toBe(false)
      pw.dispose()
    })

    it('returns false when entity is in the air with no other bodies', () => {
      const pw = new PhysicsWorld([0, -9.81, 0])
      const entity: Entity = {
        id: 'car',
        bodyType: 'dynamic',
        shape: { type: 'box', width: 2, height: 1, depth: 4 },
        position: [0, 10, 0],
        mass: 12,
      }
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(2, 1, 4),
        new THREE.MeshBasicMaterial()
      )
      pw.addEntity(entity, mesh)
      pw.step(1 / 60)
      expect(pw.isEntityTouchingAny('car')).toBe(false)
      pw.dispose()
    })

    it('returns true for both entities when two bodies are in contact', () => {
      const pw = new PhysicsWorld([0, -9.81, 0])
      const ground: Entity = {
        id: 'ground',
        bodyType: 'static',
        shape: { type: 'box', width: 20, height: 0.5, depth: 20 },
        position: [0, -0.25, 0],
      }
      const car: Entity = {
        id: 'car',
        bodyType: 'dynamic',
        shape: { type: 'box', width: 2, height: 1, depth: 4 },
        position: [0, 2, 0],
        mass: 12,
      }
      const groundMesh = new THREE.Mesh(
        new THREE.BoxGeometry(20, 0.5, 20),
        new THREE.MeshBasicMaterial()
      )
      const carMesh = new THREE.Mesh(
        new THREE.BoxGeometry(2, 1, 4),
        new THREE.MeshBasicMaterial()
      )
      pw.addEntity(ground, groundMesh)
      pw.addEntity(car, carMesh)
      for (let i = 0; i < 120; i++) {
        pw.step(1 / 60)
      }
      expect(pw.isEntityTouchingAny('car')).toBe(true)
      expect(pw.isEntityTouchingAny('ground')).toBe(true)
      pw.dispose()
    })
  })

  describe('getTouchingEntityIds', () => {
    it('returns [] when entity has no collider', () => {
      const pw = new PhysicsWorld()
      expect(pw.getTouchingEntityIds('nonexistent')).toEqual([])
      pw.dispose()
    })

    it('returns [] when entity is in the air with no other bodies', () => {
      const pw = new PhysicsWorld([0, -9.81, 0])
      const entity: Entity = {
        id: 'car',
        bodyType: 'dynamic',
        shape: { type: 'box', width: 2, height: 1, depth: 4 },
        position: [0, 10, 0],
        mass: 12,
      }
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(2, 1, 4),
        new THREE.MeshBasicMaterial()
      )
      pw.addEntity(entity, mesh)
      pw.step(1 / 60)
      expect(pw.getTouchingEntityIds('car')).toEqual([])
      pw.dispose()
    })

    it('returns the other entity id from each side when two bodies are in contact', () => {
      const pw = new PhysicsWorld([0, -9.81, 0])
      const ground: Entity = {
        id: 'ground',
        bodyType: 'static',
        shape: { type: 'box', width: 20, height: 0.5, depth: 20 },
        position: [0, -0.25, 0],
      }
      const car: Entity = {
        id: 'car',
        bodyType: 'dynamic',
        shape: { type: 'box', width: 2, height: 1, depth: 4 },
        position: [0, 2, 0],
        mass: 12,
      }
      const groundMesh = new THREE.Mesh(
        new THREE.BoxGeometry(20, 0.5, 20),
        new THREE.MeshBasicMaterial()
      )
      const carMesh = new THREE.Mesh(
        new THREE.BoxGeometry(2, 1, 4),
        new THREE.MeshBasicMaterial()
      )
      pw.addEntity(ground, groundMesh)
      pw.addEntity(car, carMesh)
      for (let i = 0; i < 120; i++) {
        pw.step(1 / 60)
      }
      expect(pw.getTouchingEntityIds('car').sort()).toEqual(['ground'])
      expect(pw.getTouchingEntityIds('ground').sort()).toEqual(['car'])
      pw.dispose()
    })

    it('returns unique ids only once per other entity', () => {
      const pw = new PhysicsWorld([0, -9.81, 0])
      const ground: Entity = {
        id: 'ground',
        bodyType: 'static',
        shape: { type: 'box', width: 20, height: 0.5, depth: 20 },
        position: [0, -0.25, 0],
      }
      const car: Entity = {
        id: 'car',
        bodyType: 'dynamic',
        shape: { type: 'box', width: 2, height: 1, depth: 4 },
        position: [0, 2, 0],
        mass: 12,
      }
      const groundMesh = new THREE.Mesh(
        new THREE.BoxGeometry(20, 0.5, 20),
        new THREE.MeshBasicMaterial()
      )
      const carMesh = new THREE.Mesh(
        new THREE.BoxGeometry(2, 1, 4),
        new THREE.MeshBasicMaterial()
      )
      pw.addEntity(ground, groundMesh)
      pw.addEntity(car, carMesh)
      for (let i = 0; i < 120; i++) {
        pw.step(1 / 60)
      }
      const fromCar = pw.getTouchingEntityIds('car')
      expect(fromCar).toEqual(['ground'])
      expect(new Set(fromCar).size).toBe(fromCar.length)
      pw.dispose()
    })
  })
})

describe('createPhysicsWorld', () => {
  it('creates physics world from RennWorld data', async () => {
    const world: RennWorld = {
      version: '1.0',
      world: {
        gravity: [0, -9.81, 0],
      },
      entities: [
        {
          id: 'ground',
          bodyType: 'static',
          shape: { type: 'plane' },
          position: [0, 0, 0],
        },
        {
          id: 'ball',
          bodyType: 'dynamic',
          shape: { type: 'sphere', radius: 0.5 },
          position: [0, 5, 0],
        },
      ],
    }
    
    const entities: LoadedEntity[] = world.entities.map((entity) => ({
      entity,
      mesh: new THREE.Mesh(
        new THREE.SphereGeometry(0.5),
        new THREE.MeshBasicMaterial()
      ),
    }))
    
    const pw = await createPhysicsWorld(world, entities)
    
    expect(pw).toBeDefined()
    expect(pw.getBody('ground')).toBeDefined()
    expect(pw.getBody('ball')).toBeDefined()
    
    pw.dispose()
  })
})

describe('PhysicsWorld.raycast', () => {
  it('hits a static box directly in front', () => {
    const pw = new PhysicsWorld()
    const wallEntity: Entity = {
      id: 'wall',
      bodyType: 'static',
      shape: { type: 'box', width: 2, height: 2, depth: 1 },
      position: [0, 0, -5],
    }
    pw.addEntity(wallEntity, new THREE.Mesh(new THREE.BoxGeometry(2, 2, 1), new THREE.MeshBasicMaterial()))
    pw.step(1 / 60) // Rapier needs a step to build broad-phase structures before raycasting

    const result = pw.raycast(0, 0, 0, 0, 0, -1, 20)
    expect(result.hit).toBe(true)
    expect(result.entityId).toBe('wall')
    expect(result.distance).toBeGreaterThan(0)
    expect(result.distance).toBeLessThan(20)
    pw.dispose()
  })

  it('returns no-hit when ray is aimed away', () => {
    const pw = new PhysicsWorld()
    const wallEntity: Entity = {
      id: 'wall',
      bodyType: 'static',
      shape: { type: 'box', width: 2, height: 2, depth: 1 },
      position: [0, 0, -5],
    }
    pw.addEntity(wallEntity, new THREE.Mesh(new THREE.BoxGeometry(2, 2, 1), new THREE.MeshBasicMaterial()))
    pw.step(1 / 60)

    const result = pw.raycast(0, 0, 0, 0, 0, 1, 20)
    expect(result.hit).toBe(false)
    expect(result.distance).toBe(0)
    expect(result.entityId).toBe('')
    pw.dispose()
  })

  it('returns no-hit for zero-length direction', () => {
    const pw = new PhysicsWorld()
    const result = pw.raycast(0, 0, 0, 0, 0, 0, 20)
    expect(result.hit).toBe(false)
    pw.dispose()
  })

  it('excludes the specified entity', () => {
    const pw = new PhysicsWorld()
    // Shooter at origin, target further in -Z
    const shooter: Entity = {
      id: 'shooter',
      bodyType: 'static',
      shape: { type: 'box', width: 1, height: 1, depth: 1 },
      position: [0, 0, 0],
    }
    const target: Entity = {
      id: 'target',
      bodyType: 'static',
      shape: { type: 'box', width: 2, height: 2, depth: 1 },
      position: [0, 0, -5],
    }
    pw.addEntity(shooter, new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()))
    pw.addEntity(target, new THREE.Mesh(new THREE.BoxGeometry(2, 2, 1), new THREE.MeshBasicMaterial()))
    pw.step(1 / 60)

    const resultExcluded = pw.raycast(0, 0, 0, 0, 0, -1, 20, 'shooter')
    expect(resultExcluded.hit).toBe(true)
    expect(resultExcluded.entityId).toBe('target')
    pw.dispose()
  })
})
