/** User-facing messages for the Game Tester. Stored diagnostics stay language independent. */
export function gameTesterMessage(message: string): string {
  if (/^(Der |Die |Das |Ein |Eine |Bei |Mindestens |Für |Es |Mit |Bei dieser )/.test(message)) return message
  const exact: Record<string, string> = {
    'World ID differs': 'Die Welt ist eine andere',
    'World content differs': 'Der Inhalt der Welt ist anders',
    'Build differs': 'Die Spielversion ist anders',
    'Exact reproduction cannot be assured.': 'Die Situation lässt sich vielleicht nicht genau wiederholen.',
    'Custom script globals and non-serializable inventory or mission state': 'Manche Skriptwerte, Gegenstände und Aufgaben lassen sich nicht vollständig speichern.',
    'Physics contact cache and suspension internals': 'Manche Physikwerte und Federungswerte fehlen.',
    'Random state, pending callbacks, transient effects and camera smoothing history': 'Zufall, geplante Aktionen, kurze Effekte und Kamerabewegungen fehlen teilweise.',
    'External onSpawn side effects are not replayed on restore': 'Zusätzliche Aktionen beim Erstellen von Objekten werden nicht wiederholt.',
    'Runtime entity creation/deletion and material or arbitrary document mutations': 'Neu erstellte oder entfernte Objekte und Änderungen an Materialien fehlen teilweise.',
    'Held hardware input is recorded for diagnosis and released on browser restore': 'Gedrückte Tasten werden gespeichert, beim Laden aber losgelassen.',
    'Some runtime state is unsupported or could not be captured.': 'Ein Teil des Spielzustands konnte nicht gespeichert werden.',
    'Some script state is unsupported or could not be captured.': 'Ein Teil der Skriptwerte konnte nicht gespeichert werden.',
    'Report privacy filtering removed script or transformer values. Exact replay may be unavailable.': 'Private Werte wurden weggelassen. Die Situation lässt sich vielleicht nicht genau wiederholen.',
    'Snapshot build differs from current build': 'Die gespeicherte Spielversion ist anders.',
    'Build identity unavailable': 'Die Spielversion ist unbekannt.',
    'random state': 'Der Zufallszustand fehlt.',
    'Physics contact cache was unavailable': 'Gespeicherte Physikkontakte fehlen.',
    'Runtime is still initializing': 'Das Spiel startet noch. Versuche es gleich noch einmal.',
    'Unsupported snapshot version': 'Dieser Spielstand hat ein unbekanntes Format.',
    'Invalid simulation clock': 'Die gespeicherte Spielzeit ist ungültig.',
    'Snapshot world hash differs from loaded world': 'Der Spielstand gehört zu einer anderen Welt.',
    'The game is not ready to save.': 'Das Spiel ist noch nicht bereit zum Speichern.',
    'The game is not ready to load.': 'Das Spiel ist noch nicht bereit zum Laden.',
    'No quick save for this world yet.': 'Für diese Welt gibt es noch keinen Schnellspeicherstand.',
    'Select a save to load.': 'Wähle zuerst einen Spielstand aus.',
    'The snapshot could not be restored.': 'Der Spielstand konnte nicht geladen werden.',
    'This save is no longer available.': 'Dieser Spielstand ist nicht mehr da.',
    'Enter a save name.': 'Gib einen Namen für den Spielstand ein.',
    'This report is no longer available.': 'Dieser Bericht ist nicht mehr da.',
    'The report contains no captures.': 'Dieser Bericht hat keine Aufnahmen.',
    'The game runtime is not ready to capture.': 'Das Spiel ist noch nicht bereit für eine Aufnahme.',
    'The game is being restored.': 'Das Spiel lädt gerade. Warte kurz und versuche es erneut.',
    'Capture world does not match the snapshot.': 'Die Aufnahme gehört zu einer anderen Weltversion. Lade die Welt neu und versuche es erneut.',
    'A report with this ID already exists.': 'Diesen Bericht gibt es schon.',
    'The game canvas screenshot was unavailable.': 'Der Bildschirmausschnitt fehlt.',
    'Invalid retest outcome.': 'Das Nachtest-Ergebnis ist ungültig.',
    'A retest note is required.': 'Gib eine Notiz zum Nachtest ein.',
    'Asset hashing requires a secure context.': 'Zum Speichern wird HTTPS oder localhost benötigt.',
  }
  if (exact[message]) return exact[message]
  if (message.includes('World ID differs') || message.includes('World content differs') || message.includes('Build differs')) {
    return message.split('. ').map(part => exact[part] ?? exact[`${part}.`] ?? part).join(' ')
  }
  const patterns: [RegExp, (match: RegExpMatchArray) => string][] = [
    [/^Missing entity (.+)$/, m => `Das Objekt ${m[1]} fehlt.`],
    [/^Invalid pose for (.+)$/, m => `Die Position von ${m[1]} ist ungültig.`],
    [/^Unexpected runtime entity (.+)$/, m => `Das Objekt ${m[1]} ist zusätzlich vorhanden.`],
    [/^Pose or velocity mismatch for (.+)$/, m => `Position oder Tempo von ${m[1]} stimmen nicht überein.`],
    [/^Saved asset (?:data is unavailable|is missing) \((.+)\)\.?$/, m => `Eine gespeicherte Datei fehlt (${m[1]}).`],
    [/^Report (capture|world|asset) data is missing \((.+)\)\.?$/, m => `Eine Datei des Berichts fehlt (${m[2]}).`],
    [/^Unserializable script field .+$/, () => 'Ein Skriptwert konnte nicht gespeichert werden.'],
    [/^Invalid Game Tester report archive: .+$/, () => 'Die Berichtsdatei ist beschädigt oder hat ein unbekanntes Format.'],
    [/^(Report archive verification requires|Asset hashing requires|Report storage requires)/, () => 'Zum Speichern wird HTTPS oder localhost benötigt.'],
  ]
  for (const [pattern, translate] of patterns) {
    const match = message.match(pattern)
    if (match) return translate(match)
  }
  if (/^(Interner Zustand von |Transformer )/.test(message) && /[äöü]|wird nicht|fehlt|konnte|serialisierbar/.test(message)) return message
  return 'Ein Teil der Aktion konnte nicht ausgeführt werden. Bitte versuche es noch einmal.'
}

export function gameTesterError(error: unknown): string {
  if (error && typeof error === 'object' && 'name' in error) {
    const name = String(error.name)
    if (name === 'QuotaExceededError') {
      return 'Der Browserspeicher ist voll. Lösche einen alten Spielstand oder Bericht und versuche es erneut.'
    }
    if (name === 'AbortError') return 'Das Speichern wurde abgebrochen. Versuche es noch einmal.'
    if (name === 'DataCloneError') return 'Der Zustand enthält etwas, das sich nicht speichern lässt.'
    if (name === 'UnknownError') return 'Der Browser konnte den Zustand nicht speichern. Versuche es noch einmal.'
    // Keep the browser's own wording reachable while a problem is being diagnosed.
    if (import.meta.env.DEV && error instanceof Error && error.message) {
      return `${gameTesterMessage(error.message)} (${name}: ${error.message})`
    }
  }
  return gameTesterMessage(error instanceof Error ? error.message : String(error))
}
