import { test, expect, type Page } from '@playwright/test'
import type { GameTesterSnapshot, SnapshotEntity } from '../src/gameTester/snapshot'

/**
 * The optional game tester in **edit mode** (Builder): it opens with the same launcher and shortcuts as in Play,
 * saves the running editor simulation, and — after an explicit confirmation — replaces the editor document with
 * the saved source world and applies the snapshot. Cancelling the confirmation changes nothing.
 */
const QUICK_SAVE = 'Schnellspeicherstand'
const LOADED_SAVE = 'Nach dem Laden'
const STEPPED_SAVE = 'Nach Schritt'
const POSITION_TOLERANCE = 2e-4

const CONFIRM_TEXT = /Die Welt im Editor wird durch den gespeicherten Stand ersetzt/

async function readSnapshot(page: Page, name: string): Promise<GameTesterSnapshot> {
  return page.evaluate(async (saveName) => {
    const storeUrl = '/renn/src/gameTester/saves/store.ts'
    const { gameTesterSaveStore } = await import(/* @vite-ignore */ storeUrl) as typeof import('../src/gameTester/saves/store')
    const info = (await gameTesterSaveStore.list()).find((item) => item.name === saveName)
    if (!info) throw new Error(`Missing save ${saveName}.`)
    return (await gameTesterSaveStore.load(info.id)).payload.snapshot
  }, name)
}

function entity(snapshot: GameTesterSnapshot, id: string): SnapshotEntity {
  const match = snapshot.simulation.entities.find((item) => item.id === id)
  if (!match) throw new Error(`Saved entity ${id} is missing.`)
  return match
}

function expectSameComponent(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(POSITION_TOLERANCE)
}

test.use({
  viewport: { width: 1200, height: 820 },
  launchOptions: { args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
})

test('game tester in edit mode: capture, confirmed load, cancel and Schritt', async ({ page }) => {
  test.setTimeout(420_000)
  const pageErrors: Error[] = []
  page.on('pageerror', (error) => pageErrors.push(error))

  // The Builder renders the sample world and simulates it live ("runPhysics/runScripts" are on).
  await page.goto('/renn/')
  await expect(page.locator('canvas[data-renderer]').first()).toBeVisible({ timeout: 90_000 })
  await expect(page.getByRole('button', { name: 'Spieltester', exact: true })).toBeVisible({ timeout: 60_000 })
  await page.getByRole('button', { name: 'Spieltester', exact: true }).click()
  await expect(page.getByTestId('game-tester-panel')).toBeVisible()

  // Quick save of the running editor simulation (the panel's readiness check retries while the registry starts).
  await page.getByRole('tab', { name: 'Spielstände' }).click()
  const quickSave = page.getByRole('button', { name: 'Schnell speichern' })
  await expect(async () => {
    await quickSave.click({ timeout: 10_000 })
    await expect(page.getByText(`Gespeichert: ${QUICK_SAVE}.`, { exact: true })).toBeVisible({ timeout: 2000 })
  }).toPass({ timeout: 120_000, intervals: [500, 1000, 2000] })
  const saved = await readSnapshot(page, QUICK_SAVE)
  const movingIds = saved.simulation.entities.filter((item) => item.linearVelocity).map((item) => item.id)
  expect(movingIds.length).toBeGreaterThan(0)

  // Let the editor simulation advance so the stored situation differs from the live one.
  await page.waitForTimeout(2000)

  // Loading replaces the editor document, so the tester asks first.
  await page.getByRole('checkbox', { name: 'Pausiert laden' }).check()
  await page.getByRole('button', { name: 'Schnell laden', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(CONFIRM_TEXT)).toBeVisible()
  await page.getByRole('button', { name: 'Welt ersetzen und laden' }).click()
  await expect(page.getByText(`Geladen: ${QUICK_SAVE} (pausiert).`, { exact: true })).toBeVisible({ timeout: 120_000 })
  // "pausiert" is the editor's own freeze: the tester offers to resume it.
  await expect(page.getByRole('button', { name: 'Spiel fortsetzen' })).toBeVisible()

  // The stored snapshot is applied: a fresh capture of the paused editor matches it.
  await page.getByRole('button', { name: 'Neuer Spielstand' }).click()
  const saveDialog = page.getByRole('dialog', { name: 'Neuer Spielstand' })
  await saveDialog.getByRole('textbox', { name: 'Name des Spielstands' }).fill(LOADED_SAVE)
  await saveDialog.getByRole('button', { name: 'Speichern' }).click()
  await expect(page.getByText(`Gespeichert: ${LOADED_SAVE}.`, { exact: true })).toBeVisible({ timeout: 90_000 })
  const restored = await readSnapshot(page, LOADED_SAVE)
  expect(restored.simulation.tick).toBe(saved.simulation.tick)
  expect(restored.simulation.activeAvatarId).toBe(saved.simulation.activeAvatarId)
  for (const id of movingIds) {
    const before = entity(saved, id)
    const after = entity(restored, id)
    for (let axis = 0; axis < 3; axis += 1) expectSameComponent(after.position[axis]!, before.position[axis]!)
  }

  // Schritt advances exactly one fixed tick of the paused editor simulation.
  await page.getByRole('button', { name: 'Schritt', exact: true }).click()
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: 'Neuer Spielstand' }).click()
  await saveDialog.getByRole('textbox', { name: 'Name des Spielstands' }).fill(STEPPED_SAVE)
  await saveDialog.getByRole('textbox', { name: 'Name des Spielstands' }).press('Enter')
  await expect(page.getByText(`Gespeichert: ${STEPPED_SAVE}.`, { exact: true })).toBeVisible({ timeout: 90_000 })
  const stepped = await readSnapshot(page, STEPPED_SAVE)
  expect(stepped.simulation.tick).toBe(saved.simulation.tick + 1)

  // Cancelling the confirmation leaves the editor untouched and the tester usable.
  await page.getByRole('button', { name: 'Schnell laden', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Abbrechen' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.getByTestId('game-tester-panel')).toBeVisible()
  await expect(page.locator('canvas[data-renderer]').first()).toBeVisible()
  await page.getByRole('button', { name: 'Spiel fortsetzen' }).click()
  await expect(page.getByRole('button', { name: 'Spiel pausieren' })).toBeVisible()
  await expect(page.getByText('Schritt ist nur bei pausiertem Spiel möglich.')).toBeVisible()

  // The editor is still alive: closing the panel leaves only the launcher.
  await page.getByRole('button', { name: 'Spieltester ausblenden' }).click()
  await expect(page.getByTestId('game-tester-panel')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Spieltester', exact: true })).toBeVisible()

  expect(pageErrors).toEqual([])
})
