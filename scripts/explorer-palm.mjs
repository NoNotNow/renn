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
    const x = position.getX(i), y = position.getY(i)
    if (z < 0) {
      // Fade to the original surface at the edge of the palm.
      position.setZ(i, z + hollow * z ** 4)
      const slope = 1 + 4 * hollow * z ** 3
      direction.set(x * slope, y * slope, z).normalize()
    } else direction.set(x, y, z)
    // Narrow the wrist end while retaining the width at the knuckles.
    const width = 1 - .18 * y
    position.setX(i, x * width)
    direction.set(direction.x / width, direction.y + .18 * x * direction.x / width, direction.z).normalize()
    normal.setXYZ(i, direction.x, direction.y, direction.z)
  }
  return geometry
}
