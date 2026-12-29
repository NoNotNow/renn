import { test, expect, type Page } from '@playwright/test'
import type { GameTesterSnapshot, SnapshotEntity } from '../src/gameTester/snapshot'
import type { RennWorld } from '../src/types/world'

const WORLD_ID = 'project:game-tester-fixture'
const VEHICLE_ID = 'car'
const SCRIPT_ID = 'vehicle-session'
const POSITION_TOLERANCE = 2e-4

/** Extend the shared verification car fixture with a second avatar and an encounter-independent
 * script that switches the active avatar into the vehicle and tracks the ongoing ride. */
async function seedVehicleSession(page: Page): Promise<void> {
  await page.goto('/renn/play')
  await page.evaluate(async ({ worldId, vehicleId, scriptId }) => {
    const persistenceUrl = '/renn/src/persistence/indexedDb.ts'
    const fixtureUrl = '/renn/src/agent/fixtures/agentVerificationCarWorld.json'
    const { defaultPersistence } = await import(/* @vite-ignore */ persistenceUrl) as typeof import('../src/persistence/indexedDb')
    const fixture = await import(/* @vite-ignore */ fixtureUrl)
    const world: RennWorld = structuredClone(fixture.default)
    const car = world.entities.find(({ id }) => id === vehicleId)
    if (!car) throw new Error('Verification car is missing.')
    car.avatar = {}
    world.world.camera = { control: 'follow', mode: 'thirdPerson', target: 'player' }
    world.entities.push({
      id: 'player', avatar: {}, bodyType: 'static', shape: { type: 'sphere', radius: 0.4 },
      position: [10, 0.5, 10], scripts: [scriptId],
    })
    world.scripts = {
      ...world.scripts,
      [scriptId]: {
        event: 'onUpdate',
        source: `
          ctx.ride ??= { boarded: false, vehicleId: ${JSON.stringify(vehicleId)}, ticks: 0 };
          if (!ctx.ride.boarded) ctx.ride.boarded = ctx.setCurrentAvatar(ctx.ride.vehicleId);
          if (ctx.ride.boarded) ctx.ride.ticks += 1;
        `,
      },
    }
    await defaultPersistence.savePlaySessionWorld(world, new Map(), { id: worldId, name: 'Vehicle fixture' })
  }, { worldId: WORLD_ID, vehicleId: VEHICLE_ID, scriptId: SCRIPT_ID })
}

async function readSavedSnapshot(page: Page, name: string): Promise<GameTesterSnapshot> {
  return page.evaluate(async (saveName) => {
    const storeUrl = '/renn/src/gameTester/saves/store.ts'
    const { gameTesterSaveStore } = await import(/* @vite-ignore */ storeUrl) as typeof import('../src/gameTester/saves/store')
    const info = (await gameTesterSaveStore.list()).find((item) => item.name === saveName)
    if (!info) throw new Error(`Missing save ${saveName}.`)
    return (await gameTesterSaveStore.load(info.id)).payload.snapshot
  }, name)
}

function maxComponentError(actual: readonly number[], expected: readonly number[]): number {
  expect(actual).toHaveLength(expected.length)
  return Math.max(...actual.map((component, index) => Math.abs(component - expected[index]!)))
}

function vehicle(snapshot: GameTesterSnapshot): SnapshotEntity {
  const entity = snapshot.simulation.entities.find(({ id }) => id === VEHICLE_ID)
  if (!entity) throw new Error('Saved vehicle is missing.')
  return entity
}

function expectVehicleState(snapshot: GameTesterSnapshot): void {
  expect(snapshot.worldId).toBe(WORLD_ID)
  expect(snapshot.simulation.activeAvatarId).toBe(VEHICLE_ID)
  const script = snapshot.simulation.scripts?.contexts?.find(({ scriptId }) => scriptId === SCRIPT_ID)
  expect(script?.values.ride).toMatchObject({ boarded: true, vehicleId: VEHICLE_ID, ticks: expect.any(Number) })
  expect((script?.values.ride as { ticks: number }).ticks).toBeGreaterThan(0)
}

test.use({
  viewport: { width: 1100, height: 760 },
  launchOptions: { args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
})

test.describe('Game Tester vehicle saves', () => {
  test('restores a moving vehicle and its boarded player after a page reload', async ({ page }) => {
    test.setTimeout(180_000)
    const pageErrors: Error[] = []
    page.on('pageerror', (error) => pageErrors.push(error))
    await seedVehicleSession(page)

    await page.goto('/renn/play?session=1')
    await page.getByRole('button', { name: 'Spieltester', exact: true }).click()
    await page.getByRole('tab', { name: 'Spielstände' }).click()
    const quickSave = page.getByRole('button', { name: 'Schnell speichern' })
    // The overlay can open before the physics registry is ready. Schnellspeicherstand provides the public
    // readiness check and retries without depending on component or runtime internals.
    await expect(async () => {
      await quickSave.click({ timeout: 10_000 })
      await expect(page.getByText('Gespeichert: Schnellspeicherstand.', { exact: true })).toBeVisible({ timeout: 2000 })
    }).toPass({ timeout: 90_000, intervals: [500, 1000, 2000] })

    await page.mouse.click(750, 350)
    await page.keyboard.down('w')
    try {
      // Hold the real game key for three seconds so the saved car has non-zero velocity.
      await page.waitForTimeout(3000)
    } finally { await page.keyboard.up('w') }
    await page.getByRole('button', { name: 'Neuer Spielstand' }).click()
    const saveDialog = page.getByRole('dialog', { name: 'Neuer Spielstand' })
    await expect(saveDialog.getByRole('textbox', { name: 'Name des Spielstands' })).toBeFocused()
    await saveDialog.getByRole('textbox', { name: 'Name des Spielstands' }).fill('Checkpoint')
    await saveDialog.getByRole('button', { name: 'Speichern' }).click()
    await expect(page.getByText('Gespeichert: Checkpoint.', { exact: true })).toBeVisible({ timeout: 30_000 })
    const original = await readSavedSnapshot(page, 'Checkpoint')
    expectVehicleState(original)
    expect(Math.hypot(...vehicle(original).linearVelocity!)).toBeGreaterThan(0.2)

    await page.reload()
    await page.getByRole('button', { name: 'Spieltester', exact: true }).click()
    await page.getByRole('tab', { name: 'Spielstände' }).click()
    const checkpoint = page.getByRole('button', { name: /Spielstand auswählen: Checkpoint/ })
    await expect(checkpoint).toBeVisible({ timeout: 30_000 })
    await checkpoint.click()
    await page.getByRole('checkbox', { name: 'Pausiert laden' }).check()
    await page.getByRole('button', { name: 'Spielstand laden: Checkpoint' }).click()
    await expect(page.getByText('Geladen: Checkpoint (pausiert).', { exact: true })).toBeVisible({ timeout: 70_000 })
    await expect(page.getByRole('button', { name: 'Spiel fortsetzen' })).toBeVisible()

    await page.getByRole('button', { name: 'Neuer Spielstand' }).click()
    await saveDialog.getByRole('textbox', { name: 'Name des Spielstands' }).fill('Restored')
    await saveDialog.getByRole('textbox', { name: 'Name des Spielstands' }).press('Enter')
    await expect(page.getByText('Gespeichert: Restored.', { exact: true })).toBeVisible({ timeout: 30_000 })
    const restored = await readSavedSnapshot(page, 'Restored')
    expectVehicleState(restored)
    expect(restored.worldHash).toBe(original.worldHash)
    expect(restored.simulation.tick).toBe(original.simulation.tick)
    expect(restored.simulation.time).toBeCloseTo(original.simulation.time, 6)
    const rideState = (snapshot: GameTesterSnapshot) => snapshot.simulation.scripts?.contexts?.find(({ scriptId }) => scriptId === SCRIPT_ID)?.values.ride
    expect(rideState(restored)).toEqual(rideState(original))
    expect(restored.simulation.entities.map(({ id }) => id).sort()).toEqual(original.simulation.entities.map(({ id }) => id).sort())

    let maxError = 0
    const originalEntities = new Map(original.simulation.entities.map((entity) => [entity.id, entity]))
    for (const actual of restored.simulation.entities) {
      const expected = originalEntities.get(actual.id)!
      for (const key of ['position', 'scale', 'linearVelocity', 'angularVelocity'] as const) {
        expect(Boolean(actual[key])).toBe(Boolean(expected[key]))
        if (actual[key] && expected[key]) maxError = Math.max(maxError, maxComponentError(actual[key], expected[key]))
      }
      // q and -q represent the same orientation.
      maxError = Math.max(maxError, Math.min(
        maxComponentError(actual.quaternion, expected.quaternion),
        maxComponentError(actual.quaternion.map((component) => -component), expected.quaternion),
      ))
    }
    expect(maxError).toBeLessThan(POSITION_TOLERANCE)
    expect(pageErrors).toEqual([])
  })
})
