import * as THREE from 'three'
import { getSceneUserData } from '@/types/sceneUserData'
import {
  resolveWorldPointLights,
  resolveWorldSpotLights,
  type Vec3,
  type WorldSettings,
} from '@/types/world'

function toColor(rgb: Vec3): THREE.Color {
  return new THREE.Color(rgb[0], rgb[1], rgb[2])
}

/**
 * Creates the world's extra `pointLights` / `spotLights` and adds them to `scene`, next to the
 * ambient and directional light. Returns the created lights so the loader can hand them to
 * {@link disposeWorldLights}; a world that omits both lists creates nothing at all.
 *
 * Neither kind casts shadows: `castShadow` is left at the three.js default (false), so the new
 * lights never add a shadow pass and never depend on `world.shadowsEnabled`.
 */
export function createWorldLights(scene: THREE.Scene, settings: WorldSettings): THREE.Light[] {
  const created: THREE.Light[] = []

  for (const spec of resolveWorldPointLights(settings.pointLights)) {
    const light = new THREE.PointLight(toColor(spec.color), spec.intensity, spec.distance, spec.decay)
    light.position.set(spec.position[0], spec.position[1], spec.position[2])
    light.name = 'worldPointLight'
    scene.add(light)
    created.push(light)
  }

  for (const spec of resolveWorldSpotLights(settings.spotLights)) {
    const light = new THREE.SpotLight(
      toColor(spec.color),
      spec.intensity,
      spec.distance,
      spec.angle,
      spec.penumbra,
      spec.decay,
    )
    light.position.set(spec.position[0], spec.position[1], spec.position[2])
    light.target.position.set(spec.target[0], spec.target[1], spec.target[2])
    light.name = 'worldSpotLight'
    scene.add(light)
    // The target is a separate Object3D, as for the directional light.
    scene.add(light.target)
    created.push(light)
  }

  return created
}

/**
 * Removes the lights created by {@link createWorldLights} from `scene` and disposes them (three
 * 0.188 frees the light's shadow map here, so enabling shadows later leaks nothing). A no-op for
 * scenes loaded before this feature or from worlds without light lists.
 */
export function disposeWorldLights(scene: THREE.Scene): void {
  const userData = getSceneUserData(scene)
  const lights = userData.worldLights
  if (!lights) return
  delete userData.worldLights
  for (const light of lights) {
    scene.remove(light)
    const spot = light as THREE.SpotLight
    if (spot.isSpotLight) scene.remove(spot.target)
    light.dispose()
  }
}
