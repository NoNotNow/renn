import type { GameTesterRetestOutcome } from './types'

export const GAME_TESTER_REPORT_ARCHIVE_FORMAT = 'renn.game-tester-report'
export const GAME_TESTER_REPORT_ARCHIVE_VERSION = 1
export const GAME_TESTER_REPORT_ASSET_MANIFEST = 'assets.json'
export const GAME_TESTER_REPORT_ASSET_MANIFEST_FORMAT = 'renn.game-tester-assets'
export const GAME_TESTER_REPORT_ASSET_MANIFEST_VERSION = 1

export interface GameTesterReportArchiveAsset {
  id: string
  /** SHA-256 of the asset bytes, also the file name of `path`. */
  sha256: string
  path: string
  mimeType: string
  /** False when the bytes stay in the world source. */
  included: boolean
}

export interface GameTesterReportArchiveAssets {
  format: typeof GAME_TESTER_REPORT_ASSET_MANIFEST_FORMAT
  version: typeof GAME_TESTER_REPORT_ASSET_MANIFEST_VERSION
  reportId: string
  worldId: string | null
  source: string | null
  assets: { id: string; sha256: string; mimeType: string; path: string }[]
}

export interface GameTesterReportArchiveCapture {
  id: string
  tick: number
  capturedAt: string
  worldHash: string
  worldPath: string
  snapshotPath: string
  cameraPath: string
  diagnosticsPath: string
  screenshotPath?: string
  hudPath?: string
  assets: GameTesterReportArchiveAsset[]
}

export interface GameTesterReportArchiveRetest extends GameTesterReportArchiveCapture {
  originalCaptureId: string
  outcome: GameTesterRetestOutcome
  note: string
  createdAt: string
}

export interface GameTesterReportArchiveManifest {
  format: typeof GAME_TESTER_REPORT_ARCHIVE_FORMAT
  version: typeof GAME_TESTER_REPORT_ARCHIVE_VERSION
  reportId: string
  reportPath: 'report.json'
  worldPath: 'world.json'
  diagnosticsPath: 'diagnostics.json'
  /** Digests of the exact file bytes, excluding manifest.json itself. */
  files: Record<string, { bytes: number; sha256: string }>
  assetManifestPath?: typeof GAME_TESTER_REPORT_ASSET_MANIFEST
  captures: GameTesterReportArchiveCapture[]
  retests?: GameTesterReportArchiveRetest[]
}

export const MAX_GAME_TESTER_ARCHIVE_CAPTURES = 100
const SHA256_PATTERN = /^[a-f0-9]{64}$/
const WORLD_PATH_PATTERN = /^(?:world\.json|worlds\/\d{3}\.json)$/
const ASSET_PATH_PATTERN = /^assets\/([a-f0-9]{64})\.bin$/

export function isGameTesterArchivePath(path: unknown): path is string {
  return typeof path === 'string' && path.length <= 240 && /^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*\/?$/.test(path) &&
    !path.split('/').some(part => part === '.' || part === '..')
}

export function gameTesterCaptureFolder(index: number, kind: 'captures' | 'retests' = 'captures'): string {
  return `${kind}/${String(index + 1).padStart(3, '0')}`
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function nonempty(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength
}
function timestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}
function tick(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export type ArchiveStructureErrorCode =
  | 'manifest' | 'fileList' | 'fileEntry' | 'fileSize' | 'capture' | 'asset' | 'assetHash'
  | 'missingAsset' | 'excludedAsset' | 'retestList' | 'retest' | 'listing' | 'listingEntry' | 'missingListingAsset'

/** Carries the reason and the browser's diagnostic so each host can retain its own error messages. */
export class GameTesterArchiveStructureError extends Error {
  constructor(readonly code: ArchiveStructureErrorCode, message: string, readonly detail = '') {
    super(message)
  }
}

function fail(code: ArchiveStructureErrorCode, message: string, detail = ''): never {
  throw new GameTesterArchiveStructureError(code, message, detail)
}

interface ArchiveStructureLimits {
  /** Maximum number of files including manifest.json. */
  maxFiles?: number
  /** Browser imports bound JSON independently from the total archive size. */
  maxJsonBytes?: number
  /** The browser bounds capture and asset IDs. */
  maxItemIdLength?: number
  /** The server disallows bytes for an excluded asset even if another capture includes the same digest. */
  rejectExcludedAssetFiles?: boolean
}

/**
 * Validate the archive's file references and metadata against the actual directory. The caller
 * still verifies file contents and any host-specific world, snapshot, or image invariants.
 * Legacy assets without a digest take it from their path.
 */
export function validateGameTesterArchiveStructure(
  value: unknown, entries: Map<string, number>, limits: ArchiveStructureLimits = {},
): GameTesterReportArchiveManifest {
  const maxIdLength = limits.maxItemIdLength ?? Number.MAX_SAFE_INTEGER
  if (!object(value) || value.format !== GAME_TESTER_REPORT_ARCHIVE_FORMAT || value.version !== GAME_TESTER_REPORT_ARCHIVE_VERSION ||
    !nonempty(value.reportId, 1024) || value.reportPath !== 'report.json' || value.worldPath !== 'world.json' ||
    value.diagnosticsPath !== 'diagnostics.json' || !object(value.files) || !Array.isArray(value.captures) ||
    !value.captures.length || value.captures.length > MAX_GAME_TESTER_ARCHIVE_CAPTURES ||
    (value.assetManifestPath !== undefined && value.assetManifestPath !== GAME_TESTER_REPORT_ASSET_MANIFEST)) {
    fail('manifest', 'unsupported manifest format or version')
  }
  const expected = new Set(['README.md', 'report.json', 'world.json', 'diagnostics.json'])
  if (value.assetManifestPath === GAME_TESTER_REPORT_ASSET_MANIFEST) expected.add(GAME_TESTER_REPORT_ASSET_MANIFEST)
  const ids = new Set<string>()
  const validateCapture = (capture: unknown, folder: string, first: boolean): void => {
    if (!object(capture) || !nonempty(capture.id, maxIdLength) || ids.has(capture.id) || !tick(capture.tick) ||
      !timestamp(capture.capturedAt) || typeof capture.worldHash !== 'string' || !/^fnv1a32:[0-9a-f]{8}$/.test(capture.worldHash) ||
      typeof capture.worldPath !== 'string' || !WORLD_PATH_PATTERN.test(capture.worldPath) || (first && capture.worldPath !== 'world.json') ||
      capture.snapshotPath !== `${folder}/snapshot.json` || capture.cameraPath !== `${folder}/camera.json` ||
      capture.diagnosticsPath !== `${folder}/diagnostics.json` ||
      (capture.screenshotPath !== undefined && capture.screenshotPath !== `${folder}/screenshot.png`) ||
      (capture.hudPath !== undefined && capture.hudPath !== `${folder}/hud.json`) || !Array.isArray(capture.assets)) {
      fail('capture', 'invalid capture manifest')
    }
    ids.add(capture.id)
    for (const path of [capture.worldPath, capture.snapshotPath, capture.cameraPath, capture.diagnosticsPath, capture.screenshotPath, capture.hudPath]) {
      if (typeof path === 'string') expected.add(path)
    }
    const assetIds = new Set<string>()
    for (const asset of capture.assets) {
      if (!object(asset) || !nonempty(asset.id, maxIdLength) || assetIds.has(asset.id) || typeof asset.path !== 'string' ||
        !ASSET_PATH_PATTERN.test(asset.path) || typeof asset.mimeType !== 'string' || !/^[\x20-\x7e]{0,255}$/.test(asset.mimeType) ||
        (asset.included !== undefined && typeof asset.included !== 'boolean')) fail('asset', 'invalid asset manifest')
      const digest = typeof asset.sha256 === 'string' ? asset.sha256 : asset.path.slice(7, -4)
      if (!SHA256_PATTERN.test(digest) || digest !== asset.path.slice(7, -4)) {
        fail('assetHash', `invalid asset hash for ${asset.path}`, asset.path)
      }
      assetIds.add(asset.id)
      if (asset.included === false) {
        if (limits.rejectExcludedAssetFiles && entries.has(asset.path)) fail('excludedAsset', 'excluded asset bytes are present', asset.path)
      } else {
        if (!entries.has(asset.path)) fail('missingAsset', 'archive file list differs from manifest', asset.path)
        expected.add(asset.path)
      }
    }
  }
  for (const [index, capture] of value.captures.entries()) validateCapture(capture, gameTesterCaptureFolder(index), index === 0)
  if (value.retests !== undefined) {
    if (!Array.isArray(value.retests) || value.retests.length > MAX_GAME_TESTER_ARCHIVE_CAPTURES) fail('retestList', 'invalid retest list')
    const originalIds = new Set(value.captures.map(capture => capture.id))
    for (const [index, retest] of value.retests.entries()) {
      if (!object(retest) || typeof retest.originalCaptureId !== 'string' || !originalIds.has(retest.originalCaptureId) ||
        typeof retest.outcome !== 'string' || !['fixed', 'stillPresent', 'notReproducible'].includes(retest.outcome) ||
        typeof retest.note !== 'string' || !retest.note.trim() || retest.note.length > 10000 || !timestamp(retest.createdAt)) {
        fail('retest', 'invalid retest result')
      }
      validateCapture(retest, gameTesterCaptureFolder(index, 'retests'), false)
    }
  }
  const files = Object.entries(value.files)
  if ((limits.maxFiles !== undefined && files.length + 1 > limits.maxFiles) ||
    files.length !== expected.size || entries.size !== expected.size + 1 || !entries.has('manifest.json')) {
    fail('fileList', 'archive file list differs from manifest')
  }
  for (const [path, metadata] of files) {
    if (!isGameTesterArchivePath(path) || !expected.delete(path) || !object(metadata) || !tick(metadata.bytes) ||
      typeof metadata.sha256 !== 'string' || !SHA256_PATTERN.test(metadata.sha256) ||
      (limits.maxJsonBytes !== undefined && (path.endsWith('.json') || path.endsWith('.md')) && metadata.bytes > limits.maxJsonBytes)) {
      fail('fileEntry', `invalid file manifest for ${path}`, path)
    }
    if (metadata.bytes !== entries.get(path)) fail('fileSize', `invalid file manifest for ${path}`, path)
    const asset = ASSET_PATH_PATTERN.exec(path)
    if (asset && asset[1] !== metadata.sha256) fail('assetHash', 'asset path does not match hash', path)
  }
  if (expected.size) fail('fileList', 'required files are missing')
  const manifest = value as unknown as GameTesterReportArchiveManifest
  // Older manifests derive the digest from the asset path. Return normalized data without
  // modifying the parsed input.
  const normalizeCapture = <T extends GameTesterReportArchiveCapture>(capture: T): T => ({
    ...capture,
    assets: capture.assets.map(asset => typeof asset.sha256 === 'string' ? asset : { ...asset, sha256: asset.path.slice(7, -4) }),
  })
  return {
    ...manifest,
    captures: manifest.captures.map(normalizeCapture),
    ...(manifest.retests && { retests: manifest.retests.map(normalizeCapture) }),
  }
}

/** Validate the optional listing against every excluded asset across captures and retests. */
export function validateGameTesterAssetListing(
  value: unknown, manifest: GameTesterReportArchiveManifest,
  limits: { requireMimeType?: boolean; maxEntries?: number; maxItemIdLength?: number } = {},
): void {
  if (!object(value) || value.format !== GAME_TESTER_REPORT_ASSET_MANIFEST_FORMAT ||
    value.version !== GAME_TESTER_REPORT_ASSET_MANIFEST_VERSION || value.reportId !== manifest.reportId ||
    !Array.isArray(value.assets) || (limits.maxEntries !== undefined && value.assets.length > limits.maxEntries)) {
    fail('listing', 'invalid asset listing')
  }
  const listed = new Set<string>()
  for (const asset of value.assets) {
    if (!object(asset) || !nonempty(asset.id, limits.maxItemIdLength ?? Number.MAX_SAFE_INTEGER) ||
      typeof asset.sha256 !== 'string' || !SHA256_PATTERN.test(asset.sha256) || typeof asset.path !== 'string' ||
      !ASSET_PATH_PATTERN.test(asset.path) || asset.path.slice(7, -4) !== asset.sha256 ||
      (limits.requireMimeType && typeof asset.mimeType !== 'string')) fail('listingEntry', 'invalid asset listing entry')
    listed.add(`${asset.id}\u0000${asset.sha256}`)
  }
  for (const capture of [...manifest.captures, ...(manifest.retests ?? [])]) {
    for (const asset of capture.assets) {
      if (asset.included === false && !listed.has(`${asset.id}\u0000${asset.sha256}`)) {
        fail('missingListingAsset', `asset ${asset.id} is missing from the asset listing`, asset.id)
      }
    }
  }
}
