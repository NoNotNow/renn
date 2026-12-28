import { describe, expect, it } from 'vitest'
import { gameTesterError, gameTesterMessage } from './german'

describe('game tester error messages', () => {
  it('names the reason when a capture belongs to another world version', () => {
    expect(gameTesterMessage('Capture world does not match the snapshot.'))
      .toBe('Die Aufnahme gehört zu einer anderen Weltversion. Lade die Welt neu und versuche es erneut.')
  })

  it('explains a full browser storage instead of a generic failure', () => {
    const quota = Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' })
    expect(gameTesterError(quota)).toBe('Der Browserspeicher ist voll. Lösche einen alten Spielstand oder Bericht und versuche es erneut.')
  })

  it('distinguishes an aborted write from an unknown failure', () => {
    const aborted = Object.assign(new Error('The transaction was aborted.'), { name: 'AbortError' })
    expect(gameTesterError(aborted)).toBe('Das Speichern wurde abgebrochen. Versuche es noch einmal.')
  })

  it('keeps the browser wording in development so a failure stays diagnosable', () => {
    const failure = Object.assign(new Error('The database connection is closing.'), { name: 'InvalidStateError' })
    const message = gameTesterError(failure)
    expect(message).toContain('Ein Teil der Aktion konnte nicht ausgeführt werden.')
    expect(message).toContain('InvalidStateError: The database connection is closing.')
  })
})
