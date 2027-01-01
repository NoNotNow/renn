import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { WorldSimulator } from '@/test/helpers/worldSimulator'
import { createSkyStepsCameraTrace, summarizeCameraTrace } from '@/test/helpers/skyStepsCameraTrace'

async function interiorCourse(fromFloor = false, traceForward = true) {
  const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/sky_steps/world.json', 'utf8')))
  const runner = world.entities.find(e => e.id === 'runner')!
  if (!fromFloor) {
    runner.position = [1.45, 12.54, -30.5]
    runner.rotation = [0, Math.PI, 0]
  }
  const sim = await WorldSimulator.create(world, 0)
  const trace = traceForward && process.env.SKY_CAMERA_TRACE
    ? createSkyStepsCameraTrace(world.entities, sim, { ...world.world.camera,
      mode: world.world.camera?.mode ?? 'thirdPerson', target: world.world.camera?.target ?? 'runner',
      safeFollow: process.env.SKY_CAMERA_TRACE === 'safe' }, 'floor-to-moon')
    : undefined
  if (trace) {
    const advance = sim.runFrames.bind(sim)
    sim.runFrames = (count, dt) => {
      for (let i = 0; i < count; i++) {
        advance(1, dt)
        trace.sample()
      }
    }
  }
  ;(sim.getRegistry() as unknown as { controlledEntityIdRef: { current: string } }).controlledEntityIdRef = { current: 'runner' }
  const pos = () => sim.getPosition('runner')
  const state = () => sim.getPhysicsWorld().getCharacterMotionState('runner')!
  const step = (keys: Parameters<typeof sim.setInput>[0], frames: number) => {
    sim.setInput(keys)
    sim.runFrames(frames)
  }
  const until = (keys: Parameters<typeof sim.setInput>[0], ready: () => boolean, frames: number) => {
    sim.setInput(keys)
    for (let i = 0; i < frames && !ready(); i++) sim.runFrames(1)
    expect(ready(), JSON.stringify({ position: pos(), motion: state() })).toBe(true)
  }
  sim.runFrames(60)
  const exportTrace = () => {
    if (!trace) return
    const dir = 'test-results/sky-camera'
    mkdirSync(dir, { recursive: true })
    const name = `${process.env.SKY_CAMERA_TRACE}-floor-to-moon`
    const summary = summarizeCameraTrace(trace.frames)
    if (process.env.SKY_CAMERA_TRACE === 'safe') {
      expect(summary.cameraCollisionFrames).toBe(0)
      expect(summary.cameraJumps).toBe(0)
    }
    writeFileSync(`${dir}/${name}.json`, JSON.stringify(trace.frames))
    writeFileSync(`${dir}/${name}-summary.json`, JSON.stringify(summary, null, 2))
    trace.dispose()
  }
  return { sim, pos, state, step, until, exportTrace, world }
}

function floorToTribune(course: Awaited<ReturnType<typeof interiorCourse>>) {
  const { step, until, pos, state } = course
  const tap = (keys: Parameters<typeof step>[0]) => {
    step({ ...keys, arrowUp: true }, 1)
    step(keys, 1)
  }
  until({ s: true }, () => pos()[2] > 14, 300)
  until({ arrowLeft: true }, () => pos()[0] < -11.9, 700)
  until({ w: true }, () => pos()[2] < 0.4, 600)
  until({ w: true }, () => pos()[2] < -2.87, 300)
  until({ w: true, arrowUp: true }, () => state().ladderPhase !== undefined, 30)
  until({ arrowUp: true }, () => pos()[2] < -4.2 && state().grounded, 400)
  until({ w: true }, () => pos()[2] < -8.35, 300)
  for (const far of [-13.4, -18.4, -23.4]) {
    tap({ w: true })
    until({ w: true }, () => pos()[2] < far && state().grounded, 300)
  }
  tap({ w: true })
  until({ w: true }, () => state().mantle?.phase === 'hang', 200)
  const startX = pos()[0]
  until({ arrowRight: true }, () => pos()[0] - startX > 2.9, 700)
  expect(Math.abs(state().mantle?.shimmy ?? 0)).toBeGreaterThan(2.7)
  tap({})
  until({}, () => state().grounded, 200)
  until({ w: true }, () => pos()[2] < -28.2, 300)
  tap({})
  until({}, () => state().mantle?.phase === 'hang', 200)
  tap({})
  until({}, () => state().grounded && pos()[1] > 12.4, 300)
}

function reachLip(course: Awaited<ReturnType<typeof interiorCourse>>) {
  const { step, until, pos, state } = course
  until({ w: true }, () => pos()[2] > -17.5, 700)
  expect(pos()[1]).toBeGreaterThan(17.8)
  // Stop before turning so the running velocity does not carry the actor off the launch.
  step({}, 60)
  step({ a: true }, 39)
  until({ w: true }, () => pos()[0] > 2, 80)
  until({ w: true, arrowUp: true }, () => state().mantle?.phase === 'hang', 100)
  expect(pos()[2]).toBeLessThan(-15)
}

function finishInterior(course: Awaited<ReturnType<typeof interiorCourse>>) {
  const { sim, pos, state, until, step } = course
  const startZ = pos()[2]
  sim.setInput({ arrowRight: true })
  for (let i = 0; i < 700 && pos()[2] <= -9.4; i++) {
    sim.runFrames(1)
    expect(state().mantle?.phase).toBe('hang')
  }
  expect(pos()[2]).toBeGreaterThan(-9.4)
  expect(pos()[2] - startZ).toBeGreaterThan(6.5)
  expect(Math.abs(state().mantle?.shimmy ?? 0)).toBeGreaterThan(6.5)
  until({ arrowUp: true }, () => state().grounded && pos()[1] > 20.2, 140)
  step({ d: true }, 39)
  until({ w: true }, () => pos()[2] > -8.8, 100)
  until({ w: true, arrowUp: true }, () => state().grounded && pos()[2] > -7.4 && pos()[1] > 20.5, 60)
  // Each narrow beam has its own gap. The jump buffer waits for the edge.
  const beams = [
    { launch: -6.05, landed: -4.3, height: 20.9 },
    { launch: -2.95, landed: -0.8, height: 21.3 },
    { launch: 0.15, landed: 2.3, height: 21.7 },
    { launch: 3.25, landed: 5.2, height: 22.3 },
    { launch: 6.35, landed: 8.2, height: 22.8 },
  ]
  for (const beam of beams) {
    until({ w: true }, () => pos()[2] > beam.launch, 60)
    until({ w: true, arrowUp: true }, () =>
      state().grounded && pos()[2] > beam.landed && pos()[1] > beam.height, 60)
  }
  expect(pos()[2]).toBeGreaterThan(8.2)
}

function windowToGallery(course: Awaited<ReturnType<typeof interiorCourse>>) {
  const { sim, pos, state } = course
  const targets = [[4.15, 12.25], [5.45, 12.2], [6.9, 12], [8.3, 11.8]]
  let index = 0, phase: 'waypoints' | 'turn' | 'ladder' = 'waypoints'
  for (let frame = 0; frame < 2500; frame++) {
    const p = pos(), motion = state(), q = sim.getRotation('runner')
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y))
    if (phase === 'waypoints') {
      const [x, z] = targets[index]
      if (Math.hypot(x - p[0], z - p[2]) < 0.24) {
        if (++index === targets.length) phase = 'turn'
        continue
      }
      const desired = Math.atan2(-(x - p[0]), -(z - p[2]))
      const error = Math.atan2(Math.sin(desired - yaw), Math.cos(desired - yaw))
      sim.setInput({ shift: true, w: Math.abs(error) < 0.16, a: error > 0.06, d: error < -0.06 })
    } else if (phase === 'turn') {
      const error = Math.atan2(Math.sin(-yaw), Math.cos(-yaw))
      if (Math.abs(error) < 0.07) {
        phase = 'ladder'
        sim.setInput({ w: true, arrowUp: true })
        continue
      }
      sim.setInput({ a: error > 0.025, d: error < -0.025 })
    } else {
      if (motion.grounded && p[1] > 23.4 && p[2] < 10.3) return
      sim.setInput(motion.ladderPhase !== undefined
        ? { arrowUp: true }
        : { shift: true, w: true, arrowUp: p[2] <= 11.42 })
    }
    sim.runFrames(1)
    expect(pos()[1]).toBeGreaterThan(15)
  }
  throw new Error('Window ladder did not reach gallery ' + JSON.stringify({ position: pos(), motion: state() }))
}

function galleryToRidge(course: Awaited<ReturnType<typeof interiorCourse>>) {
  const { sim, pos, state, step, until } = course
  const yaw = () => {
    const q = sim.getRotation('runner')
    return Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y))
  }
  step({ arrowLeft: true }, 4)
  until({ arrowLeft: true }, () => pos()[0] < 7.35, 100)
  step({}, 30)
  until({ a: true }, () => Math.abs(yaw()) < 0.008, 60)
  step({}, 15)
  for (const [edge, landing, height] of [[8.95, 7.0, 23.4], [2.35, 0.4, 23.4]]) {
    until({ w: true }, () => pos()[2] < edge, 200)
    step({ w: true, arrowUp: true }, 1)
    until({ w: true }, () => pos()[2] < landing && state().grounded && pos()[1] > height, 200)
  }
  until({ w: true }, () => pos()[2] < -3.9, 200)
  step({ w: true, arrowUp: true }, 1)
  until({ w: true }, () => state().mantle?.phase === 'hang', 140)
  step({ arrowUp: true }, 1)
  until({}, () => state().grounded && pos()[1] > 26, 200)
  until({ w: true }, () => pos()[2] < -6.3, 150)
  step({}, 40)
  until({ shift: true, arrowRight: true }, () => pos()[0] > 7.28, 80)
  step({}, 40)
  until({ w: true }, () => pos()[2] < -8.3, 90)
  until({ shift: true, w: true }, () => pos()[2] < -8.98 && pos()[1] > 26.9, 100)
  until({ shift: true, w: true }, () => pos()[1] > 28.1, 100)
  until({ shift: true, w: true }, () => pos()[2] < -11.0 && state().grounded, 140)
  until({ arrowLeft: true }, () => pos()[1] > 30.4, 500)
  until({ arrowLeft: true }, () => pos()[0] < 0.35, 200)
  step({}, 30)
  until({ a: true }, () => Math.abs(yaw() - Math.PI) < 0.05, 160)
  until({ w: true }, () => pos()[2] > -9.35, 100)
}

function ridgeToObservatory(course: Awaited<ReturnType<typeof interiorCourse>>) {
  const { sim, pos, state, until } = course
  until({ shift: true, w: true }, () => pos()[2] > 4.3, 600)
  const targets = [
    [2.3, 2, 30.2], [4.65, 0, 31.5], [6.8, -2, 32.8],
    [7.3, -4.8, 33.4], [6.2, -7.65, 34.7], [3.8, -9.8, 36],
    [1.5, -11.2, 37.3], [0.2, -13.6, 38.6], [0, -17.5, 39.2],
  ]
  let index = 0, lastJump = -100
  for (let frame = 0; frame < 5000 && index < targets.length; frame++) {
    const p = pos(), motion = state(), q = sim.getRotation('runner')
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y))
    const [x, z, top] = targets[index]
    const distance = Math.hypot(x - p[0], z - p[2])
    if (motion.grounded && p[1] > top + 0.65 && distance < 0.85) {
      index++
      lastJump = -100
      continue
    }
    const desired = Math.atan2(-(x - p[0]), -(z - p[2]))
    const error = Math.atan2(Math.sin(desired - yaw), Math.cos(desired - yaw))
    const jump = (motion.mantle?.phase === 'hang' && frame - lastJump > 2) ||
      (motion.grounded && distance < 2.15 && Math.abs(error) < 0.22 && frame - lastJump > 20)
    if (jump) lastJump = frame
    sim.setInput({ shift: true, w: Math.abs(error) < 0.24, a: error > 0.065, d: error < -0.065, arrowUp: jump })
    sim.runFrames(1)
    expect(pos()[1]).toBeGreaterThan(28.8)
  }
  expect(index, JSON.stringify({ position: pos(), motion: state() })).toBe(targets.length)
}

function floorToMoon(course: Awaited<ReturnType<typeof interiorCourse>>) {
  floorToTribune(course)
  const { step, until, pos } = course
  step({ w: true }, 30)
  step({}, 60)
  until({ arrowRight: true }, () => pos()[0] > 0.85, 400)
  step({}, 60)
  step({ a: true }, 79)
  reachLip(course)
  finishInterior(course)
  windowToGallery(course)
  galleryToRidge(course)
  ridgeToObservatory(course)
}

type Breadcrumb = { position: [number, number, number]; ladder: boolean; grounded: boolean }

function recordBreadcrumbs(course: Awaited<ReturnType<typeof interiorCourse>>) {
  const { sim, pos, state } = course
  const crumbs: Breadcrumb[] = []
  const record = () => {
    const position = pos()
    const previous = crumbs.at(-1)?.position
    if (previous && Math.hypot(...position.map((v, i) => v - previous[i])) < 0.55) return
    crumbs.push({ position, ladder: state().ladderPhase !== undefined, grounded: state().grounded })
  }
  const advance = sim.runFrames.bind(sim)
  sim.runFrames = (count, dt) => {
    for (let i = 0; i < count; i++) { advance(1, dt); record() }
  }
  record()
  return { crumbs, restore: () => { sim.runFrames = advance } }
}

function moonToFloor(course: Awaited<ReturnType<typeof interiorCourse>>, crumbs: Breadcrumb[], sample?: () => void) {
  const { sim, pos, state } = course
  crumbs = crumbs.filter(c => c.grounded || c.ladder)
  let index = crumbs.length - 2
  let lastJump = -100
  let lastJumpIndex = Infinity
  let lastAdvance = 0
  let galleryTurn = false
  let galleryTurnDone = false
  let ladderApproach = false
  let ladderApproachDone = false
  let windowJumped = false
  let windowCleared = false
  let windowJumpFrame = -100
  let shimmy: 'none' | 'approach' | 'edge' | 'launch' | 'perch' | 'catch' | 'hang' | 'drop' | 'done' = 'none'
  let shimmyStart = 0
  let shimmyLaunch = 0
  for (let frame = 0; frame < 18000 && index >= 0; frame++) {
    const p = pos()
    let crumb = crumbs[index]
    if (shimmy === 'none' && index === 157 && p[1] > 19.3) {
      shimmy = 'approach'
      shimmyStart = frame
    }
    if (shimmy !== 'none' && shimmy !== 'done') {
      if (frame - shimmyStart > 1000) throw new Error(JSON.stringify({ reason: 'shimmy stalled', shimmy, p, motion: state() }))
      const q = sim.getRotation('runner')
      const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y))
      if (shimmy === 'approach' && p[2] < -8.8) shimmy = 'edge'
      const desiredYaw = shimmy === 'approach' ? 0 : -Math.PI / 2
      const error = Math.atan2(Math.sin(desiredYaw - yaw), Math.cos(desiredYaw - yaw))
      if (shimmy === 'edge' && p[0] < 3.15 && p[2] < -9.2 && Math.abs(error) < 0.1) {
        shimmy = 'launch'
        shimmyLaunch = frame
      }
      if (shimmy === 'launch' && state().grounded && p[0] < 2.55 && frame - shimmyLaunch > 5) {
        // Jump from the return perch after landing, facing the continuous lip.
        shimmy = 'perch'
        shimmyLaunch = frame
      }
      if (shimmy === 'perch' && frame - shimmyLaunch > 20 && p[0] > 2.0) {
        shimmy = 'catch'
        shimmyLaunch = frame
      }
      if (shimmy === 'catch' && state().mantle?.phase === 'hang') shimmy = 'hang'
      if (shimmy === 'hang' && p[2] < -16.35) shimmy = 'drop'
      if (shimmy === 'drop' && p[0] < 2.1 && p[2] < -16.1 && state().grounded) {
        shimmy = 'done'
        index = 155
        lastAdvance = frame
        continue
      }
      const aligned = Math.abs(error) < 0.1
      sim.setInput({ shift: shimmy !== 'launch' && shimmy !== 'drop', a: error > 0.045, d: error < -0.045,
        s: aligned && (shimmy === 'edge' || shimmy === 'launch' || shimmy === 'drop'),
        w: aligned && (shimmy === 'catch' || shimmy === 'approach' || (shimmy === 'perch' && frame - shimmyLaunch > 20)),
        arrowLeft: aligned && ((shimmy === 'edge' && p[2] > -9.35) || shimmy === 'hang' || (shimmy === 'drop' && p[2] > -16.5)),
        arrowUp: shimmy === 'catch' && frame === shimmyLaunch,
        arrowDown: shimmy === 'drop' && state().mantle?.phase === 'hang' })
      sim.runFrames(1)
      sample?.()
      continue
    }
    // A small acceptance radius preserves the path across narrow beams.
    const horizontalGap = (a: Breadcrumb, b: Breadcrumb) =>
      Math.hypot(a.position[0] - b.position[0], a.position[2] - b.position[2])
    const nextGap = (i: number) => i > 0 && (horizontalGap(crumbs[i], crumbs[i - 1]) > 1.15 ||
      crumbs[i - 1].position[1] > crumbs[i].position[1] + 0.45)
    while (index >= 0 && Math.hypot(crumb.position[0] - p[0], crumb.position[2] - p[2]) < 0.65 &&
      p[1] > crumb.position[1] - 1.0 && (!crumb.ladder || Math.abs(crumb.position[1] - p[1]) < 1.0) &&
      !(index > 0 && crumbs[index - 1].position[1] > crumb.position[1] + 0.5 &&
        (!state().grounded || p[1] < crumb.position[1] - 0.15))) {
      index--
      lastAdvance = frame
      if (index >= 0) crumb = crumbs[index]
    }
    if (index < 0) break
    if (frame - lastAdvance > 240)
      throw new Error(JSON.stringify({ reason: 'stalled', frame, index, p, crumb, motion: state(), ladderApproach, ladderApproachDone }))
    if (p[1] < crumb.position[1] - 2.5)
      throw new Error(JSON.stringify({ frame, index, p, crumb, neighbors: crumbs.slice(index - 2, index + 4) }))
    const q = sim.getRotation('runner')
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y))
    let aimIndex = index
    const landingStep = index > 0 && crumbs[index - 1].position[1] > crumb.position[1] + 0.5
    for (let look = 0; !landingStep && index <= 225 && index >= 218 && look < 2 && frame - lastAdvance < 60 && aimIndex > 0 && !nextGap(aimIndex) && !crumbs[aimIndex].ladder; look++) aimIndex--
    const aim = !landingStep && nextGap(aimIndex) && Math.hypot(crumbs[aimIndex].position[0] - p[0], crumbs[aimIndex].position[2] - p[2]) < 2
      ? crumbs[aimIndex - 1].position : crumbs[aimIndex].position
    const dx = aim[0] - p[0], dz = aim[2] - p[2]
    if (!galleryTurnDone && p[0] > 6.9 && Math.abs(p[2] + 11.47) < 0.35 && p[1] > 27 && p[1] < 30) {
      galleryTurn = true
      galleryTurnDone = true
    }
    if (galleryTurn && p[2] > -10.5) galleryTurn = false
    if (!ladderApproachDone && index <= 197 && index >= 188 && p[0] > 7.0 && p[2] > 8.15 && p[1] > 23) {
      ladderApproach = true
      ladderApproachDone = true
    }
    if (ladderApproach && state().ladderPhase !== undefined) ladderApproach = false
    const beamCorridor = index >= 195 && index <= 215
    if (windowJumped && state().grounded && p[1] > 22.6) windowCleared = true
    const windowCross = !windowCleared && index >= 170 && index <= 175 && p[1] > 19.3 && p[0] > 3.8
    const windowAim = windowCross && (windowJumped || (p[0] < 4.3 && p[1] > 20.55 && state().grounded))
    const desired = windowAim ? 0 :
      windowCross ? Math.PI / 2 : ladderApproach ? 0 : galleryTurn || beamCorridor ? Math.PI : Math.atan2(-dx, -dz)
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
    let error = wrap(desired - yaw)
    const ladder = crumb.ladder || state().ladderPhase !== undefined
    if (ladder) error = wrap(-yaw)
    const hanging = state().mantle?.phase === 'hang'
    const gap = Math.hypot(dx, dz) > 1.15 || crumb.position[1] > p[1] + 0.42
    const approachingGap = Array.from({ length: 8 }, (_, n) => index - n)
      .some(i => i >= 0 && nextGap(i))
    const launch = crumbs[index + 1]?.position
    const launchDistance = launch ? ((p[0] - launch[0]) * (crumb.position[0] - launch[0]) +
      (p[2] - launch[2]) * (crumb.position[2] - launch[2])) /
      Math.max(0.001, Math.hypot(crumb.position[0] - launch[0], crumb.position[2] - launch[2])) : 0
    const recover = crumb.position[1] > p[1] + 0.45 && Math.hypot(dx, dz) < 1.8
    // The gallery ribs leave little headroom here. Run off the descending
    // balance beams at speed; a jump hits the rib and loses forward travel.
    const underGalleryRibs = p[1] > 20 && p[0] > 2.8 && p[0] < 4.1 && p[2] > 0 && p[2] < 7
    const needsJump = !underGalleryRibs && launch && (crumb.position[1] > launch[1] - 0.6 ||
      Math.hypot(crumb.position[0] - launch[0], crumb.position[2] - launch[2]) > 2.3)
    const windowStepJump = windowCross && p[0] < 5.2 && p[1] < 20.55 && state().grounded && frame - lastJump > 3
    const windowDeckJump = windowAim && !windowJumped && p[2] < 12.15 &&
      p[1] > 20.55 && state().grounded && Math.abs(error) < 0.07
    if (windowDeckJump) { windowJumped = true; windowJumpFrame = frame }
    const windowJump = windowStepJump || windowDeckJump
    const westGaps = index >= 86 && index <= 98 && Math.abs(p[0] + 13) < 0.7 && p[2] > -23.5
    const westJump = westGaps && [-20.8, -15.8, -10.8].some(z => p[2] > z && p[2] < z + 0.25)
    const jump = windowCross ? windowJump : westGaps ? westJump && state().grounded && frame - lastJump > 3 :
      !hanging && !ladder && (recover || (needsJump && index < lastJumpIndex && nextGap(index + 1) && launchDistance > -0.22)) &&
      Math.abs(error) < 0.4 && state().grounded && frame - lastJump > 3
    if (jump) { lastJump = frame; lastJumpIndex = index }
    sim.setInput({ shift: windowCross || (!recover && (ladderApproach || galleryTurn || (!approachingGap && !gap))),
      w: !ladderApproach && !ladder && !hanging && Math.abs(error) < (galleryTurn || windowAim ? 0.07 : 0.4) &&
        !(landingStep && !state().grounded && Math.hypot(dx, dz) < 0.4) &&
        (!windowJumped || !windowCross || p[1] > 21.55),
      s: !hanging && (ladderApproach || ladder) && Math.abs(error) < 0.07 &&
        (!ladderApproach || p[0] > 8.2 || p[2] < 9.2),
      arrowRight: ladderApproach && p[2] >= 9.2 && Math.abs(error) < 0.07 && p[0] < 8.25,
      arrowLeft: ladderApproach && p[2] > 8.3 && Math.abs(error) < 0.07 && p[0] > 8.4,
      a: !hanging && error > 0.045, d: !hanging && error < -0.045,
      arrowDown: (ladderApproach && p[0] > 8.2 && p[2] > 9.6 && Math.abs(error) < 0.07) ||
        state().ladderPhase !== undefined || (hanging && !windowJumped),
      arrowUp: jump || (hanging && index <= 101) || (windowCross && windowJumped && frame - windowJumpFrame < 35) })
    sim.runFrames(1)
    sample?.()
  }
  expect(index, JSON.stringify({ position: pos(), next: crumbs[index], motion: state() })).toBeLessThan(0)
  expect(pos()[1]).toBeLessThan(2)
}

describe('Sky Steps interior moon route', () => {
  it('returns from the Moon Observatory to the floor', async () => {
    const course = await interiorCourse(true, false)
    try {
      const recording = recordBreadcrumbs(course)
      floorToMoon(course)
      recording.restore()
      const trace = process.env.SKY_CAMERA_TRACE
        ? createSkyStepsCameraTrace(course.world.entities, course.sim, { ...course.world.world.camera,
          mode: course.world.world.camera?.mode ?? 'thirdPerson', target: course.world.world.camera?.target ?? 'runner',
          safeFollow: process.env.SKY_CAMERA_TRACE === 'safe' }, 'moon-to-floor')
        : undefined
      try {
        moonToFloor(course, recording.crumbs, trace?.sample)
        if (trace) {
          const dir = 'test-results/sky-camera'
          mkdirSync(dir, { recursive: true })
          const name = `${process.env.SKY_CAMERA_TRACE}-moon-to-floor`
          const summary = summarizeCameraTrace(trace.frames)
          if (process.env.SKY_CAMERA_TRACE === 'safe') {
            expect(summary.cameraCollisionFrames).toBe(0)
            expect(summary.cameraJumps).toBe(0)
          }
          writeFileSync(`${dir}/${name}.json`, JSON.stringify(trace.frames))
          writeFileSync(`${dir}/${name}-summary.json`, JSON.stringify(summary, null, 2))
        }
      } finally { trace?.dispose() }
    } finally { course.sim.dispose() }
  }, 180000)

  it('reaches the Moon Observatory continuously from the church floor', async () => {
    const course = await interiorCourse(true)
    try {
      floorToMoon(course)
      course.exportTrace()
    } finally { course.sim.dispose() }
  }, 180000)

  it('cannot walk or jump through the canopy after pulling up at the near end', async () => {
    const course = await interiorCourse()
    const { sim, pos, state, until, step } = course
    try {
      reachLip(course)
      until({ arrowUp: true }, () => state().grounded && pos()[1] > 20.2, 140)
      step({ arrowRight: true }, 180)
      expect(pos()[2]).toBeLessThan(-15.1)
      const blockedAt = pos()[2]
      sim.setInput({ arrowRight: true, arrowUp: true })
      let peakY = pos()[1]
      for (let i = 0; i < 100; i++) {
        sim.runFrames(1)
        peakY = Math.max(peakY, pos()[1])
      }
      // Even at the jump apex the body cannot reach the canopy top at 23.5 m.
      expect(peakY).toBeLessThan(23.5)
      expect(pos()[2]).toBeLessThan(blockedAt + 0.1)
      expect(pos()[1]).toBeLessThan(20.5)
      expect(state().grounded).toBe(true)
    } finally { sim.dispose() }
  })
})
