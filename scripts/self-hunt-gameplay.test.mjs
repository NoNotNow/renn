import test from 'node:test'
import assert from 'node:assert/strict'
import { createSelfHuntScripts, SELF_HUNT_FOX_SCRIPT_ID } from './self-hunt-gameplay.mjs'

function encounter(options = {}) {
  const scripts = createSelfHuntScripts({
    foxId: 'fox', keyId: 'key', explorerId: 'walker', vehicleId: 'car',
    route: [[0, 1, -5], [0, 1, -10]], speed: 10, ...options,
  })
  const script = scripts[SELF_HUNT_FOX_SCRIPT_ID]
  assert.equal(script.event, 'onUpdate')
  const run = new Function('ctx', script.source)
  const positions = { fox: [0, 1, 0], walker: [0, 1, 0], car: [0, 1, -10], key: [20, 1, 0] }
  const messages = []
  let active = 'walker'
  const ctx = {
    dt: 0.1,
    getPosition: id => positions[id] ? [...positions[id]] : null,
    setPosition: (id, ...position) => { positions[id] = position },
    getRotation: () => [0, 0, 0],
    setRotation() {},
    raycast: () => ({ hit: false, distance: 0, entityId: '' }),
    getCurrentAvatar: () => active,
    setCurrentAvatar: id => { active = id; return true },
    snackbar: message => messages.push(message),
  }
  return { tick: () => run(ctx), ctx, positions, messages, get active() { return active },
    set active(value) { active = value } }
}

test('fox leads along waypoints and waits at vehicle', () => {
  const game = encounter()
  for (let i = 0; i < 15; i++) game.tick()
  assert.deepEqual(game.positions.fox, [0, 1, -10])
  assert.equal(game.ctx.selfHuntEncounter.arrived, true)
  assert.equal(game.messages.length, 2)
  assert.equal(game.active, 'walker')
})

test('key must be collected and astronaut must return before boarding', () => {
  const game = encounter()
  game.positions.walker = [0, 1, -10]
  game.tick()
  assert.equal(game.active, 'walker')
  game.positions.walker = [20, 1, 0]
  game.tick()
  assert.equal(game.ctx.selfHuntEncounter.hasKey, true)
  assert.equal(game.positions.key[1], -999)
  assert.equal(game.active, 'walker')
  game.tick()
  assert.equal(game.active, 'walker')
  game.positions.walker = [0, 1, -10]
  game.tick()
  assert.equal(game.active, 'car')
  assert.equal(game.positions.walker[1], -999)
  game.positions.car = [50, 1, 50]
  game.active = 'walker'
  game.tick()
  assert.deepEqual(game.positions.walker, [54.5, 1.3, 50])
  assert.equal(game.ctx.selfHuntEncounter.boarded, false)
})

test('guide waits when the explorer falls behind', () => {
  const game = encounter()
  game.tick()
  const paused = [...game.positions.fox]
  game.positions.walker = [100, 1, 0]
  game.tick()
  assert.deepEqual(game.positions.fox, paused)
})

test('cycling to the vehicle before boarding returns control to the astronaut', () => {
  const game = encounter()
  game.active = 'car'
  game.tick()
  assert.equal(game.active, 'walker')
})

test('key next to vehicle requires leaving and returning', () => {
  const game = encounter()
  game.positions.key = [0, 1, -10]
  game.positions.walker = [0, 1, -10]
  game.tick()
  game.tick()
  assert.equal(game.active, 'walker')
  game.positions.walker = [0, 1, 0]
  game.tick()
  game.positions.walker = [0, 1, -10]
  game.tick()
  assert.equal(game.active, 'car')
})

test('missing entities and different floors do not collect the key', () => {
  const game = encounter()
  game.positions.walker = [20, 20, 0]
  game.tick()
  assert.equal(game.ctx.selfHuntEncounter.hasKey, false)
  delete game.positions.key
  game.tick()
  assert.equal(game.ctx.selfHuntEncounter.hasKey, false)
})


test('guide rises and descends with the ground under it', () => {
  const game = encounter({ groundOffset: 1 })
  game.positions.fox = [0, 1, 0]
  game.ctx.raycast = (direction) => {
    if (direction[1] !== -1) return { hit: false }
    const floor = Math.max(0, 1 - Math.abs(game.positions.fox[2] + 5) / 5)
    return { hit: true, distance: game.positions.fox[1] - floor, entityId: 'bridge' }
  }
  for (let i = 0; i < 6; i++) game.tick()
  assert.equal(game.positions.fox[1], 2)
  for (let i = 0; i < 4; i++) game.tick()
  assert.ok(game.positions.fox[1] < 1.5)
})

test('guide does not advance through an obstruction', () => {
  const game = encounter()
  game.ctx.raycast = direction => direction[1] === -1
    ? { hit: false }
    : { hit: true, distance: .2, entityId: 'wall' }
  game.tick()
  assert.deepEqual(game.positions.fox, [0, 1, 0])
  assert.equal(game.ctx.selfHuntEncounter.waypoint, 0)
  game.ctx.raycast = () => ({ hit: false })
  game.tick()
  assert.deepEqual(game.positions.fox, [0, 1, -1])
})
