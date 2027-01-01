import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

// Check the exported normals, including the separate moving lower lids.
function sampleNormals(mesh, x, y, light) {
  const position = mesh.geometry.getAttribute('position')
  const normal = mesh.geometry.getAttribute('normal')
  const px = x * .92
  const py = 1.545 + (y - .025 - 1.545) * 1.07
  let sum = 0, count = 0
  for (let i = 0; i < position.count; i++) {
    if (Math.abs(position.getX(i) - px) >= .0025 ||
        Math.abs(position.getY(i) - py) >= .0025 || position.getZ(i) <= .025) continue
    sum += Math.max(0, normal.getX(i) * light.x + normal.getY(i) * light.y + normal.getZ(i) * light.z)
    count++
  }
  assert.ok(count > 0)
  return sum / count
}

for (const asset of ['explorer-source.glb', 'explorer.glb']) {
  test(`${asset} keeps lower lids from catching backlight`, async () => {
    const bytes = await readFile(new URL(`../public/global/characters/${asset}`, import.meta.url))
    const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
    let skin
    scene.traverse(object => {
      if (object.isMesh && object.name.includes('faceTint')) skin = object
    })
    assert.ok(skin)
    for (const side of [-1, 1]) {
      const back = new Vector3(side, 2, -1).normalize()
      const front = new Vector3(0, 0, 1)
      for (const [x, y] of [[.036, 1.661], [.036, 1.665], [.05, 1.662]]) {
        assert.ok(sampleNormals(skin, side * x, y, back) < .04, 'backlight contribution stays low')
        assert.ok(sampleNormals(skin, side * x, y, front) > .6, 'skin still faces the front light')
      }
    }
  })
}
