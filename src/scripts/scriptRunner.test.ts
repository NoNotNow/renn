import { describe, it, expect, vi } from 'vitest'
import * as THREE from 'three'
import { ScriptRunner } from './scriptRunner'
import type { RennWorld } from '@/types/world'
import type { GameAPI } from './gameApi'
import type { LoadedEntity } from '@/loader/loadWorld'

function createMockGameAPI(overrides?: Partial<GameAPI>): GameAPI {
  return {
    get time() {
      return 0
    },
    entities: [],
    getEntity: vi.fn().mockReturnValue(undefined),
    getPosition: vi.fn().mockReturnValue(null),
    getModelPoint: vi.fn().mockReturnValue(null),
    getColliderPointDistance: vi.fn().mockReturnValue(null),
    setPosition: vi.fn(),
    getRotation: vi.fn().mockReturnValue(null),
    setRotation: vi.fn(),
    getUpVector: vi.fn().mockReturnValue(null),
    getForwardVector: vi.fn().mockReturnValue(null),
    resetRotation: vi.fn(),
    addVectorToPosition: vi.fn(),
    setColor: vi.fn(),
    getColor: vi.fn().mockReturnValue(null),
    applyForce: vi.fn(),
    applyImpulse: vi.fn(),
    applyImpact: vi.fn(),
    getTouchingEntityIds: vi.fn().mockReturnValue([]),
    setTransformerEnabled: vi.fn(),
    setTransformerParam: vi.fn(),
    log: vi.fn(),
    snackbar: vi.fn(),
    setScore: vi.fn(),
    getScore: vi.fn().mockReturnValue(0),
    setDamage: vi.fn(),
    getDamage: vi.fn().mockReturnValue(0),
    getCurrentAvatar: vi.fn().mockReturnValue(null),
    isInteractionDown: vi.fn().mockReturnValue(false),
    getVehicleDoorPosition: vi.fn().mockReturnValue(null),
    getVehicleExitPosition: vi.fn().mockReturnValue(null),
    getVehicleSpeed: vi.fn().mockReturnValue(0),
    isVehicleStopped: vi.fn().mockReturnValue(true),
    setVehicleTransitionLock: vi.fn(),
    setVehicleAnimation: vi.fn().mockReturnValue(false),
    clearVehicleAnimation: vi.fn(),
    setCurrentAvatar: vi.fn().mockReturnValue(false),
    cycleAvatar: vi.fn(),
    raycast: vi.fn().mockReturnValue({ hit: false, distance: 0, entityId: '' }),
    ...overrides,
  }
}

function createMockWorld(overrides?: Partial<RennWorld>): RennWorld {
  return {
    version: '1.0',
    world: {},
    entities: [],
    scripts: {},
    ...overrides,
  }
}

function createLoadedEntities(world: RennWorld): LoadedEntity[] {
  return world.entities.map((entity) => ({
    entity,
    mesh: new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial()
    ),
  }))
}

describe('ScriptRunner', () => {
  it('creates a script runner instance', () => {
    const world = createMockWorld()
    const game = createMockGameAPI()
    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)

    const runner = new ScriptRunner(world, game, getMeshById, entities)
    expect(runner).toBeDefined()
  })

  it('compiles and runs onSpawn script', () => {
    const spawnCalled = vi.fn()

    const world = createMockWorld({
      entities: [
        {
          id: 'player',
          scripts: ['onSpawnScript'],
        },
      ],
      scripts: {
        onSpawnScript: { event: 'onSpawn', source: 'ctx.log(ctx.entity.id)' },
      },
    })
    world.entities = world.entities ?? []

    const game = {
      ...createMockGameAPI(),
      log: spawnCalled,
    } as unknown as GameAPI

    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)

    const runner = new ScriptRunner(world, game, getMeshById, entities)
    runner.runOnSpawn('player')

    expect(spawnCalled).toHaveBeenCalledWith('player')
  })

  it('compiles and runs onUpdate script', () => {
    const updateCalled = vi.fn()

    const world = createMockWorld({
      entities: [
        {
          id: 'player',
          scripts: ['onUpdateScript'],
        },
      ],
      scripts: {
        onUpdateScript: { event: 'onUpdate', source: 'ctx.log(ctx.entity.id, ctx.dt)' },
      },
    })
    world.entities = world.entities ?? []

    const game = {
      ...createMockGameAPI(),
      log: updateCalled,
    } as unknown as GameAPI

    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)

    const runner = new ScriptRunner(world, game, getMeshById, entities)
    runner.runOnUpdate(0.016)

    expect(updateCalled).toHaveBeenCalledWith('player', 0.016)
  })

  it('compiles and runs onCollision script', () => {
    const collisionCalled = vi.fn()

    const world = createMockWorld({
      entities: [
        { id: 'player', scripts: ['onCollisionScript'] },
        { id: 'enemy' },
      ],
      scripts: {
        onCollisionScript: { event: 'onCollision', source: 'ctx.log(ctx.entity.id, ctx.other.id)' },
      },
    })
    world.entities = world.entities ?? []

    const game = {
      ...createMockGameAPI(),
      log: collisionCalled,
    } as unknown as GameAPI

    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)

    const runner = new ScriptRunner(world, game, getMeshById, entities)
    runner.runOnCollision('player', 'enemy')

    expect(collisionCalled).toHaveBeenCalledWith('player', 'enemy')
  })

  it('passes impact (forces) to onCollision script when provided', () => {
    const collisionCalled = vi.fn()
    const world = createMockWorld({
      entities: [
        { id: 'player', scripts: ['onCollisionScript'] },
        { id: 'enemy' },
      ],
      scripts: {
        onCollisionScript: {
          event: 'onCollision',
          source:
            'ctx.log(ctx.entity.id, ctx.other.id, ctx.impact.totalForceMagnitude, ctx.impact.maxForceDirection[0])',
        },
      },
    })
    world.entities = world.entities ?? []
    const game = {
      ...createMockGameAPI(),
      log: collisionCalled,
    } as unknown as GameAPI
    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)
    const runner = new ScriptRunner(world, game, getMeshById, entities)
    const impact = {
      totalForce: [1, 2, 3] as [number, number, number],
      totalForceMagnitude: 10,
      maxForceMagnitude: 5,
      maxForceDirection: [0, 1, 0] as [number, number, number],
    }
    runner.runOnCollision('player', 'enemy', impact)
    expect(collisionCalled).toHaveBeenCalledWith('player', 'enemy', 10, 0)
  })

  it('handles missing script gracefully', () => {
    const world = createMockWorld({
      entities: [
        {
          id: 'player',
          scripts: ['nonExistentScript'],
        },
      ],
    })
    world.entities = world.entities ?? []

    const game = createMockGameAPI()
    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)

    const runner = new ScriptRunner(world, game, getMeshById, entities)

    expect(() => runner.runOnSpawn('player')).not.toThrow()
  })

  it('handles script compilation errors', () => {
    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const world = createMockWorld({
      scripts: {
        badScript: { event: 'onUpdate', source: 'this is not valid javascript {{{' },
      },
    })

    const game = createMockGameAPI()
    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)

    expect(() => new ScriptRunner(world, game, getMeshById, entities)).not.toThrow()
    expect(consoleSpy).toHaveBeenCalled()

    consoleSpy.mockRestore()
  })

  it('handles script runtime errors', () => {
    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const world = createMockWorld({
      entities: [
        {
          id: 'player',
          scripts: ['errorScript'],
        },
      ],
      scripts: {
        errorScript: { event: 'onUpdate', source: 'throw new Error("Runtime error!")' },
      },
    })
    world.entities = world.entities ?? []

    const game = createMockGameAPI()
    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)

    const runner = new ScriptRunner(world, game, getMeshById, entities)

    expect(() => runner.runOnUpdate(0.016)).not.toThrow()
    expect(consoleSpy).toHaveBeenCalled()

    consoleSpy.mockRestore()
  })

  it('runs onUpdate for multiple entities', () => {
    const updateCalled = vi.fn()

    const world = createMockWorld({
      entities: [
        { id: 'player', scripts: ['onUpdateScript'] },
        { id: 'enemy', scripts: ['onUpdateScript'] },
        { id: 'platform' },
      ],
      scripts: {
        onUpdateScript: { event: 'onUpdate', source: 'ctx.log(ctx.entity.id)' },
      },
    })
    world.entities = world.entities ?? []

    const game = {
      ...createMockGameAPI(),
      log: updateCalled,
    } as unknown as GameAPI

    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)

    const runner = new ScriptRunner(world, game, getMeshById, entities)
    runner.runOnUpdate(0.016)

    expect(updateCalled).toHaveBeenCalledTimes(2)
    expect(updateCalled).toHaveBeenCalledWith('player')
    expect(updateCalled).toHaveBeenCalledWith('enemy')
  })

  it('provides game API to scripts', () => {
    const world = createMockWorld({
      entities: [
        {
          id: 'player',
          scripts: ['moveScript'],
        },
      ],
      scripts: {
        moveScript: { event: 'onUpdate', source: 'ctx.setPosition("player", 1, 2, 3)' },
      },
    })
    world.entities = world.entities ?? []

    const game = createMockGameAPI()
    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)

    const runner = new ScriptRunner(world, game, getMeshById, entities)
    runner.runOnUpdate(0.016)

    expect(game.setPosition).toHaveBeenCalledWith('player', 1, 2, 3)
  })

  it('runs onTimer script when interval elapsed', () => {
    const timerCalled = vi.fn()

    const world = createMockWorld({
      entities: [
        {
          id: 'player',
          scripts: ['timerScript'],
        },
      ],
      scripts: {
        timerScript: { event: 'onTimer', interval: 0.5, source: 'ctx.log(ctx.entity.id, ctx.interval)' },
      },
    })
    world.entities = world.entities ?? []

    const game = {
      ...createMockGameAPI(),
      log: timerCalled,
    } as unknown as GameAPI

    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)

    const runner = new ScriptRunner(world, game, getMeshById, entities)

    runner.runOnUpdate(0.2)
    expect(timerCalled).not.toHaveBeenCalled()
    runner.runOnUpdate(0.2)
    expect(timerCalled).not.toHaveBeenCalled()
    runner.runOnUpdate(0.2)
    expect(timerCalled).toHaveBeenCalledWith('player', 0.5)
    timerCalled.mockClear()
    runner.runOnUpdate(0.5)
    expect(timerCalled).toHaveBeenCalledWith('player', 0.5)
  })

  it('ctx.getPosition() and ctx.entity.getPosition() use current entity id when id omitted', () => {
    const world = createMockWorld({
      entities: [
        {
          id: 'player',
          scripts: ['poseScript'],
        },
      ],
      scripts: {
        poseScript: {
          event: 'onUpdate',
          source: `
            ctx.getPosition();
            ctx.entity.getPosition();
            ctx.getRotation();
            ctx.entity.getRotation();
          `,
        },
      },
    })
    world.entities = world.entities ?? []

    const game = createMockGameAPI()
    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)

    const runner = new ScriptRunner(world, game, getMeshById, entities)
    runner.runOnUpdate(0.016)

    expect(game.getPosition).toHaveBeenCalledWith('player')
    expect(game.getRotation).toHaveBeenCalledWith('player')
    expect(game.getPosition).toHaveBeenCalledTimes(2)
    expect(game.getRotation).toHaveBeenCalledTimes(2)
  })

  it('ctx.entity.touching.empty and touching.list use getTouchingEntityIds and getEntity', () => {
    const worldEntities = [
      { id: 'player', scripts: ['touchScript'] },
      { id: 'wall', name: 'Wall' },
    ]
    const world = createMockWorld({
      entities: worldEntities,
      scripts: {
        touchScript: {
          event: 'onUpdate',
          source: `
            ctx.log(ctx.entity.touching.empty, ctx.entity.touching.list.map((e) => e.id).join(','));
          `,
        },
      },
    })
    world.entities = world.entities ?? []

    const getTouching = vi.fn().mockReturnValue(['wall'])
    const game = createMockGameAPI({
      entities: worldEntities,
      getEntity: vi.fn((id: string) => worldEntities.find((e) => e.id === id)),
      getTouchingEntityIds: getTouching,
    })
    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)
    const runner = new ScriptRunner(world, game, getMeshById, entities)
    runner.runOnUpdate(0.016)

    expect(getTouching).toHaveBeenCalledWith('player')
    expect(game.log).toHaveBeenCalledWith(false, 'wall')

    getTouching.mockReturnValue([])
    runner.runOnUpdate(0.016)
    expect(game.log).toHaveBeenLastCalledWith(true, '')
  })

  it('ctx.other has same API as ctx.entity (getPosition, getUpVector, detect.isUpright)', () => {
    const world = createMockWorld({
      entities: [
        { id: 'player', scripts: ['collScript'] },
        { id: 'enemy' },
      ],
      scripts: {
        collScript: {
          event: 'onCollision',
          source: `
            ctx.other.getPosition();
            ctx.other.getUpVector();
            ctx.other.detect.isUpright();
          `,
        },
      },
    })
    world.entities = world.entities ?? []
    const game = createMockGameAPI()
    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)
    const runner = new ScriptRunner(world, game, getMeshById, entities)
    runner.runOnCollision('player', 'enemy')
    expect(game.getPosition).toHaveBeenCalledWith('enemy')
    expect(game.getUpVector).toHaveBeenCalledWith('enemy')
    // getUpVector called once by ctx.other.getUpVector(), once by ctx.other.detect.isUpright()
    expect(game.getUpVector).toHaveBeenCalledTimes(2)
  })

  it('ctx.setColor and ctx.other.setColor call game.setColor with correct args', () => {
    const world = createMockWorld({
      entities: [
        { id: 'player', scripts: ['colorScript'] },
        { id: 'enemy' },
      ],
      scripts: {
        colorScript: {
          event: 'onCollision',
          source: `
            ctx.setColor(ctx.entity.id, 1, 0, 0);
            ctx.other.setColor(0, 1, 0);
          `,
        },
      },
    })
    world.entities = world.entities ?? []
    const game = createMockGameAPI()
    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)
    const runner = new ScriptRunner(world, game, getMeshById, entities)
    runner.runOnCollision('player', 'enemy')
    expect(game.setColor).toHaveBeenCalledWith('player', 1, 0, 0)
    expect(game.setColor).toHaveBeenCalledWith('enemy', 0, 1, 0)
  })

  it('ctx.getColor and ctx.entity.getColor and ctx.other.getColor call game.getColor with correct id', () => {
    const world = createMockWorld({
      entities: [
        { id: 'player', scripts: ['getColorScript'] },
        { id: 'enemy' },
      ],
      scripts: {
        getColorScript: {
          event: 'onCollision',
          source: `
            ctx.getColor(ctx.entity.id);
            ctx.entity.getColor();
            ctx.other.getColor();
          `,
        },
      },
    })
    world.entities = world.entities ?? []
    const game = createMockGameAPI()
    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)
    const runner = new ScriptRunner(world, game, getMeshById, entities)
    runner.runOnCollision('player', 'enemy')
    expect(game.getColor).toHaveBeenCalledWith('player')
    expect(game.getColor).toHaveBeenCalledWith('player')
    expect(game.getColor).toHaveBeenCalledWith('enemy')
    expect(game.getColor).toHaveBeenCalledTimes(3)
  })

  it('ctx.getScore and ctx.getDamage call game getters', () => {
    const getScore = vi.fn().mockReturnValue(5)
    const getDamage = vi.fn().mockReturnValue(7)
    const world = createMockWorld({
      entities: [{ id: 'player', scripts: ['hudReadScript'] }],
      scripts: {
        hudReadScript: {
          event: 'onUpdate',
          source: 'ctx.getScore(); ctx.getDamage();',
        },
      },
    })
    world.entities = world.entities ?? []
    const game = createMockGameAPI({ getScore, getDamage })
    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)
    const runner = new ScriptRunner(world, game, getMeshById, entities)
    runner.runOnUpdate(0.016)
    expect(getScore).toHaveBeenCalled()
    expect(getDamage).toHaveBeenCalled()
  })

  it('ctx.addVectorToPosition with resetVelocity true passes 5th arg to game', () => {
    const world = createMockWorld({
      entities: [{ id: 'player', scripts: ['moveScript'] }],
      scripts: {
        moveScript: {
          event: 'onUpdate',
          source: 'ctx.addVectorToPosition(undefined, 10, 20, 30, true)',
        },
      },
    })
    world.entities = world.entities ?? []
    const game = createMockGameAPI()
    const getMeshById = vi.fn()
    const entities = createLoadedEntities(world)
    const runner = new ScriptRunner(world, game, getMeshById, entities)
    runner.runOnUpdate(0.016)
    expect(game.addVectorToPosition).toHaveBeenCalledWith('player', 10, 20, 30, true)
  })
})

describe('game tester script checkpoint', () => {
  it('leaves default script sessions uninstrumented', () => {
    const world = createMockWorld({ entities: [{ id: 'actor', scripts: ['update'] }], scripts: { update: { event: 'onUpdate', source: 'ctx.log(ctx.entity.id)' } } })
    const game = createMockGameAPI()
    const animate = game.setVehicleAnimation
    const clear = game.clearVehicleAnimation
    const runner = new ScriptRunner(world, game, vi.fn(), createLoadedEntities(world))
    runner.runOnUpdate(.1)
    expect(game.log).toHaveBeenCalledWith('actor')
    expect(game.setVehicleAnimation).toBe(animate)
    expect(game.clearVehicleAnimation).toBe(clear)
    expect(runner.captureGameTesterState()).toBeNull()
  })

  it('restores custom context and timer phase into a fresh runner without replaying onSpawn', () => {
    const world = createMockWorld({
      entities: [{ id: 'actor', scripts: ['spawn', 'update', 'timer'] }],
      scripts: {
        spawn: { event: 'onSpawn', source: 'ctx.log("spawn")' },
        update: { event: 'onUpdate', source: 'ctx.encounter ??= { boarded: true, steps: 0 }; ctx.encounter.steps++; ctx.log(ctx.encounter.steps)' },
        timer: { event: 'onTimer', interval: 1, source: 'ctx.log("timer")' },
      },
    })
    const original = new ScriptRunner(world, createMockGameAPI(), vi.fn(), createLoadedEntities(world), true)
    original.runOnSpawn('actor')
    original.runOnUpdate(.7)
    const state = original.captureGameTesterState()!
    const log = vi.fn()
    const restoredGame = createMockGameAPI({ log })
    const restored = new ScriptRunner(world, restoredGame, vi.fn(), createLoadedEntities(world), true)
    expect(restored.restoreGameTesterState(state)).toEqual([])
    restored.runOnUpdate(.4)
    expect(log.mock.calls).toEqual([[2], ['timer']])
    expect(restored.captureGameTesterState()?.contexts?.find(item => item.scriptId === 'update')?.values).toEqual({ encounter: { boarded: true, steps: 2 } })
    expect(state.contexts?.find(item => item.scriptId === 'update')?.values).toEqual({ encounter: { boarded: true, steps: 1 } })
  })
})
