import type { GameTesterCameraSnapshot, GameTesterSavePayload } from '../snapshot'
import type { GameTesterDiagnostics } from './diagnostics'

export type GameTesterReportDiagnostics = GameTesterDiagnostics

export type GameTesterReportType = 'bug' | 'improvement'
export type GameTesterReportStatus = 'draft' | 'open' | 'handedOff' | 'readyForRetest' | 'resolved'

export interface GameTesterReportFields {
  type: GameTesterReportType
  description: string
  title?: string
  expected?: string
  actual?: string
  steps?: string
  priority?: string
  frequency?: string
  tags?: string[]
}

export type GameTesterReportPatch = Partial<GameTesterReportFields> & { status?: GameTesterReportStatus }

/** Lightweight metadata for the report list. Capture contents have their own lifetime. */
export interface GameTesterReport extends GameTesterReportFields {
  id: string
  status: GameTesterReportStatus
  createdAt: string
  updatedAt: string
  worldId: string | null
  worldHash: string
  buildId: string | null
  captureIds: string[]
}

/** One capture is assembled at the same game tick, before any asynchronous storage work. */
export interface GameTesterReportCaptureInput {
  payload: GameTesterSavePayload
  screenshot: Blob | null
  diagnostics: GameTesterReportDiagnostics
  hud?: unknown
}

/** Capture row for editing a report without loading its world or binary assets. */
export interface GameTesterReportCaptureView {
  id: string
  tick: number
  capturedAt: string
  screenshot: Blob | null
  camera: GameTesterCameraSnapshot | null
  diagnostics: GameTesterReportDiagnostics
}

/** The snapshot contains the camera and simulation time for this specific capture. */
export interface GameTesterReportCapture extends GameTesterReportCaptureInput {
  id: string
  reportId: string
  capturedAt: string
  tick: number
}
