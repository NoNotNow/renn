import * as THREE from 'three'
import type { SceneRenderer } from '@/runtime/sceneRenderer'

/** Cap the mirror at a small fixed pixel budget, independent of display density. */
const MIRROR_MAX_WIDTH_PX = 160

interface RearViewSurface {
  target: THREE.WebGLRenderTarget
  scene: THREE.Scene
  camera: THREE.OrthographicCamera
  quad: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>
}

const surfaces = new WeakMap<SceneRenderer, RearViewSurface>()

export function getRearViewSurface(renderer: SceneRenderer, width: number, height: number): RearViewSurface {
  const scale = Math.min(1, MIRROR_MAX_WIDTH_PX / width)
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  let surface = surfaces.get(renderer)
  if (!surface) {
    const target = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      generateMipmaps: false,
    })
    const scene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2)
    camera.position.z = 1
    const quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial({ map: target.texture, depthTest: false, depthWrite: false }),
    )
    scene.add(quad)
    surface = { target, scene, camera, quad }
    surfaces.set(renderer, surface)
  } else if (surface.target.width !== w || surface.target.height !== h) {
    surface.target.setSize(w, h)
  }
  return surface
}

export function disposeRearViewSurface(renderer: SceneRenderer): void {
  const surface = surfaces.get(renderer)
  if (!surface) return
  surface.target.dispose()
  surface.quad.geometry.dispose()
  surface.quad.material.dispose()
  surfaces.delete(renderer)
}
