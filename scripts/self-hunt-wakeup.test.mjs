import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const worldDir = 'public/exampleWorlds/self_hunt_rebuild'
const world = JSON.parse(readFileSync(`${worldDir}/world.json`, 'utf8'))
const explorer = world.entities.find(entity => entity.id === 'explorer-player')
const wreck = world.entities.find(entity => entity.id === 'self-hunt-wreck')

test('the explorer starts beside the wreck and respawns at the same location', () => {
  const [x, , z] = explorer.position
  const [wreckX, , wreckZ] = wreck.position
  const dx = Math.max(0, Math.abs(x - wreckX) - wreck.shape.width / 2)
  const dz = Math.max(0, Math.abs(z - wreckZ) - wreck.shape.depth / 2)
  const distanceToWreck = Math.hypot(dx, dz)
  assert.ok(distanceToWreck > explorer.shape.radius && distanceToWreck < 6)
  assert.ok(world.scripts['explorer-guard-contact'].source.includes(
    `ctx.setPosition(id, ${explorer.position.join(', ')})`,
  ))
})

test('the explorer model contains a one-shot get-up clip and locomotion clips', () => {
  const path = world.assets[explorer.model].path
  const glb = readFileSync(`${worldDir}/${path}`)
  assert.equal(glb.readUInt32LE(0), 0x46546c67)
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString())
  const clips = new Map(json.animations.map(clip => [clip.name, clip]))
  for (const name of ['Idle', 'Walk', 'Run', 'GetUp']) assert.ok(clips.has(name))
  const getUp = clips.get('GetUp')
  const hips = json.nodes.findIndex(node => node.name === 'Explorer_Hips')
  assert.ok(getUp.channels.some(channel => channel.target.node === hips && channel.target.path === 'rotation'))
  const duration = json.accessors[getUp.samplers[0].input].max[0]
  assert.ok(duration >= 2 && duration <= 4)
})
