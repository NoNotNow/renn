import { SphereGeometry, Vector3 } from 'three'

// Sculpt the palm in local space. The fingers curl toward -Z; +Z is the back.
export function createExplorerPalmGeometry() {
  const geometry = new SphereGeometry(1, 32, 24)
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const direction = new Vector3()
  const hollow = 0.6
  for (let i = 0; i < position.count; i++) {
    const z = position.getZ(i)
    if (z >= 0) continue
    // Fade to the original surface at the edge of the palm.
    position.setZ(i, z + hollow * z ** 4)
    // Transform the sphere normal with the deformation's cofactor matrix.
    const slope = 1 + 4 * hollow * z ** 3
    direction.set(position.getX(i) * slope, position.getY(i) * slope, z).normalize()
    normal.setXYZ(i, direction.x, direction.y, direction.z)
  }
  return geometry
}
