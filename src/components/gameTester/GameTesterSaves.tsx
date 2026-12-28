import { useEffect, useRef, useState } from 'react'
import { theme } from '@/config/theme'
import { sectionStyle, sectionTitleStyle, sidebarTextInputStyle } from '@/components/sharedStyles'
import { gameTesterPosePreview } from '@/gameTester/saves/preview'
import type { GameTesterRestoreResult, GameTesterSavePayload } from '@/gameTester/snapshot'
import {
  gameTesterSaveStore, gameTesterVersionConflict, quickSaveId,
  type GameTesterIdentity, type GameTesterSaveInfo,
} from '@/gameTester/saves/store'

export interface GameTesterSavesProps {
  capture: () => GameTesterSavePayload | null
  restore: (payload: GameTesterSavePayload, paused: boolean) => Promise<GameTesterRestoreResult>
  preview?: () => string | null
  captureWithPreview?: () => Promise<{ payload: GameTesterSavePayload; preview: string | null }>
  currentIdentity?: GameTesterIdentity | null
}

const rowStyle = { display: 'flex', flexWrap: 'wrap' as const, gap: 6, alignItems: 'center' }

function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'name' in error && error.name === 'QuotaExceededError') return 'Browser storage is full. Delete an unused save to free space.'
  return error instanceof Error ? error.message : String(error)
}

function warningCategory(warning: string): string {
  if (/^(Transformer |Interner Zustand von )/.test(warning)) return 'Transformer state'
  if (/^Unserializable script field /.test(warning)) return 'Script fields'
  return 'General'
}

/** The count stays visible without filling the panel with per-entity details. */
function WarningDetails({ title, warnings }: { title: string; warnings: string[] }) {
  const unique = [...new Set(warnings)]
  if (!unique.length) return null
  const groups = new Map<string, string[]>()
  for (const warning of unique) {
    const category = warningCategory(warning)
    const group = groups.get(category) ?? []
    group.push(warning)
    groups.set(category, group)
  }
  return (
    <details style={{ color: theme.text.warning, fontSize: 12, minWidth: 0 }}>
      <summary style={{ cursor: 'pointer' }}>{title} ({unique.length})</summary>
      <div style={{ maxHeight: 160, overflowY: 'auto', overflowWrap: 'anywhere', padding: '4px 0' }}>
        {[...groups].map(([category, items]) => <div key={category}>
          {groups.size > 1 && <strong>{category} ({items.length})</strong>}
          <ul style={{ margin: '4px 0', paddingLeft: 18 }}>{items.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        </div>)}
      </div>
    </details>
  )
}

export default function GameTesterSaves({ capture, restore, preview, captureWithPreview, currentIdentity }: GameTesterSavesProps) {
  const [saves, setSaves] = useState<GameTesterSaveInfo[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [name, setName] = useState('')
  const [rename, setRename] = useState('')
  const [thumbnail, setThumbnail] = useState<string | null>(null)
  const [paused, setPaused] = useState(true)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [restoreWarnings, setRestoreWarnings] = useState<string[]>([])
  const [pendingLoad, setPendingLoad] = useState<{ loaded: Awaited<ReturnType<typeof gameTesterSaveStore.load>>; message: string } | null>(null)
  const [pendingDelete, setPendingDelete] = useState(false)
  const selected = saves.find((save) => save.id === selectedId)
  const conflict = selected && currentIdentity && gameTesterVersionConflict(selected, currentIdentity)

  const refresh = async (targetId?: string) => {
    const next = await gameTesterSaveStore.list()
    setSaves(next)
    setSelectedId((id) => next.some((save) => save.id === (targetId ?? id)) ? targetId ?? id : next[0]?.id ?? '')
  }

  useEffect(() => {
    let active = true
    gameTesterSaveStore.list().then((next) => {
      if (!active) return
      setSaves(next)
      setSelectedId(next[0]?.id ?? '')
    }).catch((failure) => { if (active) setError(`Could not list saves. ${errorMessage(failure)}`) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    setThumbnail(null)
    setRename(selected?.name ?? '')
    setPendingLoad(null)
    setPendingDelete(false)
    if (selected) {
      gameTesterSaveStore.getPreview(selected.id).then((value) => {
        if (active) setThumbnail(value)
      }).catch((failure) => { if (active) setError(`Could not read preview. ${errorMessage(failure)}`) })
    }
    return () => { active = false }
  }, [selected?.id, selected?.savedAt, selected?.name])

  const run = async (action: () => Promise<void>) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError('')
    setStatus('')
    setRestoreWarnings([])
    try { await action() } catch (failure) { setError(errorMessage(failure)) }
    finally { busyRef.current = false; setBusy(false) }
  }

  const save = (quick: boolean) => run(async () => {
    setPendingLoad(null)
    setPendingDelete(false)
    let payload: GameTesterSavePayload | null
    let image: string | null = null
    if (captureWithPreview) {
      const captured = await captureWithPreview()
      payload = captured.payload
      image = captured.preview
    } else {
      payload = capture()
      if (!payload) throw new Error('The game is not ready to save.')
      try { image = preview?.() ?? null } catch (failure) { setError(`Preview unavailable. ${errorMessage(failure)}`) }
    }
    image ??= gameTesterPosePreview(payload.snapshot)
    const info = await gameTesterSaveStore.save(payload, { quick, name: quick ? 'Quick save' : name, preview: image })
    await refresh(info.id)
    if (!quick) setName('')
    setStatus(`Saved ${info.name}.`)
  })

  const identity = (): GameTesterIdentity => {
    const current = currentIdentity ?? capture()?.snapshot
    if (!current) throw new Error('The game is not ready to load.')
    return current
  }

  const load = (quick: boolean) => run(async () => {
    setPendingDelete(false)
    setPendingLoad(null)
    const current = identity()
    const info = quick
      ? (await gameTesterSaveStore.list(current.worldId)).find((item) => item.id === quickSaveId(current))
      : selected
    if (!info) throw new Error(quick ? 'No quick save for this world yet.' : 'Select a save to load.')
    const loaded = await gameTesterSaveStore.load(info.id)
    const message = gameTesterVersionConflict(loaded.info, current)
    if (message) {
      setPendingLoad({ loaded, message })
      return
    }
    const result = await restore(loaded.payload, paused)
    setRestoreWarnings(result.warnings)
    if (!result.ok) throw new Error(result.warnings[0] || 'The snapshot could not be restored.')
    setStatus(`Loaded ${loaded.info.name}${paused ? ' paused' : ''}.`)
  })

  const confirmLoad = () => run(async () => {
    if (!pendingLoad) return
    const loaded = pendingLoad.loaded
    const loadPaused = paused
    setPendingLoad(null)
    const result = await restore(loaded.payload, loadPaused)
    setRestoreWarnings(result.warnings)
    if (!result.ok) throw new Error(result.warnings[0] || 'The snapshot could not be restored.')
    setStatus(`Loaded ${loaded.info.name} using the saved world on this build${loadPaused ? ' (paused)' : ''}.`)
  })

  return (
    <section style={{ ...sectionStyle, marginTop: 10, display: 'grid', gap: 8 }} aria-label="Saved games">
      <h3 style={sectionTitleStyle}>Saved games</h3>
      <div style={rowStyle}>
        <button type="button" disabled={busy} onClick={() => void save(true)}>Quick save</button>
        <button type="button" disabled={busy} onClick={() => void load(true)}>Quick load</button>
        <label><input type="checkbox" checked={paused} disabled={busy} onChange={(event) => setPaused(event.target.checked)} /> Load paused</label>
      </div>
      <form style={rowStyle} onSubmit={(event) => { event.preventDefault(); void save(false) }}>
        <input style={{ ...sidebarTextInputStyle, flex: 1, minWidth: 100, width: 'auto' }} aria-label="New save name" placeholder="Save name" value={name} onChange={(event) => setName(event.target.value)} disabled={busy} />
        <button type="submit" disabled={busy || !name.trim()}>Save game</button>
      </form>
      {saves.length ? (
        <>
          <label>
            Select saved game
            <select style={{ display: 'block', width: '100%' }} value={selectedId} disabled={busy} onChange={(event) => setSelectedId(event.target.value)}>
              {saves.map((item) => <option key={item.id} value={item.id}>{item.favorite ? '★ ' : ''}{item.name} · {item.worldId ?? 'Unnamed world'} · {new Date(item.savedAt).toLocaleString()}</option>)}
            </select>
          </label>
          {selected && (
            <div style={{ display: 'grid', gap: 6 }}>
              {thumbnail && <img alt={`Preview of ${selected.name}`} src={thumbnail} style={{ maxWidth: '100%', maxHeight: 180, objectFit: 'contain' }} />}
              <div style={{ fontSize: 12, color: theme.text.muted, overflowWrap: 'anywhere' }}>
                {selected.worldId ?? 'Unnamed world'} · Tick {selected.tick ?? 'unknown'} · {selected.time.toFixed(2)} s<br />
                {new Date(selected.savedAt).toLocaleString()} · Build {selected.buildId ?? 'unknown'}
                {!thumbnail && <><br />No preview available.</>}
              </div>
              <WarningDetails title="Partial snapshot limitations" warnings={selected.unsupported} />
              {conflict && <div style={{ color: theme.text.warning }}>{conflict}</div>}
              <div style={rowStyle}>
                <button type="button" disabled={busy} onClick={() => void load(false)}>Load</button>
                <button type="button" aria-pressed={selected.favorite} disabled={busy} onClick={() => void run(async () => {
                  await gameTesterSaveStore.update(selected.id, { favorite: !selected.favorite })
                  await refresh(selected.id)
                })}>{selected.favorite ? '★ Favorite' : '☆ Favorite'}</button>
                <button type="button" disabled={busy} onClick={() => { setPendingDelete(true); setPendingLoad(null) }}>Delete</button>
              </div>
              <form style={rowStyle} onSubmit={(event) => {
                event.preventDefault()
                void run(async () => { await gameTesterSaveStore.update(selected.id, { name: rename }); await refresh(selected.id) })
              }}>
                <input style={{ ...sidebarTextInputStyle, flex: 1, minWidth: 100, width: 'auto' }} aria-label="Rename save" value={rename} disabled={busy} onChange={(event) => setRename(event.target.value)} />
                <button type="submit" disabled={busy || !rename.trim() || rename.trim() === selected.name}>Rename</button>
              </form>
              {pendingDelete && <div style={rowStyle}>
                Delete {selected.name} permanently?
                <button type="button" disabled={busy} onClick={() => void run(async () => {
                  await gameTesterSaveStore.remove(selected.id)
                  setPendingDelete(false)
                  await refresh()
                })}>Confirm delete</button>
                <button type="button" disabled={busy} onClick={() => setPendingDelete(false)}>Cancel</button>
              </div>}
            </div>
          )}
        </>
      ) : <div style={{ color: theme.text.muted }}>No saved games yet.</div>}
      {pendingLoad && <div role="alert" style={{ ...rowStyle, color: theme.text.warning }}>
        {pendingLoad.message} Restore the saved starting world on the current game build?
        <button type="button" disabled={busy} onClick={() => void confirmLoad()}>Load saved world anyway</button>
        <button type="button" disabled={busy} onClick={() => setPendingLoad(null)}>Cancel</button>
      </div>}
      {[...new Set(restoreWarnings.filter((warning) => /^(Snapshot build differs|Build identity unavailable)/.test(warning)))].map((warning) => <div key={warning} role="alert" style={{ color: theme.text.warning }}>{warning}</div>)}
      <WarningDetails title="Restore warnings" warnings={restoreWarnings} />
      {error && <div role="alert" style={{ color: theme.text.destructive }}>{error}</div>}
      {(busy || status) && <div role="status">{busy ? 'Working…' : status}</div>}
    </section>
  )
}
