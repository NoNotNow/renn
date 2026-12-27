import * as THREE from 'three'
import { createShapeGeometry } from '../../src/loader/createPrimitive'
import { geometryCacheKey, releaseGeometry } from '../../src/loader/sharedAssets'

/** Count pixels where the ground incorrectly covers a surface above it. */
export function measureGroundDepthErrors(): { incorrect: number; sampled: number } {
  const renderer = new THREE.WebGLRenderer({ logarithmicDepthBuffer: true, antialias: false })
  const target = new THREE.WebGLRenderTarget(192, 192)
  target.depthTexture = new THREE.DepthTexture(192, 192, THREE.UnsignedShortType)
  renderer.setRenderTarget(target)
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 30000)
  const geometry = createShapeGeometry({ type: 'plane' })!
  const groundMaterial = new THREE.MeshBasicMaterial({ color: 0x00ff00 })
  const ground = new THREE.Mesh(geometry, groundMaterial)
  ground.rotation.x = -Math.PI / 2
  ground.scale.set(100, 100, 1)
  const overlay = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshBasicMaterial({ color: 0xff0000 }))
  overlay.rotation.x = -Math.PI / 2
  overlay.position.y = 0.04
  scene.add(ground, overlay)
  const reference = new Uint8Array(192 * 192 * 4)
  const actual = new Uint8Array(reference.length)
  let incorrect = 0
  let sampled = 0
  try {
    for (const distance of [5, 10, 20, 30, 50]) for (const x of [0, 0.03, 0.1]) {
      camera.position.set(x, 2, distance)
      camera.lookAt(0, 0, 0)
      ground.visible = false
      renderer.render(scene, camera)
      renderer.readRenderTargetPixels(target, 0, 0, 192, 192, reference)
      ground.visible = true
      renderer.render(scene, camera)
      renderer.readRenderTargetPixels(target, 0, 0, 192, 192, actual)
      for (let i = 0; i < reference.length; i += 4) {
        if (reference[i]! > 200 && reference[i + 1]! < 30) {
          sampled++
          if (actual[i + 1]! > 200) incorrect++
        }
      }
    }
    return { incorrect, sampled }
  } finally {
    const key = geometryCacheKey(geometry)
    if (key) releaseGeometry(key, geometry)
    overlay.geometry.dispose()
    overlay.material.dispose()
    groundMaterial.dispose()
    target.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
