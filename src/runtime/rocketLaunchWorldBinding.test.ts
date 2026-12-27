import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Entity } from '@/types/world'
import { discoverRocketLaunchSites } from '@/runtime/rocketLaunchRuntime'

/**
 * Binds the launch runtime to the world that actually ships: the split Aurora sites in
 * `self_hunt_rebuild` must resolve to three launcher/vehicle pairs, each vehicle resting on
 * its pad with the support collider directly underneath.
 */

const WORLD_PATH = resolve(
  process.cwd(),
  'public/exampleWorlds/self_hunt_rebuild/world.json',
)

interface ShippedWorld {
  entities: Entity[]
}

function readWorld(): ShippedWorld {
  return JSON.parse(readFileSync(WORLD_PATH, 'utf8')) as ShippedWorld
}

describe('rocket launch binding in self_hunt_rebuild', () => {
  it('resolves one launch site per Aurora pad', () => {
    const sites = discoverRocketLaunchSites(readWorld().entities)
    expect(sites.map((site) => site.vehicleId).sort()).toEqual([
      'aurora-vehicle-east',
      'aurora-vehicle-south',
      'aurora-vehicle-west',
    ])
  })

  it('pairs every vehicle with the support collider under it', () => {
    const { entities } = readWorld()
    const sites = discoverRocketLaunchSites(entities)
    for (const site of sites) {
      const vehicle = entities.find((entity) => entity.id === site.vehicleId)!
      const support = entities.find((entity) => entity.id === site.supportId)!
      expect(support.name).toMatch(/rocket support/i)
      expect(support.colliderEnabled).toBe(true)
      // The model's own axis sits slightly off the collider centre; the split preserved the
      // original placement, so the pairing tolerance covers the authored offset.
      const vehiclePosition = vehicle.position ?? [0, 0, 0]
      const supportPosition = support.position ?? [0, 0, 0]
      expect(Math.abs(vehiclePosition[0] - supportPosition[0])).toBeLessThan(2)
      expect(Math.abs(vehiclePosition[2] - supportPosition[2])).toBeLessThan(2)
    }
  })

  it('rests each vehicle with its engine exit just above the pad deck', () => {
    const { entities } = readWorld()
    for (const site of discoverRocketLaunchSites(entities)) {
      const vehicle = entities.find((entity) => entity.id === site.vehicleId)!
      const modelScale = vehicle.modelScale ?? [1, 1, 1]
      // The loader keeps the model's tallest dimension as `modelScale`, and the vehicle is
      // height-dominant, so the engine exit is half a vehicle-height below its centre.
      expect(modelScale[0]).toBe(modelScale[1])
      expect(modelScale[1]).toBe(modelScale[2])
      const engineExitY = (vehicle.position ?? [0, 0, 0])[1] - modelScale[0] / 2
      expect(engineExitY).toBeGreaterThan(0.5)
      expect(engineExitY).toBeLessThan(4)
    }
  })

  it('keeps the launch installation in place beside each vehicle', () => {
    const { entities } = readWorld()
    for (const site of discoverRocketLaunchSites(entities)) {
      const side = site.vehicleId.replace('aurora-vehicle-', '')
      const installation = entities.find((entity) => entity.id === `aurora-installation-${side}`)
      expect(installation?.model).toBe('aurora-launch-installation')
      expect(installation?.colliderEnabled).toBe(false)
    }
  })
})
