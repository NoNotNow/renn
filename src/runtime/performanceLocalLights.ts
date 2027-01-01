import type { Light, Object3D, Scene } from 'three'

interface LocalLightState {
  masks: Map<Light, number>
  onAdded: (event: { child: Object3D }) => void
  onRemoved: (event: { child: Object3D }) => void
}

const states = new WeakMap<Scene, LocalLightState>()

/**
 * Exclude local lights from the renderer's camera layer during performance mode.
 * Keep visibility, intensity and other authored light settings untouched.
 */
export function setPerformanceLocalLights(scene: Scene, enabled: boolean): void {
  const previous = states.get(scene)
  if (enabled === Boolean(previous)) return
  if (previous) {
    scene.removeEventListener('childadded', previous.onAdded)
    scene.removeEventListener('childremoved', previous.onRemoved)
    for (const [light, mask] of previous.masks) light.layers.mask = mask
    states.delete(scene)
    return
  }

  const masks = new Map<Light, number>()
  const visit = (object: Object3D, exclude: boolean): void => {
    object.traverse((child) => {
      const light = child as Light & { isPointLight?: boolean; isSpotLight?: boolean }
      if (!light.isPointLight && !light.isSpotLight) return
      if (exclude) {
        if (!masks.has(light)) masks.set(light, light.layers.mask)
        light.layers.mask = 0
      } else {
        const mask = masks.get(light)
        if (mask !== undefined) light.layers.mask = mask
        masks.delete(light)
      }
    })
  }
  const onAdded = (event: { child: Object3D }): void => visit(event.child, true)
  const onRemoved = (event: { child: Object3D }): void => visit(event.child, false)
  visit(scene, true)
  scene.addEventListener('childadded', onAdded)
  scene.addEventListener('childremoved', onRemoved)
  states.set(scene, { masks, onAdded, onRemoved })
}
