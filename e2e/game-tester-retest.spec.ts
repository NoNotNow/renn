import { test, expect, type Page } from '@playwright/test'
import type { GameTesterReport, GameTesterReportRetest } from '../src/gameTester/reports/types'
import type { GameTesterSnapshot } from '../src/gameTester/snapshot'
import type { RennWorld } from '../src/types/world'

const WORLD_ID = 'project:retest-fixture'
const DESCRIPTION = 'Die Sicht auf die rote Kiste ist schwierig.'
const NOTE = 'Die Kiste ist wieder gut zu sehen.'
const DAMAGE = 19

function fixtureWorld(changed = false): RennWorld {
  return {
    version: '1.0',
    world: {
      gravity: [0, 0, 0], ambientLight: [.6, .6, .6], skyColor: [.12, .23, .42],
      directionalLight: { direction: [1, 2, 1], intensity: 1.5 },
      camera: { control: 'free', mode: 'follow', target: '', defaultPosition: [0, 4, 10], defaultRotation: [-.28, 0, 0] },
    },
    entities: [
      { id: 'floor', bodyType: 'static', shape: { type: 'box', width: 30, height: .2, depth: 30 }, position: [0, -.2, 0], material: { color: [.3, .45, .2] } },
      { id: 'box', bodyType: 'static', shape: { type: 'box', width: 2, height: 2, depth: 2 }, position: changed ? [2, 1, 0] : [0, 1, 0], material: { color: [.9, .06, .12] }, scripts: ['status'] },
      { id: 'sphere', bodyType: 'static', shape: { type: 'sphere', radius: 1 }, position: [3, 1, -2], material: { color: [.05, .6, .9] } },
    ],
    // A numeric HUD value confirms that the simulation is running without requiring any script state redaction.
    scripts: { status: { event: 'onUpdate', source: `ctx.setDamage(${DAMAGE});` } },
  }
}

async function persistPlayWorld(page: Page, world: RennWorld): Promise<void> {
  await page.evaluate(async ({ world, worldId }) => {
    const persistenceUrl = '/renn/src/persistence/indexedDb.ts'
    const { defaultPersistence } = await import(/* @vite-ignore */ persistenceUrl) as typeof import('../src/persistence/indexedDb')
    await defaultPersistence.savePlaySessionWorld(world, new Map(), { id: worldId, name: 'Retest fixture' })
  }, { world, worldId: WORLD_ID })
}

interface CaptureReadback {
  id: string
  tick: number
  screenshotHash: string | null
  snapshot: GameTesterSnapshot
}
interface RetestReadback extends CaptureReadback {
  originalCaptureId: string
  outcome: GameTesterReportRetest['outcome']
  note: string
  createdAt: string
}

async function readReport(page: Page): Promise<{ report: GameTesterReport; captures: CaptureReadback[]; retests: RetestReadback[] } | null> {
  return page.evaluate(async (worldId) => {
    const url = '/renn/src/gameTester/reports/store.ts'
    const { gameTesterReportStore } = await import(/* @vite-ignore */ url) as typeof import('../src/gameTester/reports/store')
    const report = (await gameTesterReportStore.list()).find((item) => item.worldId === worldId)
    if (!report) return null
    const hash = async (blob: Blob | null) => blob
      ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())), (value) => value.toString(16).padStart(2, '0')).join('')
      : null
    const stored = await gameTesterReportStore.load(report.id)
    const retests = await gameTesterReportStore.loadRetests(report.id)
    return {
      report: stored.report,
      captures: await Promise.all(stored.captures.map(async (capture) => ({
        id: capture.id, tick: capture.tick, screenshotHash: await hash(capture.screenshot), snapshot: capture.payload.snapshot,
      }))),
      retests: await Promise.all(retests.map(async (capture) => ({
        id: capture.id, tick: capture.tick, screenshotHash: await hash(capture.screenshot), snapshot: capture.payload.snapshot,
        originalCaptureId: capture.originalCaptureId, outcome: capture.outcome, note: capture.note, createdAt: capture.createdAt,
      }))),
    }
  }, WORLD_ID)
}

async function waitForGame(page: Page): Promise<void> {
  await expect(page.locator('canvas[data-renderer]').first()).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('status', { name: 'Game status' })).toContainText(String(DAMAGE), { timeout: 60_000 })
}

async function openSavedReport(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Spieltester', exact: true }).click()
  const panel = page.getByTestId('game-tester-panel')
  await panel.getByRole('tab', { name: 'Berichte' }).click()
  const list = panel.getByRole('region', { name: 'Berichte im Spieltester' })
  await list.getByRole('textbox', { name: 'Berichte suchen' }).fill('rote Kiste')
  await list.getByRole('button', { name: `Bericht öffnen: ${DESCRIPTION}` }).click({ timeout: 30_000 })
  await expect(panel.getByRole('textbox', { name: 'Beschreibung' })).toHaveValue(DESCRIPTION)
}

test.use({
  viewport: { width: 1100, height: 760 },
  launchOptions: { args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
})

test('saves an independent retest and allows retesting a changed world', async ({ page }) => {
  test.setTimeout(180_000)
  const pageErrors: Error[] = []
  page.on('pageerror', (error) => pageErrors.push(error))
  await page.goto('/renn/play')
  await persistPlayWorld(page, fixtureWorld())
  await page.goto('/renn/play?session=1')
  await waitForGame(page)

  await page.getByRole('button', { name: 'Spieltester', exact: true }).click()
  const panel = page.getByTestId('game-tester-panel')
  await panel.getByRole('button', { name: 'Problem melden' }).click()
  const description = panel.getByRole('textbox', { name: 'Beschreibung' })
  await expect(description).toBeVisible({ timeout: 30_000 })
  await description.fill(DESCRIPTION)
  await expect.poll(async () => (await readReport(page))?.report.description).toBe(DESCRIPTION)
  await panel.getByRole('button', { name: 'Als offen markieren' }).click()
  await expect.poll(async () => (await readReport(page))?.report.status).toBe('open')
  const original = await readReport(page)
  expect(original?.captures).toHaveLength(1)
  expect(original!.captures[0]!.screenshotHash).toBeTruthy()

  await panel.getByRole('button', { name: 'Nachtesten', exact: true }).click()
  const retest = panel.getByRole('region', { name: 'Nachtesten' })
  await expect(retest).toBeVisible({ timeout: 30_000 })
  await expect(retest.getByRole('img', { name: 'Altes Bild' })).toBeVisible()
  await expect(retest.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeDisabled()
  const confirmation = retest.getByRole('checkbox', { name: 'Andere Spielversion verwenden' })
  // The dev build is often dirty even when the short Git hash has not changed.
  if (await confirmation.isVisible()) {
    await expect(retest.getByRole('button', { name: 'Alte Situation laden' })).toBeDisabled()
    await confirmation.check()
  }
  await retest.getByRole('button', { name: 'Alte Situation laden' }).click()
  await expect(retest.getByText('Die alte Situation ist geladen. Das Spiel ist pausiert.', { exact: true })).toBeVisible({ timeout: 70_000 })
  await expect(retest.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeEnabled()
  await expect(panel.getByRole('button', { name: 'Spiel fortsetzen' })).toBeVisible()

  // Resume and move the free camera so this observation can differ from the original capture.
  await panel.getByRole('button', { name: 'Spiel fortsetzen' }).click()
  await page.mouse.click(900, 300)
  await page.keyboard.down('d')
  try { await page.waitForTimeout(1000) } finally { await page.keyboard.up('d') }
  await retest.getByRole('button', { name: 'Neues Bild aufnehmen' }).click()
  const newImage = retest.getByRole('img', { name: 'Neues Bild' })
  await expect(newImage).toBeVisible({ timeout: 30_000 })
  const displayedHash = await newImage.evaluate(async (image: HTMLImageElement) => {
    const bytes = await (await fetch(image.src)).arrayBuffer()
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (value) => value.toString(16).padStart(2, '0')).join('')
  })
  expect(displayedHash).not.toBe(original!.captures[0]!.screenshotHash)
  await retest.getByRole('combobox', { name: 'Was ist das Ergebnis?' }).selectOption('fixed')
  await expect(retest.getByRole('button', { name: 'Ergebnis speichern' })).toBeDisabled()
  await retest.getByRole('textbox', { name: 'Notiz' }).fill(NOTE)
  await retest.getByRole('button', { name: 'Ergebnis speichern' }).click()
  await expect(retest.getByText('Dein Ergebnis ist gespeichert.', { exact: true })).toBeVisible({ timeout: 30_000 })
  const saved = await readReport(page)
  expect(saved?.captures).toEqual(original?.captures)
  expect(saved?.report.captureIds).toEqual(original?.report.captureIds)
  expect(saved?.retests).toHaveLength(1)
  expect(saved!.retests[0]).toMatchObject({ originalCaptureId: original!.captures[0]!.id, screenshotHash: displayedHash, outcome: 'fixed', note: NOTE })
  expect(saved!.retests[0]!.tick).toBeGreaterThan(original!.captures[0]!.tick)
  expect(saved!.retests[0]!.snapshot.worldHash).toBe(original!.captures[0]!.snapshot.worldHash)

  // A new page session retains the independent result and can display both saved images afresh.
  await page.reload()
  await waitForGame(page)
  await openSavedReport(page)
  await panel.getByRole('button', { name: 'Nachtesten', exact: true }).click()
  await expect(retest.getByText(NOTE, { exact: true })).toBeVisible({ timeout: 30_000 })
  await retest.getByRole('button', { name: 'Bilder ansehen' }).click()
  await expect(retest.getByRole('img', { name: 'Altes Bild' })).toBeVisible()
  await expect(retest.getByRole('img', { name: 'Neues Bild' })).toBeVisible()
  expect((await readReport(page))?.retests).toEqual(saved?.retests)
  expect((await readReport(page))?.captures).toEqual(original?.captures)

  // Replace only the document handed to Play, leaving the report database untouched.
  await persistPlayWorld(page, fixtureWorld(true))
  await page.reload()
  await waitForGame(page)
  await openSavedReport(page)
  await panel.getByRole('button', { name: 'Nachtesten', exact: true }).click()
  await expect(retest.getByText('Die aktuelle Welt unterscheidet sich inhaltlich', { exact: false })).toBeVisible({ timeout: 30_000 })
  await expect(retest.getByRole('button', { name: 'Alte Situation laden' })).toBeEnabled()
  await expect(retest.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeDisabled()
  await retest.getByRole('button', { name: 'Alte Situation laden' }).click()
  await expect(retest.getByText('Die alte Situation ist geladen. Das Spiel ist pausiert.', { exact: true })).toBeVisible({ timeout: 70_000 })
  await expect(retest.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeEnabled()
  expect((await readReport(page))?.captures).toEqual(original?.captures)
  expect((await readReport(page))?.retests).toEqual(saved?.retests)

  // Loading another save in the same world must invalidate the open retest.
  await panel.getByRole('tab', { name: 'Spielstände' }).click()
  await page.getByRole('button', { name: 'Schritt', exact: true }).click()
  await panel.getByRole('button', { name: 'Schnell speichern' }).click()
  await expect(panel.getByText('Gespeichert: Schnellspeicherstand.')).toBeVisible({ timeout: 30_000 })
  await panel.getByRole('tab', { name: 'Aufnahme' }).click()
  await retest.getByRole('button', { name: 'Alte Situation laden' }).click()
  await expect(retest.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeEnabled({ timeout: 70_000 })
  await panel.getByRole('tab', { name: 'Spielstände' }).click()
  await panel.getByRole('button', { name: 'Schnell laden' }).click()
  await expect(panel.getByText('Geladen: Schnellspeicherstand', { exact: false })).toBeVisible({ timeout: 70_000 })
  await panel.getByRole('tab', { name: 'Aufnahme' }).click()
  await expect(retest.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeDisabled()
  await expect(retest.getByRole('button', { name: 'Ergebnis speichern' })).toBeDisabled()
  await retest.getByRole('button', { name: 'Alte Situation laden' }).click()
  await expect(retest.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeEnabled({ timeout: 70_000 })
  expect(pageErrors).toEqual([])
})
