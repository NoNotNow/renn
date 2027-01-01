import { useState } from 'react'
import type { Entity, RennWorld } from '@/types/world'
import {
  createSharedCharacterDefinition, GLOBAL_CHARACTER_NAMES, updateSharedCharacterDefinition,
} from '@/globalCharacters/resolveGlobalCharacters'

export default function SharedCharacterNotice({ world, entities }: { world: RennWorld; entities: Entity[] }) {
  const [status, setStatus] = useState('')
  const [saving, setSaving] = useState(false)
  const entity = entities.length === 1 ? entities[0] : undefined
  const ref = entity?.characterRef
  const save = async () => {
    if (!entity || !ref) return
    setSaving(true)
    setStatus('')
    try {
      const definition = createSharedCharacterDefinition(world, entity)
      const response = await fetch(import.meta.env.BASE_URL + '__renn/shared-characters/' + encodeURIComponent(ref), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(definition),
      })
      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error('Saving to the shared library requires the Renn development server.')
      }
      const result = await response.json() as { ok?: boolean; error?: string }
      if (!response.ok || !result.ok) throw new Error(result.error ?? 'Shared character could not be saved.')
      updateSharedCharacterDefinition(ref, definition)
      setStatus('Saved to the shared library.')
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Shared character could not be saved.')
    } finally { setSaving(false) }
  }
  return (
    <div style={{ padding: 12, borderBottom: '1px solid #49546a', fontSize: 13, lineHeight: 1.45 }}>
      <strong>Shared character{ref ? ' · ' + (GLOBAL_CHARACTER_NAMES[ref] ?? ref) : 's selected'}</strong>
      <div style={{ margin: '6px 0' }}>
        Edits apply to this character in the current project. Save to the shared library to update its canonical definition for other projects.
      </div>
      {ref ? (
        <button type="button" disabled={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save to shared library'}
        </button>
      ) : <div>Select one shared character to save it to the library.</div>}
      {status && <div role="status" style={{ marginTop: 6 }}>{status}</div>}
    </div>
  )
}
