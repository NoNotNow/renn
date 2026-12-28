# Renn Game Tester

## Auftrag

Entwickle schrittweise ein optionales HTML-Overlay zum Testen laufender Renn-Spiele. Erster Einsatz ist `self_hunt_rebuild`. Der Tester soll auch für andere Spiele funktionieren. Bestehende Spiele und Standardwerte bleiben bei deaktiviertem Tester unverändert.

## Arbeitsweise

Lies AGENTS.md und agent-context/start-here.md. Für UI-Arbeit lies agent-context/feature-ui-infrastructure.md und ergänze bei gefundener Duplikation den Audit-Backlog. Beachte die dort verlinkten Regeln für Headless-Tests, MCP und Deployment. Verwende vorhandene Komponenten und Runtime-Mechanismen.

Bearbeite jeweils nur die angeforderte Phase. Prüfe deren Abnahmekriterien, dokumentiere Ergebnisse und halte den Fortschritt unten fest. Bei einem Blocker dokumentiere die konkrete Ursache. Führe die Repository-Regeln für abgeschlossene nutzersichtbare Schritte aus. Stage nur eigene Dateien.

## Phase 1 – Grundlagen und Overlay

- Prüfe vorhandene Floating Panels, Runtime-Zustände, Screenshots, Kamera, IndexedDB und lokalen Dev-Export. Dokumentiere verfügbare Schnittstellen und Lücken kurz.
- Baue ein optionales, frei verschiebbares und skalierbares Overlay mit Transparenz, Minimierung, Ausblenden, Wiederöffnen per Tastenkürzel und Layout-Reset. Nutze möglichst WorkspaceFloatingDrawer.
- Speichere Position, Größe, Transparenz und Minimierung in kleinen Browser-Cookies. Begrenze das Layout auf den sichtbaren Bereich.
- Berücksichtige Pointer Lock und Vollbild. Unterbinde Spielaktionen beim Tippen in Formularen. Außerhalb des Overlays bleiben Spieleingaben erhalten.
- Abnahme: Layout überlebt Reload und Fensteränderung. Deaktivierter Tester verändert das Spielverhalten nicht.

## Phase 2 – Spielstände

- Implementiere Schnellspeichern, Schnellladen, benannte Spielstände, Vorschau, Umbenennen, Löschen, Favoriten und optional pausiertes Laden. Speichere große Daten in IndexedDB.
- Verwende denselben versionierten Snapshot-Vertrag und Restore für Browser und Agent. Trenne Ausgangswelt, Simulation, Kamera und Diagnose. Speichere World-ID, Inhaltshash und verfügbare Build-ID.
- Prüfe Positionen, Rotationen, lineare und angulare Geschwindigkeiten, dynamische Entities, Scripts, Inventar, Gesundheit, Missionen, Fahrzeugbelegung, Eingaben, Timer, Tick, Simulationszeit und Zufallszustand. Kennzeichne fehlende Unterstützung sichtbar.
- Lade für unabhängige Reproduktion die Ausgangswelt neu, initialisiere die Runtime, stelle den Snapshot wieder her und prüfe den Zustand vor dem Fortsetzen. Verhindere doppelte Spawn-Effekte.
- Zeige Versionskonflikte und unterscheide Wiederholung auf neuer Version von exakter Reproduktion. Dokumentiere numerische Toleranzen.
- Abnahme: Spieler im fahrenden Auto bleibt nach Reload im richtigen Fahrzeug mit passendem Steuerungs- und Physikzustand. Vergleiche Browser- und Headless-Restore automatisiert. Bei Headless-Läufen vor jedem Run die Welt neu laden.

## Phase 3 – Probleme melden

- Eine Aktion oder Taste sichert sofort Screenshot ohne Tester-Overlay, Game Snapshot, Kamera, Tick und Zeitstempel desselben Spielmoments. Öffne anschließend die Beschreibung. Optional pausieren.
- Speichere Entwürfe sofort in IndexedDB, auch über Reload hinweg. Typ Fehler oder Verbesserung und Beschreibung genügen für einen normalen Bericht.
- Ergänze optional Titel, erwartetes und tatsächliches Verhalten, Schritte, Priorität, Häufigkeit und Tags.
- Erlaube mehrere unveränderliche Aufnahmen je Bericht. Jede Aufnahme verknüpft ihren Screenshot mit eigenem Snapshot und Kameradaten.
- Speichere pro Kamera Weltposition, Quaternion, lesbare Winkel mit Konvention, Projektion/FOV, Modus, Ziel-Entity und Viewport. Ermögliche das Wiederherstellen der Perspektive. Erfasse das Spiel-HUD nach Möglichkeit mit.
- Ergänze verfügbare Diagnose mit Spiel, Welt, Version, Build, Browser, FPS, Framezeiten, aktiven Entities, Seed und begrenzten Runtime-Logs sowie spielbezogenen Eingaben. Erfasse keine privaten Texte oder Zugangsdaten.
- Abnahme: Ein Tastendruck sichert den Moment. Screenshot und Snapshot passen zum selben Tick. Entwurf und Aufnahmen überleben Reload.

## Phase 4 – Berichte und Übergabe

- Biete eine Liste mit Vorschau, Titel, Spiel, Datum, Priorität und Status. Unterstütze Suche, Filter, Bearbeitung, weitere Aufnahmen, Löschen und Export einzelner oder mehrerer Berichte. Status umfasst Entwurf, Offen, Übergeben, Bereit zum Nachtesten und Erledigt.
- Zeige Speicherverbrauch und behandle Speicherfehler verständlich. Berichte behalten ihre eigenen Snapshot-Daten beim Löschen von Spielständen.
- Biete „An Agent übergeben“. Nutze vorhandene lokale Dev-Attach- oder MCP-Infrastruktur, sofern geeignet. Exportiere in einen temporären Ordner je Bericht mit README.md, report.json, manifest.json, world.json oder exakter verfügbarer Weltreferenz, diagnostics.json und captures/001/ mit screenshot.png, camera.json und snapshot.json.
- Die README enthält Beschreibung, erwartetes und beobachtetes Verhalten, Schritte, Ladeanleitung und bekannte Einschränkungen. Verweise auf relevante Dateien nur bei gesicherter Zuordnung.
- Kopiere nach erfolgreichem Export den tatsächlichen absoluten Pfad. Biete auch einen kurzen Agent-Prompt zum Kopieren. Ohne lokalen Exportdienst biete ZIP-Download oder gewählten Exportordner an. Ein Browser kann nicht beliebig in Systemordner schreiben.
- Abnahme: Export lässt sich erneut importieren. Ein Agent kann anhand der Dateien Welt, Zustand und Kamera laden. Export löscht den lokalen Bericht nicht.

## Phase 5 – Nachtesten

- Öffne Originalbericht und lade die Situation in einer kompatiblen aktuellen Version. Zeige Originalbild neben neuer Aufnahme.
- Speichere Behoben, Weiterhin vorhanden oder Nicht reproduzierbar mit Notiz. Originaldaten bleiben unverändert.
- Abnahme: Versionskonflikte sind sichtbar und technisch unsichere Wiederherstellung wird verhindert.

## Phase 6 – Optionale Erweiterungen

Erst nach erfolgreichem Abschluss der vorherigen Phasen.

- Prüfe einen optionalen Ringpuffer für 10–30 Sekunden mit periodischen Checkpoints und spielbezogenen Eingaben. Miss Aufwand und Replay-Genauigkeit. Kennzeichne Abweichungen.
- Ergänze bei Bedarf Pause, Tick-Schritte, Zeitlupe, freie Kamera, Entity-Auswahl und Bildmarkierungen. Bewahre Originalbilder und kennzeichne Diagnoseeingriffe.

## Übergreifende Prüfung

Teste Persistenz, Restore nach Runtime-Neustart, Browser-/Headless-Parität, Aufnahmezuordnung, Versionskonflikte, Export/Import, fehlenden Exportdienst und Eingabefokus. Prüfe self_hunt_rebuild und mindestens ein weiteres bestehendes Spiel mit deaktiviertem Tester. Dokumentiere Architektur, Snapshot-Format und Bedienung. Berichte nach jeder Phase über tatsächliche Tests, Einschränkungen und die Prüfmöglichkeit auf der Live-Seite, sofern nutzersichtbar und deployt.

## Fortschritt

- [x] Phase 1
- [x] Phase 2
- [x] Phase 3
- [x] Phase 4
- [x] Phase 5
- [ ] Phase 6 (optional)

### Phase 1

- Overlay in Play mit Tastenkürzel, Layout-Cookie, Eingabeisolation und Vollbild-Host umgesetzt. Schnittstellen und Grenzen stehen in `feature-game-tester.md`.
- Chrome-Abnahme mit Standardwelt und `self_hunt_rebuild` durchgeführt. Drag, Minimierung, Transparenz, Reset, Reload und Fensteränderung geprüft.
- Typecheck erfolgreich. 48 fokussierte Tests in 8 Dateien bestanden. Die projektweite Ausgangsprüfung meldet bereits Fehler in bestehenden Simulations- und weiteren Tests. Die vollständige Auswertung wird getrennt festgehalten.
- Nachprüfung nach dem abgebrochenen Lauf: Die Abnahmekriterien sind jetzt automatisch abgesichert. `e2e/game-tester-overlay.spec.ts` prüft in echtem Chrome Drag, Resize, Deckkraft, Minimierung, Reload mit Cookie, Begrenzung nach Verkleinern des Fensters sowie unveränderte Spieleingaben bei geschlossenem Tester (3 von 3 Tests bestanden, `npx playwright test e2e/game-tester-overlay.spec.ts`).
- Der Vitest-Test der Steuerung prüfte noch englische Beschriftungen und eine dauerhaft sichtbare Einstellungsleiste. Er wurde an die deutsche Oberfläche und das Menü „…“ angepasst; Layout-Reset benötigt dort ein vorheriges Öffnen. Die sechs Phase-1-Tests in `GameTesterOverlay.test.tsx` und der Steuerungstest (`GameTesterControls.test.tsx`, früher `PlayGameTesterControls.test.tsx`) bestehen.
- Gefundene Grenze: Die 24 px großen Resize-Griffe ragen über das Fenster hinaus und werden von dessen `overflow: hidden` beschnitten. Nutzbar bleibt die innere Hälfte (rund 12 px) je Griffkante. Das betrifft alle `WorkspaceFloatingDrawer` und ist nicht auf den Tester beschränkt.
- Zwei Punkte aus dem abgebrochenen Lauf betrafen die Prüfbarkeit und sind mit Phase 5 erledigt: Der Typecheck-Fehler in `privacy.test.ts` ist behoben, und der sporadische Fehlschlag in `GameTesterReportEditor.test.tsx` ist beseitigt (die Bildvorschau wurde synchron statt wartend abgefragt).

### Phase 2

- Spielstände mit Vorschau, Favoriten, Umbenennen, Löschen, Versionshinweisen und pausiertem Laden in IndexedDB umgesetzt.
- Chrome-Fahrt und Restore mit Fahrzeug und Scriptzustand geprüft. Der generische Playwright-Test sowie Browser-/Headless-Parität und MCP-Restore sind abgesichert.
- 171 fokussierte Tests in 15 Dateien, TypeScript und der Playwright-Test bestanden.
- Details zu Toleranzen, unterstützten Zuständen und Einschränkungen stehen in `feature-game-tester.md`.

### Phase 3

- Ein Tastendruck erfasst Canvas und Snapshot im selben Renderdurchlauf. Entwürfe, optionale Angaben und mehrere unveränderliche Aufnahmen werden lokal gespeichert.
- Kamera, HUD-Daten und begrenzte Diagnosen werden mit der Aufnahme verknüpft. Freie Skripttexte werden für Berichte gefiltert und Einschränkungen angezeigt.
- Chrome prüfte Screenshot-Pixel, Zeit/Tick, HUD, Reload, weitere Aufnahmen, Perspektiv-Restore und Spielstandvorschau. Die lange Warnliste aus der Spielstandansicht ist jetzt aufklappbar.
- 158 fokussierte Tests in 19 Dateien, zwei Chrome-End-to-End-Tests und TypeScript bestanden.

Weitere Ergebnisse und offene Punkte folgen nach jeder Phase.

### Phase 4

- Die Oberfläche ist vollständig auf Deutsch. Spielstände erscheinen als kleine Screenshot-Kacheln. Ohne gespeichertes Bild erscheint ein kurzer Hinweis. Das Menü „…“ enthält Anzeigegröße, Deckkraft und Layout-Reset.
- Berichte lassen sich suchen, filtern, bearbeiten, löschen, ergänzen und einzeln oder gemeinsam als ZIP exportieren und importieren. Der Browser zeigt den gesamten Speicherverbrauch der Webseite, soweit verfügbar.
- Die lokale Übergabe erstellt geprüfte Berichtsordner im temporären Verzeichnis und kopiert den absoluten Pfad. Das MCP-Werkzeug lädt einen ausgewählten Ordner samt Kamera. Ohne lokalen Dienst steht der ZIP-Download bereit. Die Berichte bleiben erhalten.
- TypeScript, 78 fokussierte Tests in 19 Dateien sowie die Chrome-Prüfung für Übergabe und Import wurden bestanden. Die weiteren Chrome-Regressionstests sind im Abschlusslauf dokumentiert.

### Phase 5

- **Nachtesten** öffnet die alte Aufnahme eines Berichts, zeigt altes und neues Bild nebeneinander, lädt die gespeicherte Situation pausiert und speichert **Behoben**, **Weiterhin vorhanden** oder **Nicht reproduzierbar** mit Pflichtnotiz. Frühere Ergebnisse bleiben mit Datum, Version und Notiz abrufbar.
- Unsichere Wiederherstellung wird verhindert: geänderter Weltinhalt, anderes Snapshot-Format, unbekannte oder fehlende Build-ID, für den Datenschutz entfernte Laufzeitzustände, fehlende Simulationsschrittweite und abweichende Asset-Bytes blockieren das Laden. Eine andere Build-ID oder Welt-ID verlangt eine bewusste Bestätigung. Der Grund steht direkt an der Aufnahme.
- Originaldaten bleiben unverändert. Nachtest-Ergebnisse liegen als eigene, unveränderliche Datensätze in der Objektablage `retests`; Asset- und Weltaufräumen berücksichtigen sie. ZIP-Export und lokale Übergabe schreiben sie unter `retests/00N/`, der Import prüft ihre Zuordnung zum Original.
- Geprüft: TypeScript, 95 fokussierte Tests in 21 Dateien (dreimal wiederholt ohne Fehlschlag) und der Chrome-Test `e2e/game-tester-retest.spec.ts`. Er lädt eine kompatible Aufnahme, nimmt ein abweichendes neues Bild auf, speichert das Ergebnis, prüft es nach einem Reload und blockiert danach eine inhaltlich geänderte Welt. Zusätzlich bestanden die vorhandenen Spieltester-Chrome-Tests für Overlay, Übergabe, Bericht und Fahrzeug-Restore (sechs Tests).
- Grenze: Das Speichern eines Ergebnisses ändert den Berichtsstatus nicht automatisch. „Bereit zum Nachtesten“ und „Erledigt“ werden im Bericht gesetzt.

### Phase 6

- Ringpuffer gemessen und verworfen. Ein voller Puffer kostet für 10 bis 30 Sekunden 60 bis 452 MiB und 140 bis 349 ms Aufnahme-CPU je Sekunde, und ein Replay weicht nach einem Tick bereits 0,15 bis 0,20 m vom Referenzlauf ab, weil Character-Controller- und Kontaktzustand nicht im Snapshot liegen. Details und Zahlen stehen in `research-game-tester-replay-buffer.md`, der Messaufbau in `tools/game-tester-replay-probe.ts`.
- Empfehlung umgesetzt statt Ringpuffer: **Pause**, **Schritt** und **Zeitlupe**. Ein Schritt kostet rund 5 ms und ist exakt, weil er über denselben Akkumulator wie das Spiel läuft; 1x und kein Schritt lassen den Frame-Loop unverändert.
- Geprüft: 53 fokussierte Testdateien mit 520 Tests bestanden, TypeScript sauber. Zusätzlich belastbar: `self_hunt_rebuild` ist über 35 s bit-identisch, `hunt_repair2` nicht (Wanduhrzeit in 24 Custom-Stages) — dort ist jedes Replay ohne Virtualisierung wertlos.
- Offen aus Phase 6: freie Kamera, Entity-Auswahl und Bildmarkierungen. Ein reduzierter Ringpuffer für Diagnose bleibt eine Option, braucht aber einen sichtbaren Genauigkeitshinweis und eine vorher gemessene Determinismus-Baseline.

### Erweiterung: Berichte im Projektordner

- Berichte liegen jetzt unter `<cwd>/test-results/game-tester-reports` (überschreibbar mit `RENN_GAME_TESTER_REPORT_DIR`) statt im temporären Verzeichnis. Die Wurzel wird bei Bedarf mit Modus `0o700` angelegt; ein Symlink, ein fremder Eigentümer oder ein für andere beschreibbares Verzeichnis wird abgelehnt.
- Der Ordner je Bericht heißt nach der Berichts-ID (bereinigter Name plus 12 Hex-Zeichen aus SHA-256). Erneutes Spiegeln schreibt denselben Ordner; bei identischen Datei-Prüfsummen antwortet der Dienst mit `unchanged: true` und schreibt nichts. Nach jeder Spiegelung entstehen `index.md` (Tabelle aller Berichte) und einmalig `WORKFLOW.md` (Ablauf für Agenten). Beide Dateien und der Ordner bleiben über `test-results/` aus dem Repository.
- Agenten melden eine Behebung über `result.json` im Berichtsordner (`readyForRetest` oder `resolved`, Notiz höchstens 2000 Zeichen, Commit höchstens 80 Zeichen). **Ergebnisse einlesen** holt sie über `GET` auf derselben Dev-Route zurück, setzt `status`, `agentNote` und `agentResultAt` und stuft einen erledigten Bericht nie zurück. **Alle offenen spiegeln** überträgt alle nicht erledigten Berichte mit Fortschritt und Fehlerliste je Bericht.
- Der Lader toleriert genau eine zusätzliche Datei (`result.json`) im Berichtsordner und lehnt jede andere zusätzliche Datei sowie Links weiterhin ab. Eine vorhandene `result.json` überlebt eine erneute Spiegelung mit geändertem Berichtsinhalt.
- Geprüft: `npx vitest run src/agent src/gameTester src/components/gameTester` besteht mit 38 Dateien und 176 Tests, `npm run typecheck` und `npm run build` sind sauber, und zwei `curl`-Aufrufe desselben Berichts gegen den Dev-Server auf `:5173` liefern einmal `unchanged: false` und einmal `unchanged: true` bei unverändert einem Ordner. Die bestehende Übergabe-Spec in `e2e/game-tester-report-handoff.spec.ts` prüfte noch den Temp-Pfad und den alten Ordnernamen; sie ist auf den Projektordner und den neuen Namen umgestellt, prüft zusätzlich `index.md` und läuft grün.

### Erweiterung: Edit-Modus

- Der Spieltester steht jetzt auch im **Builder** bereit: Overlay mit Tastenkürzeln, Deckkraft, Minimierung und Layout-Cookie wie in Play, dazu Problem melden, Berichte, Spielstände, Kamera wiederherstellen, Schritt, Zeitlupe und Nachtesten.
- Play und Builder teilen eine Sitzung in `src/components/gameTester/useGameTesterSession.ts`; die Oberfläche liegt in `src/components/gameTester/GameTesterControls.tsx`. Play hat dadurch rund 130 Zeilen eigene Verdrahtung verloren.
- Laden im Editor ersetzt das Dokument, deshalb fragt ein Dialog vorher nach, die vorherige Fassung bleibt über Rückgängig erreichbar, und die Simulation ist danach pausiert. „Pausiert“ ist im Editor das vorhandene **Spiel einfrieren**.
- Geprüft: 58 Dateien mit 546 Tests, TypeScript und Build sauber; `e2e/game-tester-edit-mode.spec.ts` prüft in Chrome Speichern, Bestätigen, Laden, Abbrechen und Schritt. Die Play-Specs für Overlay, Inaktivität, Spielstand und Nachtest bleiben grün.
- Grenzen: Laden markiert das Projekt als geändert und legt einen Rückgängig-Schritt an. Werkzeug- und Undo-Abläufe bei geöffnetem Tester sind nur durch die bestehenden Builder-Suiten abgedeckt, nicht im Browser durchgespielt.
