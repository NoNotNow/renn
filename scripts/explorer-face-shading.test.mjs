import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

// Sample the actual exported skin in the head's authoring coordinates.
function skinRed(mesh, x, y) {
  const position = mesh.geometry.getAttribute('position')
  const color = mesh.geometry.getAttribute('color')
  const px = x * .92
  const py = 1.545 + (y - .025 - 1.545) * 1.07
  let sum = 0, count = 0
  for (let i = 0; i < position.count; i++) {
    if (Math.abs(position.getX(i) - px) < .0015 &&
        Math.abs(position.getY(i) - py) < .0015 && position.getZ(i) > .025) {
      sum += color.getX(i)
      count++
    }
  }
  assert.ok(count > 0, 'the sampled skin region exists')
  return sum / count
}

for (const asset of ['explorer-source.glb', 'explorer.glb']) {
  test(`${asset} shades the lower eye sockets and fades into the cheeks`, async () => {
    const bytes = await readFile(new URL(`../public/global/characters/${asset}`, import.meta.url))
    const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
    let skin
    scene.traverse(object => {
      if (object.isMesh && object.name.includes('faceTint')) skin = object
    })
    assert.ok(skin)
    for (const side of [-1, 1]) {
      const underEye = skinRed(skin, side * .036, 1.662)
      const transition = skinRed(skin, side * .036, 1.655)
      const cheek = skinRed(skin, side * .036, 1.637)
      assert.ok(underEye < cheek * .75, 'lower socket is locally shaded')
      assert.ok(underEye < transition && transition < cheek, 'shading fades toward the cheek')
    }
  })
}
