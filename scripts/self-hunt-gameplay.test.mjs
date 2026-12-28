import test from 'node:test'
import assert from 'node:assert/strict'
import { createSelfHuntScripts, SELF_HUNT_FOX_SCRIPT_ID } from './self-hunt-gameplay.mjs'

function encounter() {
  const scripts = createSelfHuntScripts({
    foxId: 'fox', keyId: 'key', explorerId: 'walker', vehicleId: 'car',
    route: [[0, 1, -5], [0, 1, -10]], speed: 10,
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
