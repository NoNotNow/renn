import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { FollowObstacles } from './safeFollow'
import { FollowRecovery } from './followRecovery'

describe('follow recovery', () => {
  it('uses traversed pivots to recover around a wall without crossing it', () => {
    const scene = new THREE.Scene()
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.2, 5, 4), new THREE.MeshBasicMaterial())
    wall.userData.entityId = 'wall'
    scene.add(wall)
    const obstacles = new FollowObstacles(scene)
    const recovery = new FollowRecovery(obstacles)
    const camera = new THREE.Vector3(-2, 0, 0)
    const pivot = new THREE.Vector3()
    // The player walks around the end of the wall while the camera remains
    // on its original side.
    const corners = [
      new THREE.Vector3(-2, 0, 0), new THREE.Vector3(-2, 0, 3),
      new THREE.Vector3(2, 0, 3), new THREE.Vector3(2, 0, 0),
    ]
    for (let i = 1; i < corners.length; i++) {
      for (let j = 0; j <= 20; j++) {
        pivot.lerpVectors(corners[i - 1], corners[i], j / 20)
        recovery.update(pivot, camera, 10, 0.15, 'runner', 1 / 60)
      }
    }
    let recovered = false
    for (let i = 0; i < 1000; i++) {
      const active = recovery.update(pivot, camera, 10, 0.15, 'runner', 1 / 60)
      if (!active && camera.x > 0) { recovered = true; break }
      if (!active) continue
      const next = camera.clone().lerp(recovery.goal, Math.min(1, 0.15 / Math.max(0.001, camera.distanceTo(recovery.goal))))
      const distance = camera.distanceTo(next)
      expect(obstacles.sweep(camera, next, 0.15, 'runner')).toBeGreaterThanOrEqual(distance - 0.001)
      camera.copy(next)
    }
    expect(recovered).toBe(true)
  })
})
