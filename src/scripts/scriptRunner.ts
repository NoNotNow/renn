import type * as THREE from 'three'
import type { RennWorld, Entity } from '@/types/world'
import type { GameAPI } from './gameApi'
import type { LoadedEntity } from '@/loader/loadWorld'
import type { ScriptCtx, OnSpawnCtx, OnUpdateCtx, OnCollisionCtx, OnTimerCtx, CollisionImpact } from './scriptCtx'
import {
  allocOnSpawnCtx,
  allocOnUpdateCtx,
  allocOnCollisionCtx,
  allocOnTimerCtx,
  ZERO_IMPACT,
  OTHER_REF_SYMBOL,
} from './scriptCtx'

import type { SnapshotScripts } from '@/gameTester/snapshot'

type HookFn = (ctx: ScriptCtx) => void

interface OnUpdateEntry {
  entityId: string
  fn: HookFn
  ctx: OnUpdateCtx
}

interface OnTimerEntry {
  scriptId: string
  entityId: string
  fn: HookFn
  ctx: OnTimerCtx
  interval: number
  elapsed: number
}

export class ScriptRunner {
  private readonly game: GameAPI
  private readonly checkpoint?: {
    contexts: { entityId: string; scriptId: string; ctx: ScriptCtx; baseline: Set<string> }[]
    vehicleAnimations: Map<string, NonNullable<SnapshotScripts['vehicleAnimations']>[number]>
  }
  private readonly hooks: Map<string, HookFn> = new Map()
  private readonly entityMap: Map<string, Entity> = new Map()
  private onUpdateEntries: OnUpdateEntry[] = []
  private onTimerEntries: OnTimerEntry[] = []
  private readonly onCollisionHooks: Map<string, Array<{ fn: HookFn; ctx: OnCollisionCtx }>> = new Map()
  private readonly onSpawnHooks: Map<string, Array<{ fn: HookFn; ctx: OnSpawnCtx }>> = new Map()

  constructor(
    world: RennWorld,
    game: GameAPI,
    getMeshById: (id: string) => THREE.Mesh | null,
    private entities: LoadedEntity[],
    trackGameTesterState = false,
  ) {
    this.game = game
    if (trackGameTesterState) {
      const vehicleAnimations = new Map<string, NonNullable<SnapshotScripts['vehicleAnimations']>[number]>()
      this.checkpoint = { contexts: [], vehicleAnimations }
      const animate = game.setVehicleAnimation?.bind(game)
      if (animate) game.setVehicleAnimation = (explorerId, vehicleId, clip, progress) => {
        const ok = animate(explorerId, vehicleId, clip, progress)
        if (ok) vehicleAnimations.set(explorerId, { explorerId, vehicleId, clip, progress })
        return ok
      }
      const clearAnimation = game.clearVehicleAnimation?.bind(game)
      if (clearAnimation) game.clearVehicleAnimation = (id) => {
        vehicleAnimations.delete(id)
        clearAnimation(id)
      }
    }
    void getMeshById
    for (const { entity } of this.entities) {
      this.entityMap.set(entity.id, entity)
    }
    this.registerScripts(world)
  }

  private trackContext<T extends ScriptCtx>(entityId: string, scriptId: string, ctx: T): T {
    this.checkpoint?.contexts.push({ entityId, scriptId, ctx, baseline: new Set(Object.keys(ctx)) })
    return ctx
  }

  private registerEntityScripts(entity: Entity, world: RennWorld): void {
    const scripts = world.scripts ?? {}
    const scriptIds = entity.scripts
    if (!scriptIds || !Array.isArray(scriptIds)) return
    for (const scriptId of scriptIds) {
      const def = scripts[scriptId]
      if (!def || typeof def === 'string') continue
      const fn = this.hooks.get(scriptId)
      if (!fn) continue
      switch (def.event) {
        case 'onSpawn': {
          const list = this.onSpawnHooks.get(entity.id) ?? []
          list.push({ fn, ctx: this.trackContext(entity.id, scriptId, allocOnSpawnCtx(this.game, entity)) })
          this.onSpawnHooks.set(entity.id, list)
          break
        }
        case 'onUpdate': {
          this.onUpdateEntries.push({
            entityId: entity.id,
            fn,
            ctx: this.trackContext(entity.id, scriptId, allocOnUpdateCtx(this.game, entity)),
          })
          break
        }
        case 'onCollision': {
          const list = this.onCollisionHooks.get(entity.id) ?? []
          list.push({ fn, ctx: this.trackContext(entity.id, scriptId, allocOnCollisionCtx(this.game, entity)) })
          this.onCollisionHooks.set(entity.id, list)
          break
        }
        case 'onTimer': {
          this.onTimerEntries.push({
            scriptId,
            entityId: entity.id,
            fn,
            ctx: this.trackContext(entity.id, scriptId, allocOnTimerCtx(this.game, entity, def.interval)),
            interval: def.interval,
            elapsed: 0,
          })
          break
        }
      }
    }
  }

  addEntity(entity: Entity, world: RennWorld): void {
    this.entityMap.set(entity.id, entity)
    this.entities.push({ entity, mesh: null! })
    this.registerEntityScripts(entity, world)
  }

  removeEntity(entityId: string): void {
    this.entityMap.delete(entityId)
    if (this.checkpoint) {
      this.checkpoint.vehicleAnimations.delete(entityId)
      const contexts = this.checkpoint.contexts
      for (let i = contexts.length - 1; i >= 0; i--) if (contexts[i]?.entityId === entityId) contexts.splice(i, 1)
    }
    this.entities = this.entities.filter(({ entity }) => entity.id !== entityId)
    this.onSpawnHooks.delete(entityId)
    this.onCollisionHooks.delete(entityId)
    this.onUpdateEntries = this.onUpdateEntries.filter((e) => e.entityId !== entityId)
    this.onTimerEntries = this.onTimerEntries.filter((e) => e.entityId !== entityId)
  }

  private registerScripts(world: RennWorld): void {
    const scripts = world.scripts ?? {}
    for (const [id, def] of Object.entries(scripts)) {
      const source = typeof def === 'string' ? def : def.source
      try {
        const fn = this.compileHook(id, source)
        this.hooks.set(id, fn)
      } catch (e) {
        console.warn(`[ScriptRunner] Failed to compile script "${id}":`, e)
      }
    }
    for (const { entity } of this.entities) {
      this.registerEntityScripts(entity, world)
    }
  }

  private compileHook(scriptId: string, source: string): HookFn {
    const dangerousPatterns = [
      /eval\s*\(/,
      /Function\s*\(/,
      /import\s*\(/,
      /require\s*\(/,
      /__proto__/,
      /constructor\s*\[/,
    ]
    for (const pattern of dangerousPatterns) {
      if (pattern.test(source)) {
        throw new Error(`Script "${scriptId}" contains potentially dangerous pattern: ${pattern}`)
      }
    }
    const wrappedSource = `
      "use strict";
      return (function(ctx) {
        ${source}
      });
    `
    try {
      const factory = new Function(wrappedSource)
      const run = factory() as (ctx: ScriptCtx) => void
      return (ctx: ScriptCtx) => {
        try {
          run(ctx)
        } catch (e) {
          console.warn(`[ScriptRunner] Runtime error in script "${scriptId}":`, e)
        }
      }
    } catch (e) {
      throw new Error(`Failed to compile script "${scriptId}": ${e}`)
    }
  }

  captureGameTesterState(): SnapshotScripts | null {
    if (!this.checkpoint) return null
    const unsupported: string[] = []
    const contexts = this.checkpoint.contexts.map(({ entityId, scriptId, ctx, baseline }) => {
      const values: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(ctx)) {
        if (baseline.has(key)) continue
        try {
          const json = JSON.stringify(value, (_key, item: unknown) => {
            if (typeof item === 'function' || typeof item === 'undefined' || typeof item === 'symbol' || typeof item === 'bigint' ||
              (typeof item === 'number' && !Number.isFinite(item)) ||
              (item && typeof item === 'object' && !Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null)) throw new Error('Unsupported script state')
            return item
          })
          Object.defineProperty(values, key, { value: JSON.parse(json), enumerable: true, writable: true })
        } catch { unsupported.push(`Unserializable script field ${entityId}/${scriptId}/${key}`) }
      }
      return { entityId, scriptId, values }
    })
    return {
      contexts, unsupported, vehicleAnimations: [...this.checkpoint.vehicleAnimations.values()].map(animation => ({ ...animation })),
      timers: this.onTimerEntries.map(({ entityId, scriptId, elapsed }) => ({ entityId, scriptId, elapsed })),
      score: this.game.getScore(), damage: this.game.getDamage(),
    }
  }

  restoreGameTesterState(state: SnapshotScripts): string[] {
    if (!this.checkpoint) return ['Game Tester script state tracking was not enabled']
    const warnings: string[] = [...(state.unsupported ?? [])]
    for (const saved of state.contexts ?? []) {
      const entry = this.checkpoint.contexts.find(c => c.entityId === saved.entityId && c.scriptId === saved.scriptId)
      if (!entry) { warnings.push(`Missing script context ${saved.entityId}/${saved.scriptId}`); continue }
      for (const [key, value] of Object.entries(saved.values)) {
        if (entry.baseline.has(key) || key === '__proto__' || key === 'constructor' || key === 'prototype') continue
        Object.defineProperty(entry.ctx, key, { value: JSON.parse(JSON.stringify(value)), enumerable: true, writable: true, configurable: true })
      }
    }
    for (const animation of state.vehicleAnimations ?? []) {
      if (!this.game.setVehicleAnimation(animation.explorerId, animation.vehicleId, animation.clip, animation.progress)) warnings.push(`Could not restore vehicle animation for ${animation.explorerId}`)
    }
    for (const entry of this.onTimerEntries) {
      const saved = state.timers.find(t => t.entityId === entry.entityId && t.scriptId === entry.scriptId)
      if (!saved || !Number.isFinite(saved.elapsed) || saved.elapsed < 0) {
        warnings.push(`Missing or invalid script timer ${entry.entityId}/${entry.scriptId}`)
      } else entry.elapsed = saved.elapsed
    }
    if (state.timers.length !== this.onTimerEntries.length) warnings.push('Script timer count differs')
    this.game.setScore(state.score)
    this.game.setDamage(state.damage)
    return warnings
  }

  runOnSpawn(entityId: string): void {
    const list = this.onSpawnHooks.get(entityId)
    if (!list) return
    for (const { fn, ctx } of list) {
      fn(ctx)
    }
  }

  runOnUpdate(dt: number, skipEntityIds?: ReadonlySet<string>): void {
    const skip = skipEntityIds
    for (const { entityId, fn, ctx } of this.onUpdateEntries) {
      if (skip?.has(entityId)) continue
      ctx.dt = dt
      fn(ctx)
    }
    for (const entry of this.onTimerEntries) {
      if (skip?.has(entry.entityId)) continue
      entry.elapsed += dt
      if (entry.elapsed >= entry.interval) {
        entry.elapsed -= entry.interval
        entry.fn(entry.ctx)
      }
    }
  }

  runOnCollision(
    entityId: string,
    otherId: string,
    impact?: CollisionImpact,
    skipEntityIds?: ReadonlySet<string>,
  ): void {
    if (skipEntityIds?.has(entityId)) return
    const list = this.onCollisionHooks.get(entityId)
    if (!list) return
    const other = this.entityMap.get(otherId)
    if (!other) return
    const impactData = impact ?? ZERO_IMPACT
    for (const { fn, ctx } of list) {
      ;(ctx as unknown as Record<symbol, { current: Entity }>)[OTHER_REF_SYMBOL].current = other
      ctx.impact.totalForce[0] = impactData.totalForce[0]
      ctx.impact.totalForce[1] = impactData.totalForce[1]
      ctx.impact.totalForce[2] = impactData.totalForce[2]
      ctx.impact.totalForceMagnitude = impactData.totalForceMagnitude
      ctx.impact.maxForceMagnitude = impactData.maxForceMagnitude
      ctx.impact.maxForceDirection[0] = impactData.maxForceDirection[0]
      ctx.impact.maxForceDirection[1] = impactData.maxForceDirection[1]
      ctx.impact.maxForceDirection[2] = impactData.maxForceDirection[2]
      fn(ctx)
    }
  }
}
