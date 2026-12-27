import * as THREE from 'three'

/** Rotation matrix to convert Z-up (e.g. Blender, CAD) to Y-up (Three.js). */
const Z_UP_TO_Y_UP = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1)

/**
 * If the scene's bounding box suggests Z-up (Z is the dominant axis), applies a -90° X
 * rotation to convert to Y-up for Three.js. Mutates the scene in place.
 * Call before normalizeSceneToUnitCube.
 */
export function convertZUpToYUpIfNeeded(scene: THREE.Object3D): void {
  // An authored axis takes precedence over bounds, which can change with poses
  // or extended parts. GLTFLoader puts root-node extras in userData.
  if (scene.userData.rennUpAxis === 'Y' || scene.children.some((child) => child.userData.rennUpAxis === 'Y')) return
  scene.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(scene)
  if (box.isEmpty()) return
  const size = box.getSize(new THREE.Vector3())
  const maxDim = Math.max(size.x, size.y, size.z)
  if (maxDim <= 0) return
  // If Z is the dominant (tallest) axis, assume Z-up
  if (size.z >= size.x && size.z >= size.y) {
    scene.applyMatrix4(Z_UP_TO_Y_UP)
  }
}

/**
 * Normalizes a scene so all mesh geometry fits in a 1×1×1 cube centered at the origin.
 * Computes world-space bounding box, then bakes (center + scale) into each mesh's
 * position attribute and resets mesh transforms. Mutates the scene in place.
 *
 * Used at import time for trimesh shapes and entity.model so stored geometry is
 * in [-0.5, 0.5]³; entity scale is then applied in physics/rendering.
 */
export function normalizeSceneToUnitCube(scene: THREE.Object3D): void {
  scene.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(scene)
  if (box.isEmpty()) {
    return
  }

  const center = box.getCenter(new THREE.Vector3())
  const size = box.getSize(new THREE.Vector3())
  const maxDim = Math.max(size.x, size.y, size.z)
  if (maxDim <= 0) {
    return
  }
  const scale = 1 / maxDim

  const vWorld = new THREE.Vector3()
  scene.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.geometry) {
      return
    }
    const mesh = child
    // A cloned GLTF scene can still share geometry with its source or other
    // meshes. Baking transforms must not alter those other instances.
    mesh.geometry = mesh.geometry.clone()
    const positionAttr = mesh.geometry.getAttribute('position')
    if (!positionAttr) {
      return
    }

    mesh.updateMatrixWorld(true)
    const worldMatrix = mesh.matrixWorld
    const vertexCount = positionAttr.count

    for (let j = 0; j < vertexCount; j++) {
      vWorld.fromBufferAttribute(positionAttr, j).applyMatrix4(worldMatrix)
      vWorld.sub(center).multiplyScalar(scale)
      positionAttr.setXYZ(j, vWorld.x, vWorld.y, vWorld.z)
    }

    if (positionAttr.needsUpdate !== undefined) {
      positionAttr.needsUpdate = true
    }

    mesh.position.set(0, 0, 0)
    mesh.quaternion.identity()
    mesh.scale.set(1, 1, 1)

    mesh.geometry.computeVertexNormals()
    // GLTFLoader caches bounds in the original coordinates. Refresh them after
    // baking or frustum culling and raycasts can discard visible mesh parts.
    mesh.geometry.computeBoundingBox()
    mesh.geometry.computeBoundingSphere()
  })
}
