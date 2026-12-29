# Game Tester

Der optionale Spieltester öffnet sich in **Play** und im **Builder** (Edit-Modus) über **Spieltester**, **Alt+Shift+T** oder **Alt+Shift+R**. Er startet geschlossen. Das Schließen lässt das Spiel weiterlaufen. Bei aktivem Pointer Lock gibt das Öffnen die Maus frei. Im Vollbild bleibt das Fenster im Spiel sichtbar.

Beide Seiten teilen sich eine Sitzung (`src/components/gameTester/useGameTesterSession.ts`), daher gelten Aufnahmen, Spielstände, Berichte und Layout in Play und im Editor gleichermaßen. Die Oberfläche liegt in `src/components/gameTester/GameTesterControls.tsx`.

## Oberfläche und Runtime

Das Fenster verwendet `WorkspaceFloatingDrawer` mit optionaler Eingabeisolation und Begrenzung auf den Spielbereich. Position, Größe, Anzeigegröße, Deckkraft und Minimierung liegen in einem kleinen Cookie (`rennGameTesterLayout`). Das Menü **…** enthält Anzeigeeinstellungen und **Layout zurücksetzen**. Bei deaktivierten Cookies funktioniert das Fenster bis zum nächsten Laden weiter.

Eingaben im Fenster erreichen die Spielsteuerung nicht. Beim Fokuswechsel werden gehaltene Tasten und Interaktionen freigegeben. Außerhalb des Fensters bleibt die normale Steuerung erhalten.

## Simulation anhalten und verlangsamen

**Schritt** führt bei pausiertem Spiel genau einen festen Simulationsschritt aus, wiederholt einen je Klick. Der Schritt läuft über denselben Akkumulator wie das Spiel, daher bleibt der Rest einer Teilstep-Zeit erhalten und das Fortsetzen springt nicht. Während eines laufenden Restores ist der Schritt gesperrt.

**Zeitlupe** bietet 1x, 0,5x, 0,25x und 0,1x und skaliert nur die simulierte Zeit pro echter Sekunde; die Welt behält ihre feste Schrittweite. Beim Schließen des Testers fällt sie auf 1x zurück. Mit 1x und ohne angeforderten Schritt rechnet der Frame-Loop exakt wie ohne Tester.

## Schnittstellen beim Start von Phase 1

| Bereich | Schnittstelle und Grenze |
| --- | --- |
| Runtime | `SceneViewHandle.getAllPoses()` liefert Position, Rotation und Skalierung. Die Session enthält weitere Zustände, die damit noch nicht vollständig erfasst werden. |
| Kamera | `SceneViewHandle.getCameraPose()` liefert Position, Blickrichtung, FOV und Seitenverhältnis. Für vollständige Wiederherstellung sind zusätzliche Daten und ein Restore-Pfad nötig. |
| Rendering | `SceneRenderer` stellt das Canvas bereit. Ein verlässlicher Screenshot benötigt eine Aufnahme am Renderzeitpunkt. |
| Speicherung | `defaultPersistence` verwendet IndexedDB für Projekte und Spielsitzungen. Tester-Daten benötigen eigene Datensätze. |
| Agenten | Die lokale Dev-Brücke kann Beispielwelten exportieren. Sie unterstützt noch keinen allgemeinen Berichtexport. |

Die folgenden Abschnitte beschreiben die inzwischen ergänzten Schnittstellen. Die Headless-Prüfung lädt vor jedem Vergleich eine frische Welt aus ihren Dokumentposen. Siehe `.cursor/rules/agent-headless-defined-start.mdc`.

## Abnahme Phase 1

Layout, Fokus und Tastenkürzel sind durch fokussierte Vitest-Tests abgesichert. In Chrome wurden Öffnen, Verschieben, Minimieren, Transparenz, Reset, Ausblenden, Reload und Fensteränderung sowie das Öffnen in `self_hunt_rebuild` geprüft. Der Chrome-Test liegt in `e2e/game-tester-overlay.spec.ts` und prüft zusätzlich, dass bei geschlossenem Tester keine Spieleingaben verloren gehen.

Deckkraft, Anzeigegröße und Layout-Reset erscheinen erst nach Öffnen des Menüs „…“. Die Resize-Griffe sind 24 px groß, ragen aber über das Fenster hinaus und werden dort beschnitten; nutzbar bleibt die innere Hälfte (rund 12 px) je Griffkante.

## Spielstände

Unter **Spieltester → Spielstände** stehen schnelles Speichern und Laden sowie benannte Spielstände bereit. Kleine Kacheln zeigen die gespeicherten Screenshots. Fehlt ein Bild, erscheint ein entsprechender Hinweis. Die Auswahl bietet Umbenennen, Favoriten und Löschen. **Pausiert laden** hält die Simulation an. **Spiel fortsetzen** setzt sie fort. Bei abweichendem Weltinhalt oder Build erscheint vor dem Laden eine Bestätigung. Dabei wird die gespeicherte Ausgangswelt auf dem aktuellen Build geladen. Eine exakte Reproduktion ist bei Abweichungen nicht zugesichert.

Die getrennte IndexedDB `renn-game-tester-saves` enthält Metadaten, Snapshots, Vorschauen und gemeinsam genutzte Assets. Assets werden anhand ihres SHA-256-Inhalts geteilt und nach dem Löschen der letzten Referenz entfernt. Das erste Speichern großer Welten benötigt Zeit und freien Browser-Speicher. SHA-256 erfordert HTTPS oder localhost.

## Snapshot-Vertrag, Version 1

Der Vertrag liegt in `src/gameTester/snapshot.ts`. Ein Spielstand enthält die unveränderte Ausgangswelt und ihre referenzierten Assets getrennt vom Snapshot. Der Snapshot enthält Welt-ID, Inhaltsfingerabdruck, Build-ID, Aufnahmezeit, Tick, Simulationszeit, Eingaben, Entity-Positionen, Quaternionen, Skalierung und Geschwindigkeiten. Avatar, Fahrzeugübergänge, Skript-Kontexte, Timer, HUD-Werte und serialisierbarer Zustand eigener Transformer werden erfasst. Kamera und Diagnose sind eigene Felder.

Die Welt-ID stammt nach Möglichkeit aus dem Projekt oder der Beispielwelt. Ohne ID dient der Inhaltsfingerabdruck als Kennung. Der Weltfingerabdruck ist ein deterministischer FNV-1a-32-Hash des kanonisch sortierten JSON-Dokuments. Er umfasst keine separat gespeicherten Binärdaten. Die Asset-Inhalte selbst werden beim Speichern per SHA-256 adressiert.

Beim Laden wird die Ausgangswelt neu initialisiert. Spawn-Hooks werden für den Restore ausgelassen, damit bereits gespeicherte Effekte nicht doppelt auftreten. Erst nach Initialisierung der Physik und Transformer werden Zustände angewendet und geprüft. Ein fehlgeschlagener Restore lädt die Ausgangswelt erneut pausiert. Gehaltene Hardwaretasten werden im Browser beim Restore freigegeben.

Die numerische Prüfung verwendet eine absolute Toleranz von `1e-4` je Komponente für Position, Skalierung, Quaternion und Geschwindigkeiten. Quaternionen mit umgekehrtem Vorzeichen gelten als gleich. Physikkontakte und Federungsinternas, Zufallszustand, beliebige nicht serialisierbare Skriptdaten, Kameraglättung und bestimmte eingebaute Transformer-Zustände sind noch nicht vollständig wiederherstellbar. Der Tester zeigt diese Einschränkungen an. Auch bei gleichem Build ist deshalb keine bitgenaue Fortsetzung zugesichert.

Der Headless-Adapter in `src/gameTester/headless/gameTesterHeadless.ts` nutzt denselben Vertrag und dieselbe physische Restore-Funktion. Er erstellt vor jedem Restore einen frischen `LogicVerificationHost`. Der optionale Script-Adapter stellt Kontexte, Timer, HUD-Werte und Avatarzustand wieder her. Headless besitzt keine gerenderte Kamera und keinen echten Interaktions-Tastendruck. Physikkontakte und interne Zustände einiger eingebauter Transformer bleiben eingeschränkt. Diese Grenzen werden im Ergebnis ausgewiesen.

Das authentifizierte MCP-Tool `load_game_tester_snapshot` akzeptiert `world` und `snapshot` sowie optional `dt`, `assets` mit Base64-Daten oder eine erlaubte `assetSource`. Fehlende oder nicht verifizierte Assets erzeugen Warnungen. Ein fehlgeschlagener Restore erhält den bisherigen Host. Anschließend können die bestehenden Tools `step`, `run_for_sim_time` und `get_observation` verwendet werden.

## Abnahme Phase 2

Ein Chrome-Test mit Fahrzeug und Spieler aus `self_hunt_rebuild` prüfte eine Fahrt mit gedrückter W-Taste, Speichern, Seitenreload und pausiertes Laden. Die verwendete Szene enthält das tatsächliche Fahrzeug und das Begegnungsskript mit vorbereitetem Belegungszustand. Die Stadt wurde für diesen Test verkleinert. Der Test vergleicht Tick, Zeit, Avatar, Skriptzustand, Entity-Posen, Skalierung und Geschwindigkeiten. Der dauerhafte Browser-Test liegt unter `e2e/game-tester.spec.ts`.

Ein separater Lauf erreichte vor dem Speichern rund 14,49 m/s. Bei der Wiederherstellung erkannte die Prüfung zunächst eine Abweichung der kinematischen Fahrergeschwindigkeit. Der Restore stellt diese nun vor dem nächsten Physikschritt wieder her. Ein Regressionstest deckt das Verhalten von Rapier ab.

Der permanente Playwright-Test verwendet eine generische Fahrzeug-Fixture. Automatisierte Tests übertragen außerdem einen Browser-Snapshot in einen frisch initialisierten Headless-Host und vergleichen Physik, Eingaben, Skriptzustand und weitere Skriptschritte. Ein separater Test prüft die Fortsetzung eigener Transformer. Die MCP-Integration prüft Berechtigung, Restore und Erhalt des bisherigen Hosts bei Fehlern.

Die projektweite Prüfung des sauberen Stands nach Phase 1 ergab bereits 40 fehlgeschlagene, 448 bestandene und 22 übersprungene Testdateien mit 239 fehlgeschlagenen Tests. Die fokussierten Prüfungen für den Tester werden je Phase separat ausgeführt.

## Problemmeldungen

**Alt+Shift+R** oder **Spieltester → Problem melden** nimmt den aktuellen Renderdurchlauf auf. Der Editor öffnet einen lokal gespeicherten Entwurf. Art und Beschreibung genügen. Weitere Angaben stehen unter **Weitere Angaben**. Änderungen werden automatisch gespeichert. **Aufnahme hinzufügen** fügt eine unveränderliche Aufnahme hinzu. **Gespeicherte Kamera laden** stellt die Kamera ein und pausiert das Spiel, ohne die Simulation zurückzusetzen.

PNG und Snapshot entstehen im selben Renderdurchlauf. Das HTML-Overlay und HTML-HUD sind im Canvas-Bild nicht enthalten. Verfügbare HUD-Werte werden separat gespeichert. Die Kamera enthält Weltposition, Quaternion, Euler-Winkel in Grad mit Three.js-Rotationsreihenfolge, Projektion, Ziel, Modus und Viewport. Bei fehlendem Canvas-Readback bleibt der Snapshot erhalten und der fehlende Screenshot wird angezeigt.

Diagnosen enthalten nur erlaubte Spielsteuerungen, begrenzte numerische Framezeiten und strukturierte Ereignisse. Freie Zeichenketten und sensible Felder in Skript- und eigenen Transformer-Zuständen werden für Berichte gefiltert. Ein entsprechender Hinweis kennzeichnet eingeschränkte Reproduzierbarkeit. Die Ausgangswelt und ihre vom Projekt bereitgestellten Assets bleiben für die Reproduktion erhalten und können selbst vom Autor eingetragene Inhalte enthalten.

Neue Spielstände erhalten eine verkleinerte Bildvorschau. Schematische Vorschaubilder älterer Spielstände werden ausgeblendet. Technische Einschränkungen sind unter **Was fehlt beim Speichern?** aufklappbar.

## Berichte und Übergabe

Unter **Berichte** lassen sich Berichte suchen, filtern, öffnen und gemeinsam auswählen. **ZIP speichern** exportiert einzelne Berichte oder eine Auswahl. **ZIP öffnen** importiert geprüfte Archive als neue lokale Berichte. Vorhandene Berichte bleiben erhalten. Die Speicheranzeige bezieht sich auf die gesamte Webseite.

Berichte werden in den **Projektordner** gespiegelt, damit Agenten sie gesammelt und wiederholt bearbeiten können. Der lokale Vite-Server legt sie unter `<process.cwd()>/test-results/game-tester-reports` ab; `RENN_GAME_TESTER_REPORT_DIR` überschreibt das Ziel. Das Verzeichnis entsteht beim ersten Export mit Modus `0o700`. Ein symbolisch verlinktes oder fremdes Wurzelverzeichnis wird abgelehnt statt befolgt. `test-results/` ist bereits in `.gitignore` eingetragen.

**An Agent übergeben** spiegelt die ausgewählten Berichte und kopiert ihre absoluten Ordnerpfade. **Alle offenen spiegeln** überträgt jeden Bericht, dessen Stand nicht **Erledigt** ist, einzeln; die Anzeige nennt vor jedem Schritt „Bereite Bericht i von n vor …" und „Sende i von n …", also die teure Phase und nicht erst deren Ergebnis. Fehler erscheinen je Bericht, die übrigen Berichte laufen weiter. Jeder Schritt hat eine Frist (120 s Export, 60 s Übertragung) und endet in einer klaren Meldung, statt die Oberfläche einzufrieren; **Abbrechen** beendet den Lauf nach dem Bericht, der gerade läuft. Unveränderte Berichte überspringt der Client anhand eines gemerkten Fingerabdrucks (ID, Stand, Aufnahmeanzahl, Welt-Hash) und meldet sie als „übersprungen"; **Erneut senden** ignoriert die Fingerabdrücke und überträgt alles noch einmal. Der Ordnername entsteht aus der Berichts-ID plus einem kurzen SHA-256-Anhang. Ein erneutes Spiegeln desselben Berichts schreibt denselben Ordner; hält er bereits exakt diesen Inhalt, antwortet der Dienst mit `unchanged: true` und schreibt nichts neu. Auf einer statischen Webseite oder bei fehlendem Dienst wird stattdessen ein ZIP-Download angeboten. Ein kurzer Agent-Auftrag lässt sich kopieren. Browser dürfen keine beliebigen lokalen Ordner beschreiben.

Neben den Berichtsordnern schreibt der Dienst `index.md` (Tabelle aller Berichte mit Titel, Stand, Welt/Spiel, erster Aufnahme, Ordnername und vorhandenem `result.json`) und einmalig `WORKFLOW.md` mit dem Ablauf für Agenten. Innerhalb eines Berichtsordners darf ein Agent ausschließlich `result.json` hinzufügen; jede andere zusätzliche Datei lehnt der Lader ab.

**Ergebnisse einlesen** liest die `result.json`-Dateien über dieselbe Dev-Route (`GET`) zurück und setzt Stand, Hinweis und Ergebnisdatum am lokalen Bericht. Erlaubt sind nur `readyForRetest` und `resolved`, die Notiz höchstens 2000 und der Commit höchstens 80 Zeichen; fehlerhafte Dateien werden übersprungen, statt das Einlesen abzubrechen. Ein bereits **Erledigt** stehender Bericht wird nie zurückgestuft. Der Hinweis des Agenten erscheint unter dem Bericht. Diese Felder (`agentNote`, `agentResultAt`) sind gewöhnliche Berichtsmetadaten; ältere Datensätze bleiben ohne Datenbank-Versionswechsel gültig.

Eine vorhandene `result.json` bleibt erhalten, wenn derselbe Bericht mit geändertem Inhalt erneut gespiegelt wird. Die Rücklese-Route verlangt wie der Export Loopback und das Dev-Token; ein vom Browser gesendeter `Origin` muss zusätzlich same-origin sein.

Der Ordner enthält README, Bericht, Manifest mit SHA-256-Prüfsummen, Welt, Diagnose und je Aufnahme Snapshot, Kamera und sofern vorhanden PNG sowie optional HUD-Daten. **Asset-Bytes werden standardmäßig nicht mitgeschickt**: Das Manifest nennt sie mit `included: false`, Prüfsumme und Pfad, und `assets.json` führt sie mit Quelle (etwa `example:self_hunt_rebuild`) auf; der Agent nimmt sie aus der Weltquelle. Nur `includeAssets: true` bettet die Bytes wie früher ein. Ein Bericht der Beispielwelt `self_hunt_rebuild` misst so 0,33 MB statt rund 412 MB und entsteht in gut 100 ms; der Lader warnt bei fehlenden Assets, statt den Bericht abzulehnen. Weitere Weltversionen werden separat abgelegt, mitgeschickte Assets unter `assets/`. Das Manifest ordnet die Dateien eindeutig zu. Export und Löschen von Spielständen verändern die Berichtsdaten nicht.

## Nachtesten

**Spieltester → Bericht → Nachtesten** öffnet die alten Aufnahmen eines Berichts. Alte und aktuelle Spielversion stehen untereinander, altes und neues Bild nebeneinander. **Alte Situation laden** stellt die Aufnahme pausiert wieder her. **Neues Bild aufnehmen** erzeugt eine eigene Aufnahme. **Ergebnis speichern** verlangt Behoben, Weiterhin vorhanden oder Nicht reproduzierbar sowie eine Notiz. Frühere Ergebnisse bleiben mit Datum, Version und Notiz stehen und lassen sich über **Bilder ansehen** erneut im Vergleich zeigen.

Die Liste zeigt Hinweise aus `checkGameTesterRetestIdentity` anhand der Metadaten an. Seit der Freigabe welt- und buildübergreifender Ladeversuche bleibt **Alte Situation laden** für jede ausgewählte Aufnahme verfügbar. Der Versuch wendet den Snapshot auf die aktuelle Welt und deren Assets an. Die Wiederherstellung kann bei einem ungültigen Laufzeitzustand fehlschlagen. `verifyGameTesterRetestCompatibility` bietet weiterhin eine separate vollständige Prüfung von Weltinhalt, Objektliste, Simulationsschrittweite und Asset-Prüfsummen. Der Ladeweg ruft sie derzeit nicht auf. Nach einem erfolgreichen Laden gehören neue Aufnahmen zur jeweiligen Wiederherstellungsgeneration und werden bei einem weiteren Laden oder Weltwechsel verworfen.

Nachtest-Ergebnisse liegen als eigene, unveränderliche Datensätze in der Objektablage `retests` der Datenbank `renn-game-tester-reports`, jeweils mit eigenem Screenshot, Snapshot, Kamera und Diagnose. Sie ändern weder die Originalaufnahmen noch den Bericht. Beim ZIP-Export und bei der Übergabe stehen sie unter `retests/00N/`; das Manifest ordnet sie über `originalCaptureId` zu, und der Import prüft diese Zuordnung. Das Aufräumen gelöschter Berichte und Spielstände berücksichtigt geteilte Welten und Assets der Nachtest-Ergebnisse. Der Berichtsstatus bleibt unverändert und wird im Bericht gesetzt.

## Edit-Modus

Im Builder läuft der Tester in derselben Sitzung wie in Play. Sein „pausiert“ ist der Editor-Zustand **Spiel einfrieren**, **Schritt** und **Zeitlupe** wirken auf dieselbe Simulation, und **Problem melden** nimmt den Editor-Canvas mit Snapshot auf. Bei geschlossenem Tester bleibt die Verkabelung des Editors unverändert: gleiche Physik- und Skriptfreigabe, gleiche Kamera, kein zusätzliches DOM außer der Startschaltfläche.

**Spielstand laden** und **Nachtesten** ersetzen im Editor das Dokument. Deshalb fragt ein Dialog vorher nach; **Abbrechen** lässt Welt und Laufzeit unverändert. Nach der Bestätigung wandert die vorherige Fassung in die Rückgängig-Historie, die Szene wird aus der gespeicherten Ausgangswelt neu aufgebaut und der Snapshot darauf angewendet, danach ist die Simulation pausiert. Auswahl und Kameraziel werden auf die neue Welt abgeglichen. Die Welt-ID entspricht der des Play-Sitzungspfads (`project:<id>`, `example:<id>`, sonst der Inhaltshash), damit Spielstände zwischen Editor und Play zusammenpassen.

Grenze: Ein geladener Nachtest markiert das Projekt als geändert und legt einen Rückgängig-Schritt an, auch wenn der Inhalt gleich bleibt — der Neuaufbau braucht beides.
