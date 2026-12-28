/**
 * Phase 6 measurement probe: cost and replay fidelity of game-tester checkpoints.
 *
 * Run: npx tsx tools/game-tester-replay-probe.ts
 * Variants (env):
 *   REPLAY_PROBE_WORLD=<path>     -> other world document (default self_hunt_rebuild)
 *   REPLAY_PROBE_CONTROLLED=<id>  -> controlled avatar entity id
 *   REPLAY_PROBE_SCRIPTS=0        -> no Play script runtime (transformers + physics only)
 *   REPLAY_PROBE_TICKS=2100       -> reference run length in sim ticks (dt = 1/60)
 *   REPLAY_PROBE_CHECKPOINTS=300,900,1500
 *   REPLAY_PROBE_VERBOSE=1        -> per-restore warnings
 *
 * Measures, on a real shipped world:
 *  - serialized snapshot size, entity count, size breakdown
 *  - wall time for one capture, one JSON.stringify, one pose read, one step,
 *    one fresh-host restore
 *  - drift of a restored checkpoint against an uninterrupted reference run, plus a
 *    second independent reference run as the determinism baseline
 *  - heap cost of holding a full ring buffer (needs `node --expose-gc --import tsx`)
 *
 * Every run starts from the shipped document (no carried-over state).
 */

import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { prepareWorldForLogicVerification } from '../src/agent/prepareWorldForLogicVerification'
import { resolveStageCodeReferencesForVerification } from '../src/agent/stageCodeReferenceVerification'
import { LogicVerificationHost, buildScriptedRawInput } from '../src/agent/logicVerificationHost'
import {
  captureGameTesterHeadless,
  restoreGameTesterHeadless,
} from '../src/gameTester/headless/gameTesterHeadless'
import type { GameTesterSnapshot } from '../src/gameTester/snapshot'
import type { RennWorld } from '../src/types/world'

const WORLD_PATH = process.env.REPLAY_PROBE_WORLD
  ?? new URL('../public/exampleWorlds/self_hunt_rebuild/world.json', import.meta.url).pathname
const WORLD_ID = process.env.REPLAY_PROBE_WORLD_ID
  ?? (WORLD_PATH.split('/').at(-2) ?? 'world')
const CONTROLLED_ENTITY = process.env.REPLAY_PROBE_CONTROLLED ?? 'explorer-player'
const WITH_SCRIPTS = process.env.REPLAY_PROBE_SCRIPTS !== '0'
const VERBOSE = process.env.REPLAY_PROBE_VERBOSE === '1'

const RING_HZ = [4, 10]
const RING_SECONDS = [10, 30]
const DRIFT_DELAYS = [1, 10, 30, 60, 120, 300, 600, 900, 1800, 2400]

const mib = (value: number) => Number((value / (1024 * 1024)).toFixed(1))
const ms = (value: number) => Number(value.toFixed(1))
const exp = (value: number | null) =>
  value !== null && Number.isFinite(value) ? Number(value.toExponential(2)) : null
const bytes = (text: string) => Buffer.byteLength(text, 'utf8')
const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : Number.NaN)

function loadWorld(): { world: RennWorld; sourceBytes: number; loadMs: number } {
  const started = performance.now()
  const raw = readFileSync(WORLD_PATH, 'utf8')
  const world = resolveStageCodeReferencesForVerification(
    prepareWorldForLogicVerification(JSON.parse(raw) as unknown, { inPlace: true }),
  ) as RennWorld
  return { world, sourceBytes: bytes(raw), loadMs: performance.now() - started }
}

/** Deterministic input script: same function, same step index => same input in every run. */
function inputAt(stepIndex: number) {
  const phase = stepIndex % 240
  return buildScriptedRawInput({
    w: true,
    a: phase >= 60 && phase < 120,
    d: phase >= 150 && phase < 210,
    shift: phase >= 120 && phase < 150,
  })
}

async function createHost(world: RennWorld, dt: number) {
  const started = performance.now()
  const host = await LogicVerificationHost.create({
    world,
    dt,
    controlledEntityId: CONTROLLED_ENTITY,
    ...(WITH_SCRIPTS ? { gameTesterScripts: 'run' as const } : {}),
  })
  return { host, createMs: performance.now() - started }
}

/**
 * Cheap pose read from the authoritative source used by the tester capture
 * (`captureSnapshotEntities` reads Rapier bodies, `LogicVerificationHost.snapshot()`
 * reports the origin for render items whose pose was never written back).
 */
function poseMap(host: LogicVerificationHost, filter?: Iterable<string>) {
  const { registry, physicsWorld } = host.getLiveSceneConfig()
  const map = new Map<string, readonly number[]>()
  for (const id of filter ?? registry.getAllPoses().keys()) {
    const body = physicsWorld.getBody(id)
    if (body) {
      const t = body.translation()
      map.set(id, [t.x, t.y, t.z])
      continue
    }
    const position = registry.getPosition(id)
    if (position) map.set(id, [position[0], position[1], position[2]])
  }
  return map
}

const dist = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!)

const delta = (a: readonly number[], b: readonly number[]) =>
  [Number((a[0]! - b[0]!).toFixed(4)), Number((a[1]! - b[1]!).toFixed(4)), Number((a[2]! - b[2]!).toFixed(4))]

/** Entities the registry reports at the origin although the document places them elsewhere. */
function atOrigin(value: readonly number[]) {
  return Math.abs(value[0]!) < 1e-9 && Math.abs(value[1]!) < 1e-9 && Math.abs(value[2]!) < 1e-9
}

/** Entities a script parked far below the map (self_hunt_rebuild uses y = -1000). */
const isParked = (position: readonly number[]) => position[1]! < -500

function worstDeltas(
  actual: Map<string, readonly number[]>,
  expected: Map<string, readonly number[]>,
  limit = 5,
) {
  const rows: Array<{ id: string; errorM: number; delta: number[] }> = []
  for (const [id, a] of actual) {
    const b = expected.get(id)
    if (!b) continue
    rows.push({ id, errorM: Number(dist(a, b).toExponential(2)), delta: delta(a, b) })
  }
  return rows.sort((x, y) => y.errorM - x.errorM).slice(0, limit)
}

function maxError(actual: Map<string, readonly number[]>, expected: Map<string, readonly number[]>): number {
  let max = 0
  for (const [id, a] of actual) {
    const b = expected.get(id)
    if (!b) continue
    max = Math.max(max, dist(a, b))
  }
  return max
}

function velocityError(snapshot: GameTesterSnapshot, expected: GameTesterSnapshot): number {
  const expectedById = new Map(expected.simulation.entities.map(entity => [entity.id, entity]))
  let max = 0
  for (const entity of snapshot.simulation.entities) {
    const other = expectedById.get(entity.id)
    if (!entity.linearVelocity || !other?.linearVelocity) continue
    max = Math.max(max, Math.hypot(
      entity.linearVelocity[0]! - other.linearVelocity[0]!,
      entity.linearVelocity[1]! - other.linearVelocity[1]!,
      entity.linearVelocity[2]! - other.linearVelocity[2]!,
    ))
  }
  return max
}

type Checkpoint = { tick: number; snapshot: GameTesterSnapshot; jsonBytes: number; captureMs: number }

async function main(): Promise<void> {
  const loaded = loadWorld()
  const world = loaded.world
  const referenceTicks = Number(process.env.REPLAY_PROBE_TICKS ?? 2100)
  const checkpointTicks = (process.env.REPLAY_PROBE_CHECKPOINTS ?? '300,900,1500')
    .split(',')
    .map(value => Number(value.trim()))
    .filter(value => Number.isFinite(value) && value > 0 && value < referenceTicks)

  const documentPositions = new Map<string, readonly number[]>(
    world.entities.map(entity => [entity.id, entity.position as readonly number[]] as const),
  )

  // Candidate entities that can move: non-static bodies plus anything script-driven.
  const candidates = new Set<string>([CONTROLLED_ENTITY])
  for (const entity of world.entities) {
    if (entity.bodyType === 'dynamic' || entity.bodyType === 'kinematic') candidates.add(entity.id)
    if (entity.scripts?.length) candidates.add(entity.id)
  }

  // --- A. host creation, capture cost, size breakdown --------------------------
  const probe = await createHost(world, 1 / 60)
  const dt = probe.host.getDt()
  const createSamples: number[] = [probe.createMs]
  const captureSamples: number[] = []
  const stringifySamples: number[] = []
  const poseReadSamples: number[] = []
  let snapshot = captureGameTesterHeadless(probe.host, { worldId: WORLD_ID })
  let snapshotJson = JSON.stringify(snapshot)
  for (let i = 0; i < 5; i++) {
    const captureStart = performance.now()
    snapshot = captureGameTesterHeadless(probe.host, { worldId: WORLD_ID })
    captureSamples.push(performance.now() - captureStart)
    const stringifyStart = performance.now()
    snapshotJson = JSON.stringify(snapshot)
    stringifySamples.push(performance.now() - stringifyStart)
  }
  const stepSamples: number[] = []
  for (let i = 0; i < 40; i++) {
    const started = performance.now()
    probe.host.runSteps(1, ({ stepIndex }) => inputAt(stepIndex))
    stepSamples.push(performance.now() - started)
    if (i >= 20) {
      const poseStart = performance.now()
      poseMap(probe.host)
      poseReadSamples.push(performance.now() - poseStart)
    }
  }
  probe.host.dispose()

  const snapshotBytes = bytes(snapshotJson)
  const entityCount = snapshot.simulation.entities.length
  const entitiesBytes = bytes(JSON.stringify(snapshot.simulation.entities))
  const transformersBytes = bytes(JSON.stringify(snapshot.simulation.transformers ?? []))
  const scriptsBytes = bytes(JSON.stringify(snapshot.simulation.scripts ?? null))
  const simulationBytes = bytes(JSON.stringify(snapshot.simulation))
  // Second variant: only bodies that can actually move (dynamic + kinematic).
  const movingBodyIds = new Set(
    world.entities
      .filter(entity => entity.bodyType === 'dynamic' || entity.bodyType === 'kinematic')
      .map(entity => entity.id),
  )
  const filteredSnapshot = {
    ...snapshot,
    simulation: {
      ...snapshot.simulation,
      entities: snapshot.simulation.entities.filter(entity => movingBodyIds.has(entity.id)),
    },
  }
  const filteredBytes = bytes(JSON.stringify(filteredSnapshot))

  // --- B. reference run with per-tick pose history for the moving candidates ---
  const reference = await createHost(world, dt)
  createSamples.push(reference.createMs)
  const refHost = reference.host
  const checkpoints: Checkpoint[] = []
  const history = new Map<number, Map<string, readonly number[]>>()
  const movingIds = new Set<string>()
  const firstPoses = poseMap(refHost, candidates)
  let referenceFinalAll: Map<string, readonly number[]>
  let referenceFinalSnapshot: GameTesterSnapshot
  const referenceRunStart = performance.now()
  try {
    for (let tick = 1; tick <= referenceTicks; tick++) {
      refHost.runSteps(1, ({ stepIndex }) => inputAt(stepIndex))
      if (checkpointTicks.includes(tick)) {
        const captureStart = performance.now()
        const taken = captureGameTesterHeadless(refHost, { worldId: WORLD_ID })
        checkpoints.push({
          tick,
          snapshot: taken,
          jsonBytes: bytes(JSON.stringify(taken)),
          captureMs: performance.now() - captureStart,
        })
      }
      history.set(tick, poseMap(refHost, candidates))
    }
    referenceFinalAll = poseMap(refHost)
    referenceFinalSnapshot = captureGameTesterHeadless(refHost, { worldId: WORLD_ID })
    for (const [id, position] of history.get(referenceTicks)!) {
      const start = firstPoses.get(id)
      if (start && dist(start, position) > 0) movingIds.add(id)
    }
  } finally {
    refHost.dispose()
  }
  const referenceRunMs = performance.now() - referenceRunStart

  // --- C. determinism baseline: second independent run, no restore -------------
  // Same world, same input script, no checkpoint. Anything non-zero here is the
  // world's own non-determinism and therefore the floor for any replay.
  const baseline = await createHost(world, dt)
  createSamples.push(baseline.createMs)
  const baselineCurve: number[] = []
  let baselineCross1mm: number | null = null
  let baselineCross1cm: number | null = null
  let baselineVelocityError: number
  let baselineFinal: Map<string, readonly number[]>
  try {
    for (let tick = 1; tick <= referenceTicks; tick++) {
      baseline.host.runSteps(1, ({ stepIndex }) => inputAt(stepIndex))
      const actual = poseMap(baseline.host, movingIds)
      const expected = history.get(tick)!
      let tickMax = 0
      for (const [id, a] of actual) {
        const b = expected.get(id)
        if (b) tickMax = Math.max(tickMax, dist(a, b))
      }
      baselineCurve.push(tickMax)
      if (baselineCross1mm === null && tickMax > 1e-3) baselineCross1mm = tick
      if (baselineCross1cm === null && tickMax > 1e-2) baselineCross1cm = tick
    }
    baselineVelocityError = velocityError(
      captureGameTesterHeadless(baseline.host, { worldId: WORLD_ID }),
      referenceFinalSnapshot,
    )
    baselineFinal = poseMap(baseline.host, movingIds)
  } finally {
    baseline.host.dispose()
  }
  const baselineError = maxError(baselineFinal!, referenceFinalAll)

  // --- D. restore each checkpoint and compare against the reference run -------
  const restoreRows: Array<Record<string, unknown>> = []
  const restoreTotalSamples: number[] = []
  for (const checkpoint of [...checkpoints].sort((a, b) => a.tick - b.tick)) {
    const restoreStart = performance.now()
    const restored = await restoreGameTesterHeadless({
      world,
      assets: new Map(),
      snapshot: checkpoint.snapshot,
    })
    const restoreTotalMs = performance.now() - restoreStart
    restoreTotalSamples.push(restoreTotalMs)
    if (!restored.ok || !restored.host) {
      restoreRows.push({ checkpointTick: checkpoint.tick, ok: false, warnings: restored.warnings })
      continue
    }
    const host = restored.host
    try {
      const immediate = poseMap(host)
      const checkpointPoses = new Map<string, readonly number[]>(
        checkpoint.snapshot.simulation.entities.map(entity => [entity.id, entity.position] as const),
      )
      const immediateError = maxError(immediate, checkpointPoses)
      const curve: number[] = []
      const perEntity = new Map<string, { after1: number; at60: number; final: number }>()
      const remember = (id: string, key: 'after1' | 'at60' | 'final', value: number) => {
        const entry = perEntity.get(id) ?? { after1: 0, at60: 0, final: 0 }
        entry[key] = value
        perEntity.set(id, entry)
      }
      const worstAfter1 = new Map<string, number[]>()
      let sum = 0
      let samples = 0
      let cross1mm: number | null = null
      let cross1cm: number | null = null
      for (let tick = checkpoint.tick + 1; tick <= referenceTicks; tick++) {
        host.runSteps(1, ({ stepIndex }) => inputAt(stepIndex))
        const actual = poseMap(host, movingIds)
        const expected = history.get(tick)!
        let tickMax = 0
        const delay = tick - checkpoint.tick
        for (const [id, a] of actual) {
          const b = expected.get(id)
          if (!b) continue
          const error = dist(a, b)
          tickMax = Math.max(tickMax, error)
          sum += error
          samples += 1
          if (delay === 1) {
            remember(id, 'after1', error)
            worstAfter1.set(id, delta(a, b))
          }
          if (delay === 60) remember(id, 'at60', error)
        }
        curve.push(tickMax)
        if (cross1mm === null && tickMax > 1e-3) cross1mm = delay
        if (cross1cm === null && tickMax > 1e-2) cross1cm = delay
      }
      const finalActual = poseMap(host)
      const finalSnapshot = captureGameTesterHeadless(host, { worldId: WORLD_ID })
      for (const [id] of perEntity) {
        const expected = referenceFinalAll.get(id)
        const actual = finalActual.get(id)
        if (expected && actual) remember(id, 'final', dist(actual, expected))
      }
      const finalVelocityError = velocityError(finalSnapshot, referenceFinalSnapshot)
      const atDelay = (delay: number) => (delay <= curve.length ? curve[delay - 1]! : null)
      restoreRows.push({
        checkpointTick: checkpoint.tick,
        ageTicks: referenceTicks - checkpoint.tick,
        ageSeconds: Number(((referenceTicks - checkpoint.tick) * dt).toFixed(1)),
        checkpointBytes: checkpoint.jsonBytes,
        checkpointCaptureMs: ms(checkpoint.captureMs),
        restoreTotalMs: ms(restoreTotalMs),
        ok: restored.ok,
        warningCount: restored.warnings.length,
        immediateErrorM: exp(immediateError),
        errorAtDelayTicks: Object.fromEntries(DRIFT_DELAYS.map(delay => [`${delay}`, exp(atDelay(delay))])),
        maxErrorM: exp(Math.max(...curve)),
        meanErrorM: exp(samples ? sum / samples : null),
        finalErrorAllEntitiesM: exp(maxError(finalActual, referenceFinalAll)),
        worstFinal: worstDeltas(finalActual, referenceFinalAll),
        worstAfter1t: [...worstAfter1]
          .map(([id, values]) => ({ id, errorM: Number(Math.hypot(...values).toExponential(2)), delta: values }))
          .filter(row => row.errorM > 0)
          .sort((a, b) => b.errorM - a.errorM)
          .slice(0, 5),
        unmaterialized: {
          restored: [...finalActual].filter(([id, position]) => {
            const doc = documentPositions.get(id)
            return doc !== undefined && atOrigin(position) && !atOrigin(doc)
          }).length,
          reference: [...referenceFinalAll].filter(([id, position]) => {
            const doc = documentPositions.get(id)
            return doc !== undefined && atOrigin(position) && !atOrigin(doc)
          }).length,
        },
        parkedEntities: {
          restored: [...finalActual.values()].filter(isParked).length,
          reference: [...referenceFinalAll.values()].filter(isParked).length,
        },
        finalVelocityErrorMs: exp(finalVelocityError),
        cross1mmDelayTicks: cross1mm,
        cross1cmDelayTicks: cross1cm,
        cross1mmDelaySeconds: cross1mm === null ? null : Number((cross1mm * dt).toFixed(2)),
        cross1cmDelaySeconds: cross1cm === null ? null : Number((cross1cm * dt).toFixed(2)),
        perEntity: [...perEntity].map(([id, value]) => ({
          id,
          after1tM: exp(value.after1),
          at60tM: exp(value.at60),
          finalM: exp(value.final),
        })),
      })
      if (VERBOSE) {
        console.log(JSON.stringify({ event: 'restore', checkpointTick: checkpoint.tick, warnings: restored.warnings }, null, 2))
      }
    } finally {
      host.dispose()
    }
  }

  // --- E. heap cost of holding a full ring buffer (only with --expose-gc) -----
  const heapSnapshots: Record<string, { checkpoints: number; objectsMiB: number | null; jsonMiB: number | null }> = {}
  const canGc = typeof global.gc === 'function'
  if (canGc) {
    const heapHost = await createHost(world, dt)
    createSamples.push(heapHost.createMs)
    try {
      for (const hz of RING_HZ) {
        for (const seconds of RING_SECONDS) {
          const count = hz * seconds
          global.gc!()
          const before = process.memoryUsage().heapUsed
          const held: GameTesterSnapshot[] = []
          for (let i = 0; i < count; i++) {
            heapHost.host.runSteps(1, ({ stepIndex }) => inputAt(stepIndex))
            held.push(captureGameTesterHeadless(heapHost.host, { worldId: WORLD_ID }))
          }
          global.gc!()
          const afterObjects = process.memoryUsage().heapUsed
          const heldJson = held.map(entry => JSON.stringify(entry))
          global.gc!()
          const afterJson = process.memoryUsage().heapUsed
          heapSnapshots[`${hz}Hz_${seconds}s`] = {
            checkpoints: count,
            objectsMiB: mib(afterObjects - before),
            jsonMiB: mib(afterJson - afterObjects),
          }
          held.length = 0
          heldJson.length = 0
        }
      }
    } finally {
      heapHost.host.dispose()
    }
  }

  // --- F. memory arithmetic from serialized bytes -----------------------------
  const memory: Record<string, {
    checkpoints: number
    MiB: number
    MiBWithoutStaticScenery: number
    captureCpuPerSecondMs: number
  }> = {}
  for (const hz of RING_HZ) {
    for (const seconds of RING_SECONDS) {
      const count = hz * seconds
      memory[`${hz}Hz_${seconds}s`] = {
        checkpoints: count,
        MiB: mib(count * snapshotBytes),
        MiBWithoutStaticScenery: mib(count * filteredBytes),
        captureCpuPerSecondMs: ms(hz * mean(captureSamples)),
      }
    }
  }

  console.log(JSON.stringify({
    world: {
      path: WORLD_PATH,
      sourceJsonMiB: mib(loaded.sourceBytes),
      loadMs: ms(loaded.loadMs),
      entitiesInDocument: world.entities.length,
      entitiesInSnapshot: entityCount,
      dynamicBodies: world.entities.filter(entity => entity.bodyType === 'dynamic').length,
      kinematicBodies: world.entities.filter(entity => entity.bodyType === 'kinematic').length,
      movingEntities: movingIds.size,
      movingIds: [...movingIds],
      scriptRuntime: WITH_SCRIPTS,
      controlledEntity: CONTROLLED_ENTITY,
      dt,
      referenceTicks,
      referenceSeconds: Number((referenceTicks * dt).toFixed(1)),
      referenceRunMs: ms(referenceRunMs),
      neverMaterializedInCapture: snapshot.simulation.entities.filter(entity => {
        const doc = documentPositions.get(entity.id)
        return doc !== undefined && atOrigin(entity.position) && !atOrigin(doc)
      }).length,
      stepMeanMs: ms(mean(stepSamples)),
      stepSamplesMs: stepSamples.map(ms),
    },
    capture: {
      snapshotBytes,
      snapshotKiB: Math.round(snapshotBytes / 1024),
      bytesPerEntity: Number((snapshotBytes / entityCount).toFixed(1)),
      sizes: {
        simulation: simulationBytes,
        entities: entitiesBytes,
        transformers: transformersBytes,
        scripts: scriptsBytes,
        rest: snapshotBytes - simulationBytes,
      },
      filtered: {
        entities: snapshot.simulation.entities.length - filteredSnapshot.simulation.entities.length === 0
          ? 0
          : filteredSnapshot.simulation.entities.length,
        snapshotBytes: filteredBytes,
        snapshotKiB: Math.round(filteredBytes / 1024),
        factor: Number((snapshotBytes / filteredBytes).toFixed(0)),
      },
      captureMeanMs: ms(mean(captureSamples)),
      captureSamplesMs: captureSamples.map(ms),
      stringifyMeanMs: ms(mean(stringifySamples)),
      poseReadMeanMs: ms(mean(poseReadSamples)),
      scriptContextEntities: snapshot.simulation.scripts?.contexts?.length ?? 0,
      scriptTimers: snapshot.simulation.scripts?.timers?.length ?? 0,
      transformerStates: snapshot.simulation.transformers?.length ?? 0,
      statefulTransformerStates: snapshot.simulation.transformers?.filter(state => state.custom).length ?? 0,
      unsupported: snapshot.diagnostics.unsupported,
    },
    hostCreate: { meanMs: ms(mean(createSamples)), samplesMs: createSamples.map(ms) },
    restore: { totalMeanMs: ms(mean(restoreTotalSamples)), rows: restoreRows },
    determinismBaseline: {
      note: 'second independent host, same input script, no restore (floor for any replay)',
      movingEntitiesMaxErrorM: exp(Math.max(...baselineCurve)),
      finalErrorAllEntitiesM: exp(baselineError),
      maxVelocityErrorMs: exp(baselineVelocityError),
      errorAtDelayTicks: Object.fromEntries(
        DRIFT_DELAYS.map(delay => [`${delay}`, exp(delay <= baselineCurve.length ? baselineCurve[delay - 1]! : null)]),
      ),
      cross1mmTick: baselineCross1mm,
      cross1cmTick: baselineCross1cm,
    },
    memory,
    heap: canGc ? heapSnapshots : 'skipped (run with node --expose-gc --import tsx)',
  }, null, 2))
}

await main()
