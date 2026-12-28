import type { GameTesterSnapshot } from '../snapshot'

/** A compact fallback preview from the captured runtime poses, independent of the renderer. */
export function gameTesterPosePreview(snapshot: GameTesterSnapshot): string | null {
  const entities = snapshot.simulation.entities
    .filter(({ position: [x, , z] }) => Number.isFinite(x) && Number.isFinite(z))
  if (!entities.length) return null

  const width = 300
  const height = 150
  const margin = 12
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
  for (const { position: [x, , z] } of entities) {
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minZ = Math.min(minZ, z)
    maxZ = Math.max(maxZ, z)
  }
  const scale = Math.min((width - 2 * margin) / Math.max(1, maxX - minX), (height - 2 * margin) / Math.max(1, maxZ - minZ))
  const centerX = minX + (maxX - minX) / 2
  const centerZ = minZ + (maxZ - minZ) / 2
  const markers = entities.map(({ position: [x, , z], id }) => {
    const active = id === snapshot.simulation.activeAvatarId
    return `<circle cx="${(width / 2 + (x - centerX) * scale).toFixed(1)}" cy="${(height / 2 + (z - centerZ) * scale).toFixed(1)}" r="${active ? 5 : 2}" fill="${active ? '#fbbf24' : '#93c5fd'}"/>`
  }).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height + 20}" viewBox="0 0 ${width} ${height + 20}"><rect width="100%" height="100%" fill="#182435"/>${markers}<text x="12" y="${height + 12}" font-family="sans-serif" font-size="11" fill="#cbd5e1">Runtime entity positions · top view</text></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
