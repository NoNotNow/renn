import type { Entity, Vec3 } from '@/types/world'
import { PLANE_GEOMETRY_MAX_EDGE } from '@/loader/planeGeometryConstants'

export type MapFeatureKind = 'road' | 'water' | 'building' | 'landmark'
export interface MapFeature {
  id: string
  kind: MapFeatureKind
  x: number
  z: number
  width: number
  depth: number
  angle: number
  round: boolean
  moving?: boolean
}
export interface MapBounds { minX: number; maxX: number; minZ: number; maxZ: number }
export interface MapPose { position: Vec3; forward: Vec3; source: 'player' | 'camera' }
export interface MapLabel { id: string; name: string; x: number; z: number; kind?: 'landmark' }
export interface PlacedMapLabel {
  id: string
  name: string
  x: number
  y: number
  anchorX: number
  anchorY: number
}

/** A schematic top-down view of recognizable, visible world objects. */
export function worldMapFeatures(entities: Entity[]): MapFeature[] {
  const result: MapFeature[] = []
  for (const entity of entities) {
    if (entity.visible === false || !entity.position) continue
    const text = `${entity.name ?? ''} ${entity.id}`.toLowerCase()
    if (/skybox|sky dome|background/.test(text)) continue
    let kind: MapFeatureKind | undefined
    if (/\b(road|street|avenue|crossway|bridge|path|roundabout|approach paving|straße|strasse|weg|brücke)\b/.test(text)) kind = 'road'
    else if (/\b(river|lake|water|pond|fluss|see|wasser|teich)\b/.test(text)) kind = 'water'
    else if (/\b(house|building|hall|palace|tower|temple|market|haus|palast|turm|tempel)\b/.test(text) || /baked-visual-house-/.test(text)) kind = 'building'
    else if (/\b(plaza|statue|station|rocket|platz|rakete)\b/.test(text)) kind = 'landmark'
    if (!kind) continue
    const shape = entity.shape
    const scale = entity.scale ?? [1, 1, 1]
    let width: number, depth: number, round = false
    if (entity.model && entity.modelScale) {
      width = Math.abs(entity.modelScale[0] * scale[0]) * .85
      depth = Math.abs(entity.modelScale[2] * scale[2]) * .85
    } else if (shape?.type === 'box') {
      width = shape.width * Math.abs(scale[0])
      depth = shape.depth * Math.abs(scale[2])
    } else if (shape?.type === 'cylinder' || shape?.type === 'cone' || shape?.type === 'sphere') {
      width = 2 * shape.radius * Math.abs(scale[0])
      depth = 2 * shape.radius * Math.abs(scale[2])
      round = true
    } else if (shape?.type === 'pyramid') {
      width = shape.baseSize * Math.abs(scale[0])
      depth = shape.baseSize * Math.abs(scale[2])
    } else continue
    if (!Number.isFinite(width + depth + entity.position[0] + entity.position[2]) ||
      width < .5 || depth < .5) continue
    result.push({ id: entity.id, kind, x: entity.position[0], z: entity.position[2],
      width, depth, round, angle: -(entity.rotation?.[1] ?? 0) * 180 / Math.PI,
      ...(entity.bodyType === 'dynamic' || entity.bodyType === 'kinematic' ? { moving: true } : {}) })
  }
  return result
}

/** Runtime positions override document poses for moving features when available. */
export function mapFeaturesAtLivePositions(
  features: MapFeature[], readPosition?: (id: string) => Vec3 | null
): MapFeature[] {
  if (!readPosition) return features
  return features.map(feature => {
    if (!feature.moving) return feature
    const position = readPosition(feature.id)
    if (!position || !Number.isFinite(position[0]) || !Number.isFinite(position[2])) return feature
    return { ...feature, x: position[0], z: position[2] }
  })
}

/** Named settlement centers and explicit landmarks provide map orientation. */
export function worldMapLabels(entities: Entity[]): MapLabel[] {
  const labels: MapLabel[] = []
  for (const entity of entities) {
    if (entity.visible === false || !entity.position) continue
    if (entity.mapLabel?.trim()) {
      labels.push({ id: entity.id, name: entity.mapLabel.trim(), x: entity.position[0], z: entity.position[2], kind: 'landmark' })
      continue
    }
    if (!entity.name) continue
    const match = /^(.*?)\s*•\s*(plaza base|district terrace|roundabout|inner floor)$/i.exec(entity.name)
    if (!match?.[1]) continue
    labels.push({ id: entity.id, name: match[1], x: entity.position[0], z: entity.position[2] })
  }
  return labels
}

/** Keep nearby settlement names readable in the overview. */
export function placeMapLabels(
  labels: MapLabel[], cx: number, cz: number, scale: number, width: number, height: number
): PlacedMapLabel[] {
  const placed: PlacedMapLabel[] = []
  const boxes: { left: number; right: number; top: number; bottom: number }[] = []
  for (const label of labels) {
    const anchorX = width / 2 + (label.x - cx) * scale
    const anchorY = height / 2 + (label.z - cz) * scale
    if (anchorX < 0 || anchorX > width || anchorY < 0 || anchorY > height) continue
    const half = Math.min(width / 2 - 4, label.name.length * 3.8 + 5)
    const x = Math.max(half + 4, Math.min(width - half - 4, anchorX))
    for (const offset of [-10, -27, 21, -44, 38, -61, 55]) {
      const y = anchorY + offset
      const box = { left: x - half, right: x + half, top: y - 14, bottom: y + 3 }
      if (box.top < 3 || box.bottom > height - 3 || boxes.some(b =>
        box.left < b.right && box.right > b.left && box.top < b.bottom && box.bottom > b.top)) continue
      boxes.push(box)
      placed.push({ id: label.id, name: label.name, x, y, anchorX, anchorY })
      break
    }
  }
  return placed
}

export function mapBounds(features: MapFeature[], position?: Vec3): MapBounds {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
  for (const f of features) {
    // Rotation may swap axes, so use the enclosing circle.
    const radius = Math.hypot(f.width, f.depth) / 2
    minX = Math.min(minX, f.x - radius); maxX = Math.max(maxX, f.x + radius)
    minZ = Math.min(minZ, f.z - radius); maxZ = Math.max(maxZ, f.z + radius)
  }
  if (position) {
    minX = Math.min(minX, position[0]); maxX = Math.max(maxX, position[0])
    minZ = Math.min(minZ, position[2]); maxZ = Math.max(maxZ, position[2])
  }
  if (!Number.isFinite(minX)) return { minX: -50, maxX: 50, minZ: -50, maxZ: 50 }
  return { minX, maxX, minZ, maxZ }
}

/** Bounds for playable terrain, ignoring skyboxes and oversized background planes. */
export function mapWorldBounds(features: MapFeature[], entities: Entity[], position?: Vec3): MapBounds {
  const terrain: MapFeature[] = []
  const backgroundGround: MapFeature[] = []
  for (const entity of entities) {
    const name = `${entity.name ?? ''} ${entity.id}`.toLowerCase()
    if (entity.visible === false || !entity.position || /sky|dome|background|decor/.test(name) ||
      !/\b(ground|terrain|landscape|mountain|mountains|hill|hills|ridge|foothill|boden|gebirge|berg|berge)\b/.test(name)) continue
    const shape = entity.shape, scale = entity.scale ?? [1, 1, 1]
    let width: number, depth: number
    if (shape?.type === 'plane') {
      // Primitive planes lie in their local XY plane before rotation and scaling.
      width = PLANE_GEOMETRY_MAX_EDGE * Math.abs(scale[0])
      depth = PLANE_GEOMETRY_MAX_EDGE * Math.abs(scale[1])
    } else if (shape?.type === 'box') {
      width = shape.width * Math.abs(scale[0]); depth = shape.depth * Math.abs(scale[2])
    } else if (shape?.type === 'sphere' || shape?.type === 'cylinder') {
      width = 2 * shape.radius * Math.abs(scale[0]); depth = 2 * shape.radius * Math.abs(scale[2])
    } else continue
    if (!Number.isFinite(width + depth + entity.position[0] + entity.position[2]) ||
      width < .5 || depth < .5) continue
    const feature: MapFeature = { id: entity.id, kind: 'landmark', x: entity.position[0], z: entity.position[2],
      width, depth, angle: -(entity.rotation?.[1] ?? 0) * 180 / Math.PI, round: false }
    // A very large generic ground plane often extends far beyond the playable area.
    // Keep it as a fallback for worlds without other mapped terrain or features.
    if (/\bground\b/.test(name) && shape?.type === 'plane' && (width > 1000 || depth > 1000)) {
      backgroundGround.push(feature)
    } else terrain.push(feature)
  }
  return mapBounds([...features, ...terrain, ...(!features.length && !terrain.length ? backgroundGround : [])], position)
}

export function fitMapScale(bounds: MapBounds, width: number, height: number): number {
  return Math.min(width / Math.max(50, bounds.maxX - bounds.minX),
    height / Math.max(50, bounds.maxZ - bounds.minZ)) * .88
}
