import test from 'node:test'
import assert from 'node:assert/strict'
import { SphereGeometry } from 'three'
import { createExplorerPalmGeometry } from './explorer-palm.mjs'

test('both hands can use a shallow hollow with a rounded rim and unchanged back', () => {
  const sphere = new SphereGeometry(1, 32, 24).getAttribute('position')
  const palm = createExplorerPalmGeometry()
  const surface = palm.getAttribute('position')
  const normals = palm.getAttribute('normal')
  let center, rim
  for (let i = 0; i < sphere.count; i++) {
    const z = sphere.getZ(i)
    if (z < -0.999) center = i
    if (z > -0.75 && z < -0.70) rim = i
    if (z >= 0) assert.equal(surface.getZ(i), z)
  }
  assert.notEqual(center, undefined)
  assert.notEqual(rim, undefined)
  assert.ok(surface.getZ(center) > surface.getZ(rim), 'the center recedes behind the rim')
  assert.ok(normals.getZ(center) < -0.99, 'the palm faces the fingers’ curl direction')
  palm.dispose()
})

test('the palm narrows toward the wrist and retains unit normals', () => {
  const sphere = new SphereGeometry(1, 32, 24)
  const palm = createExplorerPalmGeometry()
  const original = sphere.getAttribute('position')
  const position = palm.getAttribute('position')
  const normal = palm.getAttribute('normal')
  let wrist = 0, knuckles = 0
  for (let i = 0; i < original.count; i++) {
    const x = original.getX(i), y = original.getY(i)
    if (x > .7 && y > .4 && y < .6) wrist += Math.abs(position.getX(i) / x)
    if (x > .7 && y < -.4 && y > -.6) knuckles += Math.abs(position.getX(i) / x)
    assert.ok(Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1) < 1e-5)
  }
  assert.ok(wrist > 0 && knuckles > wrist)
  sphere.dispose()
  palm.dispose()
})
