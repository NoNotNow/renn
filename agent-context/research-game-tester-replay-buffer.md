# Ringpuffer und Replay: gemessene Kosten und Genauigkeit (Phase 6)

## Frage

Phase 6 sieht optional einen Ringpuffer von 10–30 s mit periodischen Checkpoints und spielbezogenen Eingaben vor. Gemessen statt geschätzt werden: serialisierte Größe, Aufnahme- und Restore-Zeit, Replay-Drift, Speicherbedarf und die für ein Replay nötigen Zustände — mit dem vorhandenen Headless-Tester (`src/gameTester/headless/gameTesterHeadless.ts`, `src/gameTester/snapshot.ts`) auf echten ausgelieferten Welten.

## Messaufbau

```bash
npx tsx tools/game-tester-replay-probe.ts                        # Welt A, dt = 1/60
REPLAY_PROBE_SCRIPTS=0 npx tsx tools/game-tester-replay-probe.ts # Welt A ohne Script-Runtime
REPLAY_PROBE_WORLD=public/exampleWorlds/hunt_repair2/world.json REPLAY_PROBE_CONTROLLED=car \
  REPLAY_PROBE_TICKS=900 REPLAY_PROBE_CHECKPOINTS=300,600 npx tsx tools/game-tester-replay-probe.ts
node --expose-gc --import tsx tools/game-tester-replay-probe.ts   # zusätzlich Heap-Zahlen
```

- **Welt A** `self_hunt_rebuild`: 5749 Entities (2 dynamisch, 4 kinematisch, 10 mit Scripts), Referenzlauf 2100 Ticks (35 s), Checkpoints bei Tick 300/900/1500. **Welt C** `hunt_repair2`: 660 Entities (607 dynamisch, 13 Scripts, 24 Custom-Stages mit `Date.now()`), 900 Ticks (15 s), Checkpoints bei Tick 300/600.
- Eingaben: deterministisches `inputAt(stepIndex)` (W/A/D/Shift, 240-Tick-Periode); Referenz- und Restore-Lauf erhalten bei gleichem `stepIndex` dieselbe Eingabe — nur so ist Drift überhaupt messbar.
- **Determinismus-Baseline**: zweiter, unabhängiger Host, gleiches Input-Script, **kein** Restore. Was dort abweicht, ist Welt-Nichtdeterminismus und damit die Untergrenze jedes Replays.
- Posen werden aus den Rapier-Bodies gelesen: `LogicVerificationHost.snapshot()` liefert für 5743 von 5749 Entities `[0,0,0]` (Render-Pose nie zurückgeschrieben) und ist für Driftmessungen unbrauchbar.
- Umgebung: Apple M5, 32 GiB, Node v25.5.0, tsx v4.21.0; jeder Lauf startet aus dem ausgelieferten Dokument.

## Gemessene Werte

### Größe und Kosten je Checkpoint

| Größe | Welt A | Welt C |
|---|---|---|
| Entities im Snapshot / davon bewegt | 5749 / 5 | 660 / 515 (in 15 s) |
| Snapshot JSON | **1 580 239 B (1543 KiB)**, 274,9 B/Entity | **240 784 B (235 KiB)**, 364,8 B/Entity |
| davon Entities / Transformer / Scripts | 1 572 051 / 5 708 / 1 090 B | 220 169 / 17 497 / 327 B |
| nur dynamische + kinematische Körper | **9 677 B (9 KiB)**, Faktor 163 kleiner | 227 231 B, Faktor 1 |
| Aufnahme (`captureGameTesterHeadless`) | **34,9 ms** (30–46) | **5,0–5,6 ms** |
| `JSON.stringify` / Posen-Lesen / Schritt | 2,7 / 3,5 / 5,1 ms (Einzelwerte 2,0–7,8) | 0,4 / 0,3 / 4,2–5,1 ms |
| frischer Host (`LogicVerificationHost.create`) | **202 ms** (160–291) | 40–42 ms |
| Restore inkl. Host-Neubau | **220 / 239 / 253 ms** (mean 237) | **38 / 40 ms** (mean 39) |

### Drift gegen den Referenzlauf (Welt A)

`Sofort` = direkt nach Restore ohne Schritt; `max`/`mean` über alle bewegten Entities und Ticks.

| Checkpoint (Alter) | Sofort | +1 Tick | +60 | +300 | +1800 | max | mean | v-Fehler |
|---|---|---|---|---|---|---|---|---|
| Tick 1500 (10 s) | 0 | 0,20 m | 0,187 m | 0,054 m | – | 0,227 m | 0,024 m | 0,018 m/s |
| Tick 900 (20 s) | 0 | 0,151 m | 0,151 m | 0,151 m | – | 1,81 m | 0,115 m | 0,66 m/s |
| Tick 300 (30 s) | 0 | 0,20 m | 0,269 m | 0,082 m | 0,447 m | 0,454 m | 0,029 m | 0,013 m/s |

- Der gesamte Fehler liegt auf `explorer-player` (kinematischer Character-Controller); der Rest der Welt bleibt am Endtick unter **6,1e-5 m**, statische Szenerie ist bit-identisch. Das Delta nach einem Tick ist rein horizontal (`[-0,1791, -0,0001, +0,0889]`), also kein Ground-Snap.
- Fahrzeugkörper liegen nach einem Tick 0,0277 m tiefer, nach 60 Ticks wieder unter 4e-7 m (Federungs-/Kontaktzustand fehlt im Snapshot). Bei Tick 900 springt der Fehler auf 1,17 m bzw. 1,81 m, weil ein scriptgesteuertes Ereignis (Teleport/Guard-Kontakt) um Ticks anders fällt.
- Toleranzen auf Welt A: 1e-3 m und 1e-2 m sind nach **einem** Tick (0,017 s) gerissen (0,15–0,20 m Avatar-Fehler). `REPLAY_PROBE_SCRIPTS=0` liefert **identische** Driftwerte (Script-Anteil 4 statt 1090 B, 13 statt 12 Warnungen) — die Grenze ist der Controller, nicht der Scriptzustand. Baseline Welt A: **exakt 0** über 2100 Ticks (Position und Geschwindigkeit).
- Welt C reißt dieselben Schwellen nach 1 Tick (0,03–0,04 m), ist aber **selbst nicht deterministisch**: zwei Läufe ohne Restore wichen ab Tick 4 (1 mm) / 6 (1 cm) und am Ende um 457 m ab, in einem früheren Lauf erst ab Tick 159/160 bzw. 520 m. Grund ist Wanduhrzeit in Stage-Code (`entity_…_tf3` „Umlenker“: `this.expires = Date.now() + 400`; 24 solche Stages); die dort gemessene Replay-Abweichung (191–757 m über drei Läufe) ist davon nicht zu trennen.

### Speicherbedarf (Ringpuffer, Bytes × Anzahl)

| Frequenz | 10 s | 30 s |
|---|---|---|
| 4 Hz, Welt A | 40 Checkpoints = **60,3 MiB** (0,4 MiB\*) | 120 = **180,8 MiB** (1,1 MiB\*) |
| 10 Hz, Welt A | 100 = **150,7 MiB** (0,9 MiB\*) | 300 = **452,1 MiB** (2,8 MiB\*) |
| 4 Hz, Welt C | 40 = 9,2 MiB (8,7 MiB\*) | 120 = 27,6 MiB (26,0 MiB\*) |
| 10 Hz, Welt C | 100 = 23,0 MiB (21,7 MiB\*) | 300 = 68,9 MiB (65,0 MiB\*) |

\* nur dynamische/kinematische Körper. Heap der gehaltenen Objekte (`--expose-gc`) rund **1,7×** der JSON-Bytes: Welt A 104 / 313 / 261 / 781 MiB für 40 / 120 / 100 / 300 Checkpoints. Aufnahme-CPU: **140 ms je Sekunde bei 4 Hz**, **349 ms bei 10 Hz** (35 ms je Aufnahme = zwei 60-Hz-Frame-Aussetzer).

## Welche Zustände ein Replay aufzeichnen muss

Der Snapshot enthält bereits `tick`, `time`, `dt`, `input` (Tasten + Wheel), Entities (Position, Quaternion, Scale, Linear-/Winkelgeschwindigkeit, `sleeping`, `vehicleTransitionLocked`, `colliderSensor`), Transformer-Stände (Welt A: 23 Stages, 14 mit serialisierbarem Zustand), Script-Kontexte (11 Entities), Timer (1) und die aktive Avatar-ID. Zusätzlich nötig, weil heute fehlend (die Snapshot-Warnliste nennt es):

1. **Character-Controller-Zustand** (Bodenkontakt, vertikale Geschwindigkeit, Sliding) — größte Fehlerquelle: 0,15–0,20 m nach einem Tick.
2. **Kontakt-/Manifold-Caches und Ruhezustand** — 0,0277 m Vertikalversatz an Fahrzeugkörpern.
3. **Eingabe-Verlauf**, nicht nur der letzte Frame: ein Replay ab Tick K braucht alle Eingaben von K bis zum Ziel-Tick (im Messaufbau aus `inputAt(stepIndex)`).
4. **Ereignis-/Timer-Phasen** von Stages (Wachen, Greifen, Wach-Übergänge) — sonst springen Ereignisse um Ticks (gemessen: 1,17 m bzw. 1,81 m).
5. **Zufall und Wanduhrzeit**: kein Seed im Snapshot; `Date.now()`/`Math.random()` in Stage-Code machen Welt C unreproduzierbar — ohne Virtualisierung ist dort jedes Replay wertlos.

## Empfehlung

- **Voller Snapshot-Ringpuffer: nein.** 60–452 MiB und 140–349 ms Aufnahme-CPU pro Sekunde für 10–30 s sind im laufenden Spiel nicht vertretbar (zwei Frame-Aussetzer je Checkpoint).
- **Reduzierter Ringpuffer: ja, als Diagnose.** Nur dynamische/kinematische Entities, Script-Kontexte, Transformer-Stände und ein Eingabe-Log ergeben **9,7 KiB je Checkpoint** (Faktor 163): 10 s bei 4 Hz = 0,4 MiB, 30 s bei 10 Hz = 2,8 MiB. Die Grenze ist die Aufnahmezeit, nicht der Speicher. Restore (220–253 ms Welt A, 38–40 ms Welt C) läuft nur auf Anforderung und ist unkritisch; er verlangt einen frischen Host (202 ms Weltenaufbau auf Welt A).
- **Frequenz und Länge: 10 s bei 4 Hz**, ältere Checkpoints verwerfen; 30 s kosten nicht mehr Speicher, sind aber ungenauer (max 0,45 m statt 0,23 m auf Welt A).
- **Genauigkeit offen kennzeichnen.** Der Restore trifft exakt (Sofortfehler 0 m), der Replay läuft nach einem Tick 0,15–0,20 m daneben und bei Script-Ereignissen bis 1,8 m. Für „Zustand von vor 5–10 s ansehen und weiterlaufen“ genügt das, für Positionsvergleiche im Zentimeterbereich nicht.
- **Determinismus vorher prüfen.** Welt A ist über 35 s bit-identisch, Welt C ab Tick 4 nicht mehr. Der Tester sollte die Baseline selbst messen (zwei Läufe ohne Restore) und den Ringpuffer für nicht deterministische Welten als „nicht exakt reproduzierbar“ kennzeichnen oder nicht anbieten.

## Was der Tester stattdessen billiger kann

- **Pause und Tick-Schritte**: ein Schritt kostet 5,1 ms (Welt A) bzw. 4,2 ms (Welt C) — exakt, ohne Drift, ohne Speicher. **Zeitlupe** über `dt`/Akkumulator kostet wie ein normaler Frame.
- **Freie Kamera, Entity-Auswahl, Bildmarkierungen**: reine Darstellung, kein Simulationszustand — decken den Großteil der Berichtsfälle aus Phase 3/4 ab. **Screenshot + vollständiger Snapshot auf Tastendruck** (vorhanden, 35 ms bzw. 5 ms je Aufnahme) genügt für Fehlerberichte, weil Bild und Zustand am selben Tick hängen.
- Ein Ringpuffer lohnt nur, wenn der Fehler **vor** dem Tastendruck passierte — dann als reduzierte 10-s-Variante mit sichtbarem Genauigkeitshinweis.

## Grenzen der Aussage

- Headless ohne Kamera, Rendering und Browser-Eventloop: Aufnahmezeiten im Browser können durch GC und Frame-Arbeit höher liegen; Byte- und Driftzahlen sind davon unabhängig. Zwei Welten, eine Maschine (Apple M5): Welt A szenrielastig (5749 Entities, 5 bewegt), Welt C fahrzeuglastig (607 dynamisch); belastbarster Übertragungswert sind 275–365 B je Entity.
- Gemessen wurden Positionen und Geschwindigkeiten, nicht Rotationen, Inventar oder Missionszustand.
