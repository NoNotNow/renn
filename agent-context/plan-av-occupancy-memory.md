# Plan — Flächengedächtnis (tri-state Occupancy + Regionen) für den AV-Stack

Status: **umgesetzt (T1–T5)** — Grid in `av-perception.js`, Regionen + Router in `av-route-memory.js`.
Siehe „Was gelandet ist" am Ende für die Abweichungen zum ursprünglichen Entwurf.
Ersetzt schrittweise das reine Wegegedächtnis aus [feature-av-route-memory.md](./feature-av-route-memory.md).

## Problem

`av-route-memory` speichert heute ein Beweisprotokoll: gefahrene Spuren (Kanten) plus Öffnungen aus einem
12-Strahlen-Survey. Das beantwortet „wo bin ich durchgekommen", nicht „was weiß ich über die Fläche". Konsequenzen:

- In der Visualisierung ist nur der Weg zu sehen — keine Fläche, kein Unbekanntes.
- Freie Fläche entsteht heute nur als Nebenprodukt beim Löschen alter Gedächtniszellen (`av-perception.js`,
  `hullClear`-Schleife); sie wird nie gespeichert. `av.smap` enthält ausschließlich **belegte** Zellen (statische Körper).
- Sackgassen und Räume werden nicht erkannt, sondern nachträglich über Pocket-Tiefe/Reversals behandelt.

## Entscheidungen (getroffen)

1. **Struktur: Hybrid.** Ein tri-state Zellgitter trägt die Evidenz, ein Graph aus freien Regionen + Öffnungen ist die
   Routing- und Denkebene.
2. **Evidenzquelle: Wahrnehmung.** `av-perception` läuft die Strahlen ohnehin ab und veröffentlicht das Gitter. Die
   Memory-Stage strahlt nicht selbst.
3. **Unbekannt: nur als Vorstoß.** Unbekannte Zellen kosten ein Vielfaches (`memUnknownCost`, Start 4×) und werden nur
   benutzt, wenn kein bekannter Weg existiert; die Auswahl folgt der Frontiere mit dem besten Verhältnis aus
   Erkenntnisgewinn und Restdistanz zum Ziel.

## Datenmodell

### Ebene 1 — Gitter (Evidenz)

| Feld | Wert |
|---|---|
| Zellgröße | 0,5 m (feiner als `av.smap` mit 1 m, weil Fahrbahnbreite und Türbreiten unterschieden werden müssen) |
| Zellzustand | 0 = unbekannt, 1 = frei (gesehen), 2 = frei (gefahren), 3 = belegt |
| Belegt-Evidenz | Strahltreffer auf statischen Körper → dauerhaft; dynamische Körper → TTL 15 s (wie heutiges `memoryTtl`) |
| Frei-Evidenz | alle Zellen, die ein Strahl auf dem Weg zum Treffer quert, mit Fahrzeugbreite als Querschnitt; Trefferweite ohne Treffer bis `rayLen` |
| Fahrspur | gefahrene Fahrzeugbreite wird als Zustand 2 (stärkere Evidenz) gesetzt |
| Grenzen | Tile-Hash wie heute; Eviction nach Region und Alter, Gesamtdeckel 8 MiB pro Auto |

Veröffentlicht wird per Referenz mit Versionszähler, analog zu `av.smap { list, ver }`:
`av.map = { ver, w, h, cell, origin, bits }` — Lesevertrag „read-only für Consumer".

### Ebene 2 — Regionen (Denken)

- Connected Components über alle freien Zellen (Union-Find je Tile) → **Region** mit Fläche, Bounding-Box, Zellzahl.
- **Öffnung** = freier Querschnitt zwischen zwei Regionen, schmaler als `openMaxWidth` (Start 6 m). Jede Öffnung trägt
  Breite und Richtung; das ist die Kante im Regionsgraphen.
- **Frontiere** = Grenze von frei zu unbekannt, als Linienzug je Region. Bewertung: Erkenntnisgewinn (Frontierlänge ×
  erwartete Sichtweite) ÷ (Fahrdistanz vom Auto + Restdistanz zum Ziel).
- **Sackgasse** = Region mit genau einer Öffnung → Zuschlag schon beim Anfahren, nicht erst beim Herausfahren.

## Routing

Kosten pro Zellschritt: Länge × Zellkosten (`frei gefahren` 1,0 · `frei gesehen` 1,0 + `memSeenPenalty` ·
`belegt` ∞ · `unbekannt` `memUnknownCost`) + Wendekosten wie heute (`memTurnPenalty`).

- Bekannter Weg vorhanden → kürzeste bekannte Strecke gewinnt automatisch (Unbekannt ist teurer).
- Kein bekannter Weg → Vorstoß zur bestbewerteten Frontiere; dabei wird der Weg durch Unbekanntes bevorzugt, der die
  Restdistanz zum Ziel verkürzt (Frontier-Exploration).
- `av.carrot`-Vertrag bleibt unverändert: ein Wegpunkt, nur wenn der Route-Planer auf bekanntem Grund keinen Plan hat
  (`feature-av-route-memory.md`, Abschnitt Aktivierungsvertrag). Die Stage fährt nie selbst.

## Schnittstellen (Seam)

```
av-perception   → observiert Strahlen → Gitter (tri-state) → av.map {ver, ...}
av-route-memory → liest av.map       → Regionen/Öffnungen/Frontiere → Dijkstra/A* → av.carrot, av.mem
```

Das Gitter- und Regionsmodul ist **rein** (keine `api.*`-Aufrufe, kein Blackboard) und wird mit Strahlen-Fixtures
getestet; die Stage bleibt Adapter. Damit ist die Kernlogik ohne Simulation prüfbar — wie die heutige Lernmechanik.

## Inkremente (jedes einzeln abnehmbar)

1. **Gitter**: tri-state Zellen, Strahlmarkierung mit DDA, Tile-Eviction, 8-MiB-Deckel. Abnahme: Strahl-Fixture erzeugt
   erwartete frei/belegt-Muster; Speicher bleibt unter dem Deckel; `memory: false` bit-identisch.
2. **Evidenz in der Wahrnehmung**: `av.map` veröffentlichen, Freiflachen aus vorhandenen Strahlen mitnehmen. Abnahme:
   bestehende Szenariensuiten unverändert grün (sie lesen `av.map` nicht), Watch-Row zeigt Zellzahlen; Visualisierung
   grün frei / grau unbekannt / rot belegt.
3. **Regionen + Öffnungen + Sackgassen** aus dem Gitter. Abnahme: Labyrinth-Fixture (zwei Gänge, Tür) ergibt zwei
   Regionen mit einer Öffnung; eine Sackgasse wird als Region mit einer Öffnung erkannt.
4. **Router** mit Zellkosten und Frontier-Vorstoß; `av.carrot`-Aktivierung unverändert. Abnahme: im bekannten Labyrinth
   dieselbe Route wie heute; im unbekannten Labyrinth ein Vorstoß zur richtigen Frontiere; kein Wegpunkt durch belegte
   Zellen (Wandtest).
5. **Abnahme-Vergleich**: dasselbe Labyrinth mit/ohne Flächengedächtnis, Welt vor jedem Lauf neu geladen
   (`.cursor/rules/agent-headless-defined-start.mdc`): Wegstrecke, Reversals, Zeit bis zum Ausgang.

## Was vom heutigen Modul bleibt

- `av.carrot`-Aktivierungsgates (kein Plan / `reached === false` / `goalBad` / off-map) — unverändert.
- Gefahrene Korridore als **stärkere** Evidenz (Zustand 2) statt als eigener Graph.
- Wendekosten, Seen-Penalty, Limits/Eviction, `av.mem`-Watch-Row und die Visualisierungsfarben (cyan Route zusätzlich
  zu Flächenfarben).

## Risiken / offene Punkte

- **Speicher**: 0,5 m kostet viermal so viele Zellen wie 1 m. Tile-Eviction und der 8-MiB-Deckel sind die Bremse; zu
  prüfen ist, ob Regionen statt Zellen den Großteil der Laufzeit tragen können.
- **CPU**: DDA über alle Strahlen pro Tick — die `hullClear`-Schleife macht das heute schon, es kommt nur das Schreiben
  des freien Zellzustands hinzu.
- **Stale Frei-Evidenz**: dynamische Körper können frei Gewordenes wieder belegen. Route-Planer prüft weiterhin hart
  gegen aktuelle Belegung; der Vorstoß darf nur so weit gehen, wie AEB/Local-Planer ihn tragen.
- **Ehrliche Grenze**: ein Vorstoß durch Unbekanntes kann in eine Sackgasse führen — genau deshalb die
  Sackgassen-Erkennung aus Regionen vor dem Einfahren, nicht erst danach.

## Tickets für den AFK-Run

Run-Tracker: `test-results/av-occupancy-memory/STATUS.md`. Reihenfolge ist bindend; jedes Ticket ist einzeln committet
und deployed.

### T1 — tri-state Gitter in der Wahrnehmung

Dateien: `public/global/transformers/av-stack/av-perception.js`, `src/test/scenarios/av-occupancy-map.test.ts` (neu).
Inhalt: Zellzustände 0 unbekannt / 1 frei-gesehen / 2 frei-gefahren / 3 belegt; DDA-Markierung `frei` entlang jedes
vorhandenen Strahls bis zur Trefferweite, Trefferzelle `belegt` (statisch dauerhaft, dynamisch mit `memoryTtl`);
Tile-Hash, Speicherzählung, Eviction unter dem Deckel; gefahrene Fahrzeugbreite als Zustand 2.
Abnahme: Strahl-Fixtures ergeben erwartete Muster; Deckel greift; ohne `staticMap`/`memory` bleibt das Verhalten der
Stage unverändert (gleiche Blackboard-Ausgaben wie vorher); `npm run av:quick` grün.

### T2 — `av.map` veröffentlichen und zeichnen

Dateien: `av-perception.js` (Publish), `av-route-memory.js` (Debug-Zeichnung, `memDebugDraw`).
Inhalt: `av.map = { ver, cell, w, h, ox, oz, bits }` als Referenz plus Versionszähler (Konvention wie `av.smap`);
Zeichnung grün frei / grau unbekannt / rot belegt mit Draw-Deckel pro Frame.
Abnahme: Watch-Row zeigt Zellzahlen; Zeichnung erscheint nur im Visualize-Modus; Suiten unverändert grün (niemand liest
`av.map` außer der Memory-Stage).

### T3 — Regionen, Öffnungen, Sackgassen

Datei: `av-route-memory.js` (reine Funktionen, per `new Function` testbar), Tests in `av-occupancy-map.test.ts`.
Inhalt: Connected Components über freie Zellen → Region (Fläche, BBox, Zellzahl); Öffnungen als schmale freie
Querschnitte zwischen Regionen mit Breite und Richtung; Frontiere als Grenze frei/unbekannt je Region; Sackgasse =
Region mit einer Öffnung.
Abnahme: Labyrinth-Fixture (zwei Gänge, Tür) ergibt zwei Regionen mit genau einer Öffnung; eine Sackgasse wird als
solche erkannt.

### T4 — Router mit Zellkosten und Frontier-Vorstoß

Datei: `av-route-memory.js`.
Inhalt: A*/Dijkstra über Zellen mit Zellkosten (gefahren 1,0 · gesehen 1 + `memSeenPenalty` · belegt ∞ · unbekannt
`memUnknownCost`, Start 4) + Wendekosten; bekannte Strecke gewinnt automatisch; ohne bekannten Weg Vorstoß zur
bestbewerteten Frontiere; `av.carrot`-Aktivierungsgates unverändert.
Abnahme: im bekannten Labyrinth Route wie bisher; im unbekannten Labyrinth Vorstoß zur richtigen Frontiere; kein
Wegpunkt durch belegte Zellen; Route-Memory-Unit/Acceptance-Tests angepasst und grün.

### T5 — Abnahme-Vergleich

Datei: `src/test/scenarios/av-route-memory.integration.test.ts`.
Inhalt: dasselbe Labyrinth mit und ohne Flächengedächtnis, Welt je Lauf frisch (defined start): Wegstrecke, Reversals,
Zeit bis zum Ausgang.
Abnahme: dokumentierte Zahlen im Testkommentar, mit Gedächtnis nicht schlechter als ohne.

## Was gelandet ist (und wo es vom Entwurf abweicht)

Umgesetzt wie entschieden: tri-state Gitter (0 unbekannt / 1 frei gesehen / 2 frei gefahren / 3 statisch belegt /
4 dynamisch belegt) mit Vorrangregeln, Evidenz aus den **vorhandenen** Strahlen (kein zusätzlicher Raycast), 0,5 m
Zellen, Tile-Eviction unter `occCells` (600k ≈ 0,6 MB/Auto), Publikation als `av.map { ver, cell, tile, tiles, cells,
free, driven, occ, dyn, bytes }`, Router mit Zellkosten und Unbekannt-Zuschlag, Regionen aus der Freifläche.

Bewusste Abweichungen:

1. **Frontier-Auswahl ohne Erkenntnisgewinn-Score.** Statt „Frontierlänge × erwartete Sichtweite ÷ Distanz" macht der
   A* selbst die Arbeit: Unbekanntes kostet `memUnknownCost` (4), das Ziel in unbekanntem Raum wird über die
   **beste erreichbare Annäherung** angesteuert (`reached: false`, `frontier: true`). Ein Regelwerk statt zwei.
2. **Öffnungen sind implizit.** Sie werden nicht als Türobjekte materialisiert, sondern als schmale Freifläche
   (schmaler als 2 × `memOpenHalf`) zwischen zwei Kernen. Für Routing und Sackgassen reicht das; eine explizite
   Türliste wäre der nächste Verfeinerungsschritt.
3. **Sackgasse = Fläche mit höchstens einem Nachbarn.** Damit gilt auch ein Raum mit einer einzigen Tür als Sackgasse —
   was der Fahrpraxis entspricht (hineinfahren heißt zurückfahren), aber nicht der umgangssprachlichen Bedeutung.
   Der Zuschlag greift nur, wenn das Ziel nicht in dieser Fläche liegt.
4. **Der Spurgraph bleibt.** Ohne veröffentlichtes `av.map` (oder mit `memGrid: false`) routet die Stage weiter auf
   den gefahrenen Kanten. Das hält die alten Abnahmetests gültig und erlaubt einen A/B-Vergleich pro Welt.
5. **Flächenevidenz ist an die Wahrnehmung gekoppelt.** `occGrid: false` schaltet sie ab; dann gibt es kein `av.map`
   und die Memory-Stage fällt auf den Spurgraphen zurück.

Noch offen (bewusst nicht in diesem Run): echter Fahrvergleich „mit/ohne Flächengedächtnis" in einer Mazedarwin-Welt
über Zeit und Reversals (die Abnahme läuft bisher auf Fahrer- und Sim-Smoke-Ebene), explizite Türobjekte,
Distanztransform-basierte Pfadverbreiterung für den lokalen Planer.
