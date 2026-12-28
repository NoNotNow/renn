import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createSelfHuntScripts, SELF_HUNT_FOX_SCRIPT_ID, SELF_HUNT_START_SCRIPT_ID } from './self-hunt-gameplay.mjs'
import { createSelfHuntNavigationScript, SELF_HUNT_NAVIGATION_SCRIPT_ID } from './self-hunt-navigation.mjs'

const directory = 'public/exampleWorlds/self_hunt_rebuild'
const world = JSON.parse(readFileSync(directory + '/world.json', 'utf8'))
const entities = new Map(world.entities.map(entity => [entity.id, entity]))

test('the checked-in world uses the current encounter scripts', () => {
  for (const [id, script] of Object.entries(createSelfHuntScripts())) {
    assert.deepEqual(world.scripts[id], script)
  }
  assert.deepEqual(world.scripts[SELF_HUNT_NAVIGATION_SCRIPT_ID], createSelfHuntNavigationScript())
  assert.ok(entities.get('self-hunt-fox-guide').scripts.includes(SELF_HUNT_FOX_SCRIPT_ID))
  assert.ok(entities.get('explorer-player').scripts.includes(SELF_HUNT_START_SCRIPT_ID))
  for (let i = 1; i <= 8; i++) {
    assert.ok(entities.get('self-hunt-nav-' + i).scripts.includes(SELF_HUNT_NAVIGATION_SCRIPT_ID))
    assert.ok(entities.get('self-hunt-nav-' + i + '-base').mapLabel)
  }
})

test('all quest models are present and the fixed landmarks are labeled', () => {
  for (const id of ['white-kitsune', 'hunt-wreck', 'shrine-key', 'navigation-instrument']) {
    assert.ok(existsSync(directory + '/' + world.assets[id].path))
  }
  assert.ok(entities.get('self-hunt-wreck').mapLabel)
  assert.ok(entities.get('self-hunt-key-plinth').mapLabel)
})
