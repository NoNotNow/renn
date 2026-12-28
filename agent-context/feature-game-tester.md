# Game Tester

Der optionale Game Tester öffnet sich in **Play** über **Game Tester** oder **Alt+Shift+T**. Er startet geschlossen. Das Schließen lässt das Spiel weiterlaufen. Bei aktivem Pointer Lock gibt das Öffnen die Maus frei. Im Vollbild bleibt das Fenster im Spiel sichtbar.

## Oberfläche und Runtime

Das Fenster verwendet `WorkspaceFloatingDrawer` mit optionaler Eingabeisolation und Begrenzung auf den Spielbereich. Position, Größe, Transparenz und Minimierung liegen in einem kleinen Cookie (`rennGameTesterLayout`). Über **Reset layout** lässt sich das Layout zurücksetzen. Bei deaktivierten Cookies funktioniert das Fenster bis zum nächsten Laden weiter.

Eingaben im Fenster erreichen die Spielsteuerung nicht. Beim Fokuswechsel werden gehaltene Tasten und Interaktionen freigegeben. Außerhalb des Fensters bleibt die normale Steuerung erhalten.

## Verfügbare Schnittstellen

| Bereich | Schnittstelle und Grenze |
| --- | --- |
| Runtime | `SceneViewHandle.getAllPoses()` liefert Position, Rotation und Skalierung. Die Session enthält weitere Zustände, die damit noch nicht vollständig erfasst werden. |
| Kamera | `SceneViewHandle.getCameraPose()` liefert Position, Blickrichtung, FOV und Seitenverhältnis. Für vollständige Wiederherstellung sind zusätzliche Daten und ein Restore-Pfad nötig. |
| Rendering | `SceneRenderer` stellt das Canvas bereit. Ein verlässlicher Screenshot benötigt eine Aufnahme am Renderzeitpunkt. |
| Speicherung | `defaultPersistence` verwendet IndexedDB für Projekte und Spielsitzungen. Tester-Daten benötigen eigene Datensätze. |
| Agenten | Die lokale Dev-Brücke kann Beispielwelten exportieren. Sie unterstützt noch keinen allgemeinen Berichtexport. |

Die Headless-Prüfung lädt vor jedem Vergleich eine frische Welt aus ihren Dokumentposen. Siehe `.cursor/rules/agent-headless-defined-start.mdc`.

## Abnahme Phase 1

Layout, Fokus und Tastenkürzel sind durch fokussierte Vitest-Tests abgesichert. In Chrome wurden Öffnen, Verschieben, Minimieren, Transparenz, Reset, Ausblenden, Reload und Fensteränderung sowie das Öffnen in `self_hunt_rebuild` geprüft.
