import { test, expect, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import JSZip from 'jszip'
import type { GameTesterReport } from '../src/gameTester/reports/types'
import type { GameTesterSnapshot } from '../src/gameTester/snapshot'
import type { RennWorld } from '../src/types/world'
import type { GameTesterReportArchiveManifest } from '../src/gameTester/reports/archive'

const WORLD_ID = 'project:report-handoff-fixture'
const DESCRIPTION = 'Die rote Kiste ist an der falschen Stelle.'
const DAMAGE = 17

async function seedReportWorld(page: Page): Promise<void> {
  const world: RennWorld = {
    version: '1.0',
    world: {
      gravity: [0, 0, 0], ambientLight: [.6, .6, .6], skyColor: [.12, .23, .42],
      directionalLight: { direction: [1, 2, 1], intensity: 1.5 },
      camera: { control: 'free', mode: 'follow', target: '', defaultPosition: [0, 4, 10], defaultRotation: [-.28, 0, 0] },
    },
    entities: [
      { id: 'floor', bodyType: 'static', shape: { type: 'box', width: 30, height: .2, depth: 30 }, position: [0, -.2, 0], material: { color: [.3, .45, .2] } },
      { id: 'box', bodyType: 'static', shape: { type: 'box', width: 2, height: 2, depth: 2 }, position: [0, 1, 0], material: { color: [.9, .06, .12] }, scripts: ['status'] },
      { id: 'sphere', bodyType: 'static', shape: { type: 'sphere', radius: 1 }, position: [3, 1, -2], material: { color: [.05, .6, .9] } },
    ],
    scripts: { status: { event: 'onUpdate', source: `ctx.setDamage(${DAMAGE});` } },
  }
  await page.goto('/renn/play')
  await page.evaluate(async ({ world, worldId }) => {
    const persistenceUrl = '/renn/src/persistence/indexedDb.ts'
    const { defaultPersistence } = await import(/* @vite-ignore */ persistenceUrl) as typeof import('../src/persistence/indexedDb')
    await defaultPersistence.savePlaySessionWorld(world, new Map(), { id: worldId, name: 'Report fixture' })
  }, { world, worldId: WORLD_ID })
  await page.goto('/renn/play?session=1')
}

interface ReportReadback {
  report: GameTesterReport
  captures: { snapshot: GameTesterSnapshot; screenshotHash: string | null; tick: number }[]
}

async function readReports(page: Page): Promise<ReportReadback[]> {
  return page.evaluate(async (worldId) => {
    const storeUrl = '/renn/src/gameTester/reports/store.ts'
    const { gameTesterReportStore } = await import(/* @vite-ignore */ storeUrl) as typeof import('../src/gameTester/reports/store')
    const reports = (await gameTesterReportStore.list()).filter((report) => report.worldId === worldId)
    return Promise.all(reports.map(async (report) => {
      const { captures } = await gameTesterReportStore.load(report.id)
      return { report, captures: await Promise.all(captures.map(async (capture) => ({
        snapshot: capture.payload.snapshot, tick: capture.tick,
        screenshotHash: capture.screenshot
          ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await capture.screenshot.arrayBuffer())), (value) => value.toString(16).padStart(2, '0')).join('')
          : null,
      }))) }
    }))
  }, WORLD_ID)
}

function sha256(bytes: Buffer): string { return createHash('sha256').update(bytes).digest('hex') }

test.use({
  viewport: { width: 1100, height: 760 },
  permissions: ['clipboard-read', 'clipboard-write'],
  launchOptions: { args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
})

test('exports, hands off and reimports a report through the game tester', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  const pageErrors: Error[] = []
  page.on('pageerror', (error) => pageErrors.push(error))
  await seedReportWorld(page)
  await expect(page.locator('canvas[data-renderer]').first()).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('status', { name: 'Game status' })).toContainText(String(DAMAGE), { timeout: 60_000 })

  await page.keyboard.press('Alt+Shift+R')
  const panel = page.getByTestId('game-tester-panel')
  await expect(panel).toBeVisible({ timeout: 30_000 })
  const description = panel.getByRole('textbox', { name: 'Beschreibung' })
  await expect(description).toBeVisible({ timeout: 30_000 })
  await description.fill(DESCRIPTION)
  await expect.poll(async () => (await readReports(page))[0]?.report.description).toBe(DESCRIPTION)
  await panel.getByRole('button', { name: 'Als offen markieren' }).click()
  await expect.poll(async () => (await readReports(page))[0]?.report.status).toBe('open')
  const [original] = await readReports(page)
  expect(original!.captures).toHaveLength(1)
  expect(original!.captures[0]!.screenshotHash).toBeTruthy()

  await panel.getByRole('button', { name: 'Bericht schließen' }).click()
  // Both quick and named saves must display their own real renderer screenshot tiles.
  const saves = panel.getByRole('region', { name: 'Spielstände' })
  await panel.getByRole('tab', { name: 'Spielstände' }).click()
  await saves.getByRole('button', { name: 'Schnell speichern' }).click()
  await expect(saves.getByText('Gespeichert: Schnellspeicherstand.', { exact: true })).toBeVisible({ timeout: 30_000 })
  await saves.getByRole('button', { name: 'Neuer Spielstand' }).click()
  const saveDialog = page.getByRole('dialog', { name: 'Neuer Spielstand' })
  await saveDialog.getByRole('textbox', { name: 'Name des Spielstands' }).fill('Prüfstand')
  await saveDialog.getByRole('button', { name: 'Speichern' }).click()
  await expect(saves.getByText('Gespeichert: Prüfstand.', { exact: true })).toBeVisible({ timeout: 30_000 })
  const tiles = saves.getByRole('group', { name: 'Bilder der Spielstände' })
  for (const name of ['Schnellspeicherstand', 'Prüfstand']) {
    const image = tiles.getByRole('img', { name: `Bild von ${name}` })
    await expect(image).toBeVisible()
    await expect(image).toHaveAttribute('src', /^data:image\/(?:jpeg|png|webp);/)
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    expect(await image.evaluate((img: HTMLImageElement) => Math.max(img.naturalWidth, img.naturalHeight))).toBeLessThanOrEqual(480)
  }
  const quickTile = tiles.getByRole('button', { name: /^Spielstand auswählen: Schnellspeicherstand/ })
  await quickTile.click()
  await expect(quickTile).toHaveAttribute('aria-pressed', 'true')
  await saves.getByRole('button', { name: 'Spielstand löschen: Prüfstand' }).click()
  const deleteDialog = page.getByRole('dialog', { name: 'Spielstand löschen' })
  await expect(deleteDialog).toContainText('Prüfstand')
  await deleteDialog.getByRole('button', { name: 'Abbrechen' }).click()
  await saves.getByRole('button', { name: 'Spielstand löschen: Prüfstand' }).click()
  await deleteDialog.getByRole('button', { name: 'Ja, löschen' }).click()
  await expect(tiles.getByRole('button', { name: /^Spielstand auswählen: Prüfstand/ })).toHaveCount(0)
  await expect(quickTile).toHaveAttribute('aria-pressed', 'true')

  await panel.getByRole('tab', { name: 'Berichte' }).click()
  const list = panel.getByRole('region', { name: 'Berichte im Spieltester' })
  await list.getByRole('textbox', { name: 'Berichte suchen' }).fill('rote Kiste')
  await expect(list.getByRole('button', { name: `Bericht öffnen: ${DESCRIPTION}` })).toBeVisible({ timeout: 30_000 })
  await expect(list.getByRole('img', { name: `Vorschau: ${DESCRIPTION}` })).toBeVisible()
  await list.getByRole('checkbox', { name: `${DESCRIPTION} auswählen` }).check()

  const downloadPromise = page.waitForEvent('download')
  await list.getByRole('button', { name: 'ZIP speichern' }).click()
  const download = await downloadPromise
  const archivePath = testInfo.outputPath('report.zip')
  await download.saveAs(archivePath)
  expect(await download.failure()).toBeNull()
  const zip = await JSZip.loadAsync(await readFile(archivePath))
  const manifest: GameTesterReportArchiveManifest = JSON.parse(await zip.file('manifest.json')!.async('string'))
  expect(manifest.reportId).toBe(original!.report.id)
  expect(manifest.captures).toHaveLength(1)
  expect(JSON.parse(await zip.file('report.json')!.async('string')).description).toBe(DESCRIPTION)
  for (const path of ['README.md', 'world.json', 'diagnostics.json', 'captures/001/snapshot.json', 'captures/001/camera.json', 'captures/001/screenshot.png']) expect(zip.file(path)).toBeTruthy()
  expect(sha256(await zip.file('captures/001/screenshot.png')!.async('nodebuffer'))).toBe(original!.captures[0]!.screenshotHash)
  expect((await readReports(page)).map(({ report }) => report.id)).toEqual([original!.report.id])

  // The actual dev middleware must return an existing local directory, not simply show a success message.
  const handoffResponse = page.waitForResponse((response) => response.url().includes('/__renn-agent/dev/game-tester-report') && response.request().method() === 'POST')
  await list.getByRole('button', { name: 'An Agent übergeben' }).click()
  const response = await handoffResponse
  expect(response.ok()).toBe(true)
  const { path: handoffPath } = await response.json() as { path: string }
  expect(isAbsolute(handoffPath)).toBe(true)
  expect(basename(dirname(handoffPath))).toBe('game-tester-reports')
  // Deterministic folder per report: sanitised report id plus 12 hex of its SHA-256, so a re-sync overwrites.
  expect(basename(handoffPath)).toMatch(/^[a-zA-Z0-9][a-zA-Z0-9._-]*-[0-9a-f]{12}$/)
  expect(await readFile(join(dirname(handoffPath), 'index.md'), 'utf8')).toContain(DESCRIPTION)
  await expect(panel.getByRole('textbox', { name: 'Übergabepfad' })).toHaveValue(handoffPath, { timeout: 30_000 })
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(handoffPath)
  expect(JSON.parse(await readFile(join(handoffPath, 'report.json'), 'utf8')).description).toBe(DESCRIPTION)
  expect(sha256(await readFile(join(handoffPath, 'captures', '001', 'screenshot.png')))).toBe(original!.captures[0]!.screenshotHash)
  await expect(list.getByRole('combobox', { name: `Stand von ${DESCRIPTION}` })).toHaveValue('handedOff')
  console.log(`Game Tester handoff: ${handoffPath}`)

  // The archive imports as a separate local report. Both reports and their original captures survive.
  await list.getByLabel('Berichte aus ZIP öffnen').setInputFiles(archivePath)
  await expect.poll(async () => (await readReports(page)).length, { timeout: 30_000 }).toBe(2)
  const restored = await readReports(page)
  const existing = restored.find(({ report }) => report.id === original!.report.id)
  const imported = restored.find(({ report }) => report.id !== original!.report.id)
  expect(existing?.report.status).toBe('handedOff')
  expect(imported?.report.description).toBe(DESCRIPTION)
  expect(imported?.report.status).toBe('open')
  expect(imported?.report.createdAt).toBe(original!.report.createdAt)
  expect(imported?.captures).toEqual(original!.captures)
  expect(existing?.captures).toEqual(original!.captures)
  await expect(list.getByRole('button', { name: `Bericht öffnen: ${DESCRIPTION}` })).toHaveCount(2)
  expect(pageErrors).toEqual([])
})
