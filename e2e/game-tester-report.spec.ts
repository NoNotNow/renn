import { test, expect, type Page } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { GameTesterReport, GameTesterReportDiagnostics } from '../src/gameTester/reports/types'
import type { GameTesterSnapshot } from '../src/gameTester/snapshot'
import type { RennWorld } from '../src/types/world'

const WORLD_ID = 'project:game-tester-report-fixture'
const DT = 1 / 60
const DAMAGE = 73
const DESCRIPTION = 'The colored fixture needs a closer inspection.'

async function seedReportWorld(page: Page): Promise<void> {
  const world: RennWorld = {
    version: '1.0',
    world: {
      gravity: [0, 0, 0], distanceCulling: false, simulation: { fixedDt: DT },
      ambientLight: [.7, .7, .7], skyColor: [.12, .23, .42],
      directionalLight: { direction: [1, 2, 1], color: [1, 1, 1], intensity: 1.5 },
      camera: { control: 'free', mode: 'follow', target: '', defaultPosition: [0, 4, 10], defaultRotation: [-.28, 0, 0] },
    },
    entities: [
      { id: 'floor', bodyType: 'static', shape: { type: 'box', width: 40, height: .2, depth: 40 }, position: [0, -.2, 0], material: { color: [.35, .45, .2] } },
      { id: 'test-box', bodyType: 'static', shape: { type: 'box', width: 2, height: 2, depth: 2 }, position: [0, 1, 0], material: { color: [.9, .06, .12] }, scripts: ['status'] },
      { id: 'test-sphere', bodyType: 'static', shape: { type: 'sphere', radius: 1 }, position: [3, 1, -2], material: { color: [.05, .6, .9] } },
    ],
    scripts: { status: { event: 'onUpdate', source: `ctx.setScore(Math.round(ctx.time / ${DT})); ctx.setDamage(${DAMAGE});` } },
  }
  await page.goto('/renn/play')
  await page.evaluate(async ({ world, worldId }) => {
    const persistenceUrl = '/renn/src/persistence/indexedDb.ts'
    const { defaultPersistence } = await import(/* @vite-ignore */ persistenceUrl) as typeof import('../src/persistence/indexedDb')
    await defaultPersistence.savePlaySessionWorld(world, new Map(), { id: worldId, name: 'Report fixture' })
  }, { world, worldId: WORLD_ID })
  await page.goto('/renn/play?session=1')
}

interface ReadbackCapture {
  id: string
  tick: number
  capturedAt: string
  snapshot: GameTesterSnapshot
  diagnostics: GameTesterReportDiagnostics
  hud: { score: number; damage: number; speedMs: number; wheelAngle: number } | null
  png: { type: string; size: number; hash: string; width: number; height: number; colors: number; opaquePixels: number } | null
}

/** Read actual persisted report data and decode PNG pixels inside the browser. */
async function readReport(page: Page): Promise<{ report: GameTesterReport; captures: ReadbackCapture[] }> {
  return page.evaluate(async (worldId) => {
    const url = '/renn/src/gameTester/reports/store.ts'
    const { gameTesterReportStore } = await import(/* @vite-ignore */ url) as typeof import('../src/gameTester/reports/store')
    const report = (await gameTesterReportStore.list()).find(item => item.worldId === worldId)
    if (!report) throw new Error('Missing persisted report.')
    const loaded = await gameTesterReportStore.load(report.id)
    const captures = await Promise.all(loaded.captures.map(async capture => {
      let png: ReadbackCapture['png'] = null
      if (capture.screenshot) {
        const bitmap = await createImageBitmap(capture.screenshot)
        const sample = document.createElement('canvas')
        sample.width = sample.height = 64
        const context = sample.getContext('2d')!
        context.drawImage(bitmap, 0, 0, 64, 64)
        const pixels = context.getImageData(0, 0, 64, 64).data
        const colors = new Set<number>()
        let opaquePixels = 0
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 3]! > 0) {
            opaquePixels++
            colors.add((pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!)
          }
        }
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await capture.screenshot.arrayBuffer()))
        png = {
          type: capture.screenshot.type, size: capture.screenshot.size,
          hash: Array.from(digest, value => value.toString(16).padStart(2, '0')).join(''),
          width: bitmap.width, height: bitmap.height, colors: colors.size, opaquePixels,
        }
        bitmap.close()
      }
      return { id: capture.id, tick: capture.tick, capturedAt: capture.capturedAt, snapshot: capture.payload.snapshot,
        diagnostics: capture.diagnostics, hud: (capture.hud ?? null) as ReadbackCapture['hud'], png }
    }))
    return { report: loaded.report, captures }
  }, WORLD_ID)
}

function expectCoherentFrame(capture: ReadbackCapture, canvas: { width: number; height: number }): void {
  const { snapshot, hud, diagnostics, png } = capture
  expect(snapshot.worldId).toBe(WORLD_ID)
  expect(capture.tick).toBe(snapshot.simulation.tick)
  expect(capture.capturedAt).toBe(snapshot.capturedAt)
  expect(snapshot.simulation.tick).toBeGreaterThan(0)
  expect(snapshot.simulation.time).toBeCloseTo(snapshot.simulation.tick * DT, 6)
  expect(snapshot.simulation.scripts?.score).toBe(snapshot.simulation.tick)
  expect(hud).toMatchObject({ score: snapshot.simulation.tick, damage: DAMAGE, speedMs: expect.any(Number), wheelAngle: expect.any(Number) })
  expect(snapshot.simulation.scripts?.damage).toBe(DAMAGE)
  expect(snapshot.camera).toMatchObject({
    projection: { type: 'perspective', near: expect.any(Number), far: expect.any(Number) },
    angles: { space: 'world', order: expect.any(String), degrees: expect.any(Array) },
    viewport: { width: expect.any(Number), height: expect.any(Number), pixelRatio: expect.any(Number) },
  })
  expect(Math.hypot(...snapshot.camera!.quaternion)).toBeCloseTo(1, 5)
  expect(snapshot.camera!.viewport!.width).toBeGreaterThan(0)
  expect(snapshot.camera!.viewport!.height).toBeGreaterThan(0)
  expect(diagnostics.identity).toMatchObject({ worldId: WORLD_ID, worldHash: snapshot.worldHash })
  expect(diagnostics.activeEntityCount).toBe(snapshot.simulation.entities.length)
  expect(diagnostics.browser.family).toBe('Chrome')
  expect(diagnostics.fps).toBeGreaterThan(0)
  expect(diagnostics.frameTimesMs.length).toBeGreaterThan(0)
  expect(diagnostics.frameTimesMs.length).toBeLessThanOrEqual(120)
  expect(diagnostics.logs.length).toBeLessThanOrEqual(50)
  expect(diagnostics.input).toEqual(snapshot.simulation.input)
  // The actual persisted image must decode into the renderer's dimensions and
  // contain more than a transparent or uniform background framebuffer.
  expect(png).toMatchObject({ type: 'image/png', width: canvas.width, height: canvas.height })
  expect(png!.size).toBeGreaterThan(512)
  expect(png!.colors).toBeGreaterThan(3)
  expect(png!.opaquePixels).toBeGreaterThan(1000)
}

function positionError(a: readonly number[], b: readonly number[]): number {
  return Math.hypot(...a.map((value, i) => value - b[i]!))
}

test.use({
  viewport: { width: 1100, height: 760 },
  launchOptions: { args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
})

test('captures a running game report from the shortcut and restores an immutable perspective', async ({ page }) => {
  test.setTimeout(180_000)
  const pageErrors: Error[] = []
  page.on('pageerror', error => pageErrors.push(error))
  await seedReportWorld(page)
  const canvas = page.locator('canvas[data-renderer]').first()
  await expect(canvas).toBeVisible({ timeout: 60_000 })
  const status = page.getByRole('status', { name: 'Game status' })
  // A nondefault script-driven damage value means the registry and script loop are running.
  await expect(status).toContainText(String(DAMAGE), { timeout: 60_000 })
  const panel = page.getByTestId('game-tester-panel')
  await expect(panel).toHaveCount(0)
  const canvasSize = await canvas.evaluate(element => ({ width: (element as HTMLCanvasElement).width, height: (element as HTMLCanvasElement).height }))

  await page.keyboard.press('Alt+Shift+R')
  const editor = page.getByRole('region', { name: 'Bericht bearbeiten' })
  await expect(editor).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Bild gespeichert.', { exact: true })).toBeVisible()
  await expect(editor.getByRole('img', { name: 'Bild der Aufnahme 1' })).toBeVisible()
  const description = editor.getByRole('textbox', { name: 'Beschreibung' })
  await expect(description).toBeFocused()
  const initial = await readReport(page)
  expect(initial.report.status).toBe('draft')
  expect(initial.captures).toHaveLength(1)
  expectCoherentFrame(initial.captures[0]!, canvasSize)

  await editor.getByRole('combobox', { name: 'Art des Berichts' }).selectOption('improvement')
  await description.fill(DESCRIPTION)
  await expect(editor.getByText('Auf diesem Gerät gespeichert', { exact: true })).toBeVisible()
  const artifactDir = process.env.RENN_REPORT_E2E_ARTIFACT_DIR
  if (artifactDir) {
    await mkdir(artifactDir, { recursive: true })
    const png = await page.evaluate(async (id) => {
      const url = '/renn/src/gameTester/reports/store.ts'
      const { gameTesterReportStore } = await import(/* @vite-ignore */ url) as typeof import('../src/gameTester/reports/store')
      const screenshot = (await gameTesterReportStore.load(id)).captures[0]?.screenshot
      if (!screenshot) throw new Error('Missing capture PNG.')
      return Array.from(new Uint8Array(await screenshot.arrayBuffer()))
    }, initial.report.id)
    await writeFile(join(artifactDir, 'phase3-report-capture.png'), Buffer.from(png))
    await page.screenshot({ path: join(artifactDir, 'phase3-report-ui.png') })
  }
  await page.reload()
  await expect(status).toContainText(String(DAMAGE), { timeout: 60_000 })
  await page.getByRole('button', { name: 'Spieltester', exact: true }).click()
  await expect(description).toHaveValue(DESCRIPTION, { timeout: 30_000 })
  await expect(editor.getByRole('combobox', { name: 'Art des Berichts' })).toHaveValue('improvement')
  const afterReload = await readReport(page)
  expect(afterReload.report.id).toBe(initial.report.id)
  expect(afterReload.report.description).toBe(DESCRIPTION)
  expect(afterReload.captures[0]).toEqual(initial.captures[0])

  // Move the free camera outside the overlay and take a second, distinct capture.
  await page.mouse.click(900, 300)
  await page.keyboard.down('d')
  try { await page.waitForTimeout(1000) } finally { await page.keyboard.up('d') }
  const addCapture = editor.getByRole('button', { name: 'Aufnahme hinzufügen' })
  await addCapture.click()
  await expect(editor.getByRole('heading', { name: 'Aufnahmen (2)' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Spiel fortsetzen' })).toBeVisible()
  const appended = await readReport(page)
  expect(appended.captures[0]).toEqual(initial.captures[0])
  expect(appended.captures[1]!.id).not.toBe(initial.captures[0]!.id)
  expectCoherentFrame(appended.captures[1]!, canvasSize)
  expect(positionError(appended.captures[1]!.snapshot.camera!.position, initial.captures[0]!.snapshot.camera!.position)).toBeGreaterThan(.1)
  expect(appended.captures[1]!.png!.hash).not.toBe(initial.captures[0]!.png!.hash)

  // Capture the now-paused state, restore only the original perspective, then capture
  // again. The simulation clock and all entity poses must remain exactly the same.
  await addCapture.click()
  await expect(editor.getByRole('heading', { name: 'Aufnahmen (3)' })).toBeVisible({ timeout: 30_000 })
  const paused = (await readReport(page)).captures[2]!
  await editor.getByRole('button', { name: 'Gespeicherte Kamera laden' }).first().click()
  await expect(page.getByText('Kamera wiederhergestellt. Spiel pausiert.', { exact: true })).toBeVisible()
  await addCapture.click()
  await expect(editor.getByRole('heading', { name: 'Aufnahmen (4)' })).toBeVisible({ timeout: 30_000 })
  const finalReport = await readReport(page)
  const restored = finalReport.captures[3]!
  expect(restored.snapshot.simulation.tick).toBe(paused.snapshot.simulation.tick)
  expect(restored.snapshot.simulation.time).toBe(paused.snapshot.simulation.time)
  expect(restored.snapshot.simulation.entities).toEqual(paused.snapshot.simulation.entities)
  expect(positionError(restored.snapshot.camera!.position, initial.captures[0]!.snapshot.camera!.position)).toBeLessThan(1e-4)
  expect(Math.abs(restored.snapshot.camera!.quaternion.reduce((dot, value, i) => dot + value * initial.captures[0]!.snapshot.camera!.quaternion[i]!, 0))).toBeCloseTo(1, 5)
  expect(restored.snapshot.camera!.fov).toBeCloseTo(initial.captures[0]!.snapshot.camera!.fov, 5)
  expect(finalReport.captures[0]).toEqual(initial.captures[0])
  expect(finalReport.captures[1]).toEqual(appended.captures[1])
  expect(finalReport.captures[2]).toEqual(paused)
  expect(finalReport.report.description).toBe(DESCRIPTION)

  // Save previews use the same rendered frame. Open the saved-games section
  // when the longer report editor has collapsed it.
  const savedGamesSummary = page.locator('summary').filter({ hasText: 'Spielstände' })
  if (await savedGamesSummary.isVisible()) await savedGamesSummary.click()
  await page.getByRole('button', { name: 'Schnell speichern' }).click()
  await expect(page.getByText('Gespeichert: Schnellspeicherstand.', { exact: true })).toBeVisible({ timeout: 30_000 })
  const preview = await page.evaluate(async () => {
    const url = '/renn/src/gameTester/saves/store.ts'
    const { gameTesterSaveStore } = await import(/* @vite-ignore */ url) as typeof import('../src/gameTester/saves/store')
    const info = (await gameTesterSaveStore.list()).find(item => item.name === 'Schnellspeicherstand')
    if (!info) throw new Error('Missing quick-save preview.')
    const loaded = await gameTesterSaveStore.load(info.id)
    if (!loaded.preview) throw new Error('Missing persisted thumbnail.')
    const bitmap = await createImageBitmap(await (await fetch(loaded.preview)).blob())
    const sample = document.createElement('canvas')
    sample.width = sample.height = 32
    const context = sample.getContext('2d')!
    context.drawImage(bitmap, 0, 0, sample.width, sample.height)
    const pixels = context.getImageData(0, 0, sample.width, sample.height).data
    const colors = new Set<number>()
    for (let i = 0; i < pixels.length; i += 4) colors.add((pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!)
    const edge = Math.max(bitmap.width, bitmap.height)
    bitmap.close()
    return { preview: loaded.preview, edge, colors: colors.size, tick: loaded.payload.snapshot.simulation.tick, camera: loaded.payload.snapshot.camera }
  })
  expect(preview.preview).toMatch(/^data:image\/(?:jpeg|png);base64,/)
  expect(preview.edge).toBeLessThanOrEqual(480)
  expect(preview.colors).toBeGreaterThan(3)
  expect(preview.tick).toBe(restored.snapshot.simulation.tick)
  expect(positionError(preview.camera!.position, restored.snapshot.camera!.position)).toBeLessThan(1e-4)
  expect(pageErrors).toEqual([])
})
