/**
 * Default plane mesh dimensions (must match `PlaneGeometry` args in createPrimitive / createShapeGeometry).
 * Full width and height are both `PLANE_GEOMETRY_MAX_EDGE` world units before entity scale.
 */
export const PLANE_GEOMETRY_HALF_EXTENT = 100
export const PLANE_GEOMETRY_MAX_EDGE = PLANE_GEOMETRY_HALF_EXTENT * 2

/**
 * Large scaled planes need smaller triangles for reliable depth interpolation
 * near the camera, particularly on mobile GPUs. UVs remain continuous.
 */
export const PLANE_GEOMETRY_SEGMENTS = 16
