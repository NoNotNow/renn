import test from 'node:test'
import assert from 'node:assert/strict'
import { createSelfHuntNavigationScript, SELF_HUNT_NAVIGATION_SCRIPT_ID } from './self-hunt-navigation.mjs'

function navigation() {
  const partIds = Array.from({ length: 8 }, (_, i) => `part-${i + 1}`)
  const positions = Object.fromEntries(partIds.map((id, i) => [id, [i * 10, 1, 0]]))
  positions.walker = [0, 1, 0]
  positions.car = [100, 1, 0]
  positions.guard = [0, 1, 0]
  const messages = []
  let active = 'walker'
  const script = createSelfHuntNavigationScript({ partIds, explorerId: 'walker', vehicleId: 'car' })
  assert.equal(script.event, 'onUpdate')
  assert.equal(SELF_HUNT_NAVIGATION_SCRIPT_ID, 'self-hunt-navigation-collect')
  const run = new Function('ctx', script.source)
  const tick = id => run({
    entity: { id },
    getPosition: key => positions[key] ? [...positions[key]] : null,
    setPosition: (key, ...position) => { positions[key] = position },
    getCurrentAvatar: () => active,
    snackbar: message => messages.push(message),
  })
  return { positions, messages, partIds, tick, set active(value) { active = value } }
}

test('collects once and reports shared progress across part contexts', () => {
  const game = navigation()
  game.tick('part-1')
  assert.equal(game.positions['part-1'][1], -1000)
  assert.deepEqual(game.messages, ['Navigationsteil eingesammelt. 1/8'])
  game.tick('part-1')
  assert.equal(game.messages.length, 1)
  game.active = 'car'
  game.positions.car = [10, 1, 0]
  game.tick('part-2')
  assert.equal(game.messages.at(-1), 'Navigationsteil eingesammelt. 2/8')
})

test('only the active explorer or vehicle can collect within range and height', () => {
  const game = navigation()
  game.active = 'guard'
  game.tick('part-1')
  game.active = 'walker'
  game.positions.walker = [0, 10, 0]
  game.tick('part-1')
  game.positions.walker = [4, 1, 0]
  game.tick('part-1')
  assert.equal(game.positions['part-1'][1], 1)
  assert.deepEqual(game.messages, [])
})

test('all eight parts can be collected in any order', () => {
  const game = navigation()
  for (const id of [...game.partIds].reverse()) {
    game.positions.walker = [...game.positions[id]]
    game.tick(id)
  }
  assert.equal(game.messages.length, 8)
  assert.equal(game.messages.at(-1), 'Navigationsteil eingesammelt. 8/8')
})

test('missing and unrelated entities do not cause collection', () => {
  const game = navigation()
  delete game.positions['part-1']
  game.tick('part-1')
  game.tick('walker')
  assert.deepEqual(game.messages, [])
})
