import { useContext, useEffect, useRef, useState } from 'react'
import { theme } from '@/config/theme'
import { GameTesterConfirmDialog, GameTesterDialogHost, GameTesterProgress, GameTesterProgressDialog } from './GameTesterDialog'
import Modal from '@/components/Modal'
import { sectionStyle, sectionTitleStyle, sidebarTextInputStyle } from '@/components/sharedStyles'
import type { GameTesterRestoreResult, GameTesterSavePayload } from '@/gameTester/snapshot'
import { gameTesterError, gameTesterMessage } from '@/gameTester/german'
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
const TILE_PAGE_SIZE = 24

/** Only actual captured images are shown, including for older saves. */
function SaveTile({ save, selected, disabled, onSelect, onLoad, onDelete, onDetails, onError }: {
  save: GameTesterSaveInfo; selected: boolean; disabled: boolean; onSelect: () => void; onLoad: () => void; onDelete: () => void; onDetails: () => void; onError: (message: string) => void
}) {
  const [image, setImage] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    void gameTesterSaveStore.getPreview(save.id).then((preview) => {
      if (active) setImage(preview && /^data:image\/(jpeg|png|webp);/i.test(preview) ? preview : null)
    }).catch((failure) => { if (active) onError(`Vorschau konnte nicht geladen werden. ${gameTesterError(failure)}`) })
    return () => { active = false }
  }, [save.id, onError])
  const actionStyle = { display: 'grid', placeItems: 'center', width: 25, height: 25, padding: 3, borderRadius: 4,
    background: theme.bg.surface, color: theme.text.primary, border: `1px solid ${theme.border.default}`, cursor: 'pointer' }
  return <div style={{ position: 'relative', minWidth: 0 }}>
    <button type="button" aria-pressed={selected} aria-label={`Spielstand auswählen: ${save.name}, ${new Date(save.savedAt).toLocaleString('de-DE')}`}
    disabled={disabled} onClick={onSelect} style={{ display: 'grid', gap: 4, padding: 5, width: '100%', minWidth: 0, textAlign: 'left', cursor: 'pointer',
      color: theme.text.primary, background: theme.bg.panel, borderRadius: 5,
      border: `1px solid ${selected ? theme.text.accentBlue : theme.border.default}` }}>
    {image && !failed ? <img src={image} alt={`Bild von ${save.name}`} onError={() => setFailed(true)}
      style={{ width: '100%', aspectRatio: '16 / 9', objectFit: 'cover', borderRadius: 3 }} />
      : <span style={{ display: 'grid', placeItems: 'center', aspectRatio: '16 / 9', background: theme.bg.modalGlassHeader,
        color: theme.text.muted, fontSize: 10 }}>Kein Bild</span>}
    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12 }}>{save.favorite ? '★ ' : ''}{save.name}</span>
    <span style={{ fontSize: 10, color: theme.text.muted }}>{new Date(save.savedAt).toLocaleString('de-DE')}</span>
    </button>
    <div style={{ position: 'absolute', top: 8, right: 8, display: 'flex', gap: 3 }}>
      <button type="button" disabled={disabled} style={actionStyle} title="Details und Umbenennen" aria-label={`Spielstand-Details: ${save.name}`} onClick={onDetails}>ⓘ</button>
      <button type="button" disabled={disabled} style={actionStyle} title="Spielstand laden" aria-label={`Spielstand laden: ${save.name}`} onClick={onLoad}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l13-8z" /></svg>
      </button>
      <button type="button" disabled={disabled} style={actionStyle} title="Spielstand löschen" aria-label={`Spielstand löschen: ${save.name}`} onClick={onDelete}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6m5 4v7m4-7v7" /></svg>
      </button>
    </div>
  </div>
}

function warningCategory(warning: string): string {
  if (/^(Transformer |Interner Zustand von )/.test(warning)) return 'Transformer'
  if (/^Unserializable script field /.test(warning)) return 'Skriptwerte'
  return 'Allgemein'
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
          <ul style={{ margin: '4px 0', paddingLeft: 18 }}>{items.map((warning) => <li key={warning}>{gameTesterMessage(warning)}</li>)}</ul>
        </div>)}
      </div>
    </details>
  )
}

export default function GameTesterSaves({ capture, restore, preview, captureWithPreview, currentIdentity }: GameTesterSavesProps) {
  const dialogHost = useContext(GameTesterDialogHost)
  const newSaveButton = useRef<HTMLButtonElement>(null)
  const restoreNewSaveFocus = useRef(false)
  const [newSaveOpen, setNewSaveOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [saves, setSaves] = useState<GameTesterSaveInfo[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [name, setName] = useState('')
  const [rename, setRename] = useState('')
  const [page, setPage] = useState(0)
  const [paused, setPaused] = useState(true)
  const [busy, setBusy] = useState(false)
  const [busyLabel, setBusyLabel] = useState('')
  const busyRef = useRef(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [restoreWarnings, setRestoreWarnings] = useState<string[]>([])
  const [pendingLoad, setPendingLoad] = useState<{ loaded: Awaited<ReturnType<typeof gameTesterSaveStore.load>>; message: string } | null>(null)
  const [pendingDelete, setPendingDelete] = useState<GameTesterSaveInfo | null>(null)
  const selected = saves.find((save) => save.id === selectedId)
  const lastPage = Math.max(0, Math.ceil(saves.length / TILE_PAGE_SIZE) - 1)
  const safePage = Math.min(page, lastPage)
  const conflict = selected && currentIdentity && gameTesterVersionConflict(selected, currentIdentity)

  useEffect(() => {
    if (!newSaveOpen && !busy && restoreNewSaveFocus.current) {
      restoreNewSaveFocus.current = false
      newSaveButton.current?.focus()
    }
  }, [newSaveOpen, busy])

  const refresh = async (targetId?: string) => {
    const next = await gameTesterSaveStore.list()
    setSaves(next)
    setSelectedId((id) => next.some((save) => save.id === (targetId ?? id)) ? targetId ?? id : next[0]?.id ?? '')
    if (targetId) setPage(Math.max(0, Math.floor(next.findIndex((save) => save.id === targetId) / TILE_PAGE_SIZE)))
  }

  useEffect(() => {
    let active = true
    gameTesterSaveStore.list().then((next) => {
      if (!active) return
      setSaves(next)
      setSelectedId(next[0]?.id ?? '')
    }).catch((failure) => { if (active) setError(`Spielstände konnten nicht geladen werden. ${gameTesterError(failure)}`) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    setRename(selected?.name ?? '')
    setPendingLoad(null)
    setPendingDelete(null)
  }, [selected?.id, selected?.savedAt, selected?.name])

  const run = async (action: () => Promise<void>, label = 'Spielstand wird bearbeitet …') => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setBusyLabel(label)
    setError('')
    setStatus('')
    setRestoreWarnings([])
    try { await action() } catch (failure) { setError(gameTesterError(failure)) }
    finally { busyRef.current = false; setBusy(false); setBusyLabel('') }
  }

  const save = (quick: boolean) => run(async () => {
    setPendingLoad(null)
    setPendingDelete(null)
    let payload: GameTesterSavePayload | null
    let image: string | null = null
    if (captureWithPreview) {
      const captured = await captureWithPreview()
      payload = captured.payload
      image = captured.preview
    } else {
      payload = capture()
      if (!payload) throw new Error('The game is not ready to save.')
      try { image = preview?.() ?? null } catch (failure) { setError(`Kein Vorschaubild verfügbar. ${gameTesterError(failure)}`) }
    }
    const info = await gameTesterSaveStore.save(payload, { quick, name: quick ? 'Schnellspeicherstand' : name, preview: image })
    await refresh(info.id)
    if (!quick) { setName(''); setNewSaveOpen(false) }
    setStatus(`Gespeichert: ${info.name}.`)
  }, 'Spielstand wird gespeichert …')

  const identity = (): GameTesterIdentity => {
    const current = currentIdentity ?? capture()?.snapshot
    if (!current) throw new Error('The game is not ready to load.')
    return current
  }

  const load = (quick: boolean, requested?: GameTesterSaveInfo) => run(async () => {
    setPendingDelete(null)
    setPendingLoad(null)
    const current = identity()
    const info = quick
      ? (await gameTesterSaveStore.list(current.worldId)).find((item) => item.id === quickSaveId(current))
      : requested ?? selected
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
    setStatus(`Geladen: ${loaded.info.name}${paused ? ' (pausiert)' : ''}.`)
  }, 'Spielstand wird geladen …')

  const confirmLoad = () => run(async () => {
    if (!pendingLoad) return
    const loaded = pendingLoad.loaded
    const loadPaused = paused
    // The editor may ask for its own document-replacement confirmation.
    setPendingLoad(null)
    const result = await restore(loaded.payload, loadPaused)
    setRestoreWarnings(result.warnings)
    if (!result.ok) throw new Error(result.warnings[0] || 'The snapshot could not be restored.')
    setStatus(`Geladen: ${loaded.info.name} mit der gespeicherten Welt${loadPaused ? ' (pausiert)' : ''}.`)
  }, 'Spielstand wird geladen …')

  return (
    <section style={{ ...sectionStyle, marginTop: 10, display: 'grid', gap: 12 }} aria-label="Spielstände">
      <h3 style={sectionTitleStyle}>Spielstände</h3>
      <div className="game-tester-save-actions">
      <div style={rowStyle}>
        <button type="button" disabled={busy} onClick={() => void save(true)}>Schnell speichern</button>
        <button type="button" disabled={busy} onClick={() => void load(true)}>Schnell laden</button>
        <label><input type="checkbox" checked={paused} disabled={busy} onChange={(event) => setPaused(event.target.checked)} /> Pausiert laden</label>
      </div>
      <div style={rowStyle}>
        <button ref={newSaveButton} type="button" disabled={busy} onClick={() => { restoreNewSaveFocus.current = true; setError(''); setName(''); setNewSaveOpen(true) }}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 3h13l4 4v5M4 3v18h9M8 3v6h9V3M8 21v-8h8v3M19 15v6m-3-3h6" />
          </svg>
          Neuer Spielstand
        </button>
      </div>
      </div>
      {newSaveOpen && <Modal isOpen title="Neuer Spielstand" width={420} portalTarget={dialogHost} dismissible={!busy}
        onClose={() => { setNewSaveOpen(false); setError(''); newSaveButton.current?.focus() }}>
        <form style={{ display: 'grid', gap: 12, color: theme.text.primary }} onSubmit={(event) => {
          event.preventDefault()
          if (name.trim() && !busyRef.current) void save(false)
        }}>
          <label style={{ display: 'grid', gap: 6 }}>
            Name des Spielstands
            <input autoFocus style={sidebarTextInputStyle} value={name} onChange={(event) => setName(event.target.value)} disabled={busy} />
          </label>
          {error && <div role="alert" style={{ color: theme.text.destructive }}>{error}</div>}
          {busy && <GameTesterProgress>{busyLabel}</GameTesterProgress>}
          <div style={{ ...rowStyle, justifyContent: 'flex-end' }}>
            <button type="button" disabled={busy} onClick={() => { setNewSaveOpen(false); setError(''); newSaveButton.current?.focus() }}>Abbrechen</button>
            <button type="submit" disabled={busy || !name.trim()}>Speichern</button>
          </div>
        </form>
      </Modal>}
      {saves.length ? (
        <>
          <div role="group" aria-label="Bilder der Spielstände" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 8, maxHeight: 360, overflowY: 'auto' }}>
            {saves.slice(safePage * TILE_PAGE_SIZE, (safePage + 1) * TILE_PAGE_SIZE).map((item) => <SaveTile key={item.id} save={item}
              selected={item.id === selectedId} disabled={busy} onSelect={() => setSelectedId(item.id)}
              onDetails={() => { setSelectedId(item.id); setDetailsOpen(true) }}
              onLoad={() => { setSelectedId(item.id); void load(false, item) }}
              onDelete={() => { setPendingDelete(item); setPendingLoad(null) }} onError={setError} />)}
          </div>
          {lastPage > 0 && <div style={rowStyle}>
            <button type="button" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Zurück</button>
            <span>{safePage + 1} / {lastPage + 1}</span>
            <button type="button" disabled={safePage === lastPage} onClick={() => setPage(safePage + 1)}>Weiter</button>
          </div>}
          {selected && detailsOpen && (
            <Modal isOpen title="Spielstand-Details" width={420} portalTarget={dialogHost} onClose={() => setDetailsOpen(false)}>
            <div className="game-tester-save-details" style={{ display: 'grid', gap: 8 }}>
              <strong>{selected.name}</strong>
              <div style={{ fontSize: 12, color: theme.text.muted, overflowWrap: 'anywhere' }}>
                {selected.worldId ?? 'Unbenannte Welt'} · Schritt {selected.tick ?? 'unbekannt'} · {selected.time.toFixed(2)} s<br />
                {new Date(selected.savedAt).toLocaleString('de-DE')} · Version {selected.buildId ?? 'unbekannt'}
              </div>
              <WarningDetails title="Was fehlt beim Speichern?" warnings={selected.unsupported} />
              {conflict && <div style={{ color: theme.text.warning }}>{gameTesterMessage(conflict)}</div>}
              <div style={rowStyle}>
                <button type="button" aria-pressed={selected.favorite} disabled={busy} onClick={() => void run(async () => {
                  await gameTesterSaveStore.update(selected.id, { favorite: !selected.favorite })
                  await refresh(selected.id)
                })}>{selected.favorite ? '★ Favorit' : '☆ Favorit'}</button>
              </div>
              <form style={rowStyle} onSubmit={(event) => {
                event.preventDefault()
                void run(async () => { await gameTesterSaveStore.update(selected.id, { name: rename }); await refresh(selected.id) })
              }}>
                <input style={{ ...sidebarTextInputStyle, flex: 1, minWidth: 100, width: 'auto' }} aria-label="Spielstand umbenennen" value={rename} disabled={busy} onChange={(event) => setRename(event.target.value)} />
                <button type="submit" disabled={busy || !rename.trim() || rename.trim() === selected.name}>Umbenennen</button>
              </form>
            </div>
            </Modal>
          )}
        </>
      ) : <div style={{ color: theme.text.muted }}>Noch keine Spielstände gespeichert.</div>}
      {pendingDelete && <GameTesterConfirmDialog title="Spielstand löschen" confirmLabel="Ja, löschen" destructive
        busy={busy} busyLabel="Spielstand wird gelöscht …" onCancel={() => setPendingDelete(null)}
        onConfirm={() => { void run(async () => {
          await gameTesterSaveStore.remove(pendingDelete.id)
          await refresh()
          setStatus('Spielstand gelöscht.')
        }, 'Spielstand wird gelöscht …').finally(() => setPendingDelete(null)) }}>
        „{pendingDelete.name}“ endgültig löschen?
      </GameTesterConfirmDialog>}
      {pendingLoad && <GameTesterConfirmDialog title="Andere Spielversion laden" confirmLabel="Trotzdem laden"
        busy={busy} busyLabel="Spielstand wird geladen …" onCancel={() => setPendingLoad(null)} onConfirm={() => void confirmLoad()}>
        {gameTesterMessage(pendingLoad.message)} Die gespeicherte Welt mit dieser Spielversion laden?
      </GameTesterConfirmDialog>}
      {[...new Set(restoreWarnings.filter((warning) => /^(Snapshot build differs|Build identity unavailable)/.test(warning)))].map((warning) => <div key={warning} role="alert" style={{ color: theme.text.warning }}>{gameTesterMessage(warning)}</div>)}
      <WarningDetails title="Hinweise zum Laden" warnings={restoreWarnings} />
      {error && <div role="alert" style={{ color: theme.text.destructive }}>{error}</div>}
      {busy && !newSaveOpen && busyLabel === 'Spielstand wird gespeichert …' && <GameTesterProgressDialog title="Spielstand speichern">{busyLabel}</GameTesterProgressDialog>}
      {busy && !pendingDelete && !pendingLoad && busyLabel !== 'Spielstand wird gespeichert …' ? <GameTesterProgress>{busyLabel}</GameTesterProgress>
        : status && <div role="status">{status}</div>}
    </section>
  )
}
