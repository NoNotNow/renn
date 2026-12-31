# UI infrastructure — shared shells, dialogs, and overlays

**Read this before adding or changing any UI surface** (dialogs, popovers, floating panels, resize handles, backdrop overlays).

Goal: one canonical component per interaction pattern. Avoid bespoke `createPortal` + inline drag/resize logic unless the pattern truly does not fit.

---

## Canonical components

| Pattern                                                                                 | Component                                                                                                                                                                                  | When to use                                                                                                                                                                              |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Centered blocking dialog** (backdrop, ESC, body scroll lock)                          | [`Modal.tsx`](../src/components/Modal.tsx)                                                                                                                                                 | Save prompts, asset pickers, conflict resolution, add-transformer wizard, avatar editor, performance booster, video conversion, transformer docs browser                                 |
| **In-host floating panel** (draggable header, edge resize, optional layout persistence) | [`WorkspaceFloatingDrawer.tsx`](../src/components/workspace/WorkspaceFloatingDrawer.tsx)                                                                                                   | Workspace Watch panel, transformer trace I/O popouts, pipeline **Configure** JSON drawer, Builder **AV evolution** panel (`AvEvolutionPanel.tsx`, body-portaled)                                                                                                 |
| **Full-screen workspace shell**                                                         | [`Workspace.tsx`](../src/components/Workspace.tsx)                                                                                                                                         | Behavior authoring overlay (not a reusable dialog primitive)                                                                                                                             |
| **Anchor-positioned tool popover**                                                      | [`AnchoredPopover.tsx`](../src/components/AnchoredPopover.tsx) + [`useAnchoredPopover.ts`](../src/hooks/useAnchoredPopover.ts)                                                             | Small anchored panels tied to a toolbar button (brush color/size, etc.)                                                                                                                  |
| **Layout split handle** (not a floating shell)                                          | [`WorkspaceDocsSplit.tsx`](../src/components/workspace/WorkspaceDocsSplit.tsx)                                                                                                             | Fixed column divider inside Workspace (Monaco vs. transformer docs)                                                                                                                      |
| **Inline docked sidebar split**                                                         | [`TransformerPipeNavSidebar.tsx`](../src/components/workspace/pipeNav/TransformerPipeNavSidebar.tsx), [`PipeNavOpenToggle.tsx`](../src/components/workspace/pipeNav/PipeNavOpenToggle.tsx) | Pipe navigation tree in Transformers tab (resizable, **collapsed by default**; slim `»` opener aligned to pipeline strip center; open state persisted in `localStorage`)                 |
| **Pipeline add modal**                                                                  | [`PipeAddDialog.tsx`](../src/components/workspace/pipeNav/PipeAddDialog.tsx), [`AddTransformerDialogPanel.tsx`](../src/components/workspace/AddTransformerDialogPanel.tsx)                 | Unified `+` dialog: transformer preset/existing + create/link/copy pipes (replaces clipped popover)                                                                                      |
| **Pipe nav tree DnD**                                                                   | [`PipeNavTree.tsx`](../src/components/workspace/pipeNav/PipeNavTree.tsx), [`pipeNavEdit.ts`](../src/editor/pipeNavEdit.ts)                                                                 | Sidebar tree reorder/nest/promote; confirmations and invalid-drop warnings go through the injected `PipeNavEditPrompts` (`windowPipeNavPrompts` wraps `window.confirm` / `window.alert`) |
| **Editor height handle** (not a floating shell)                                         | [`TransformerCustomCodeEditor.tsx`](../src/components/TransformerCustomCodeEditor.tsx)                                                                                                     | Vertical resize for standalone Monaco blocks (`layout: fixed`)                                                                                                                           |

### Scheduling controls

The pipe Configure drawer and stage configuration reuse
[`SchedulingForm`](../src/components/params/SchedulingForm.tsx) with the shared
`ParamForm`. Scheduling has its own controls and inherits through pipe scopes.
The existing drawer shell handles dragging and resizing. No additional panel
or resize implementation is needed.

### Shared resize primitives

| Primitive                                  | File                                                                                                                                                                               | Used by                                 |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Bottom-right corner resize (pointer)       | [`useCornerBrResize.ts`](../src/hooks/useCornerBrResize.ts)                                                                                                                        | `Modal`, `TextureMaker` floating window |
| Floating drawer edge resize math + handles | [`floatingDrawerLayout.ts`](../src/components/workspace/floatingDrawerLayout.ts), [`FloatingDrawerResizeHandles.tsx`](../src/components/workspace/FloatingDrawerResizeHandles.tsx) | `WorkspaceFloatingDrawer` |
| Shared pointer-drag capture (mouse + touch) | [`usePointerDrag.ts`](../src/hooks/usePointerDrag.ts)                                                                                                                            | `WorkspaceFloatingDrawer` (header move + edge resize), `Sidebar` width resize + toggle handle, `WorkspaceDocsSplit` splitter, `TransformerCustomCodeEditor` height handle |

### Select-then-confirm list rows

| Pattern                                                           | Utility                                                                       | When to use                                                                                  |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Single click selects; double click runs the footer primary action | [`selectableListItemHandlers.ts`](../src/utils/selectableListItemHandlers.ts) | Modal listboxes with **Add**, **Apply**, **Load**, **Link**, etc. after a row is highlighted |

**Use** when one row is selected and a footer button confirms (e.g. [`AddTransformerDialog`](../src/components/workspace/AddTransformerDialog.tsx): double-click preset → Add; double-click existing → Link).

**Do not use** when:

- **Multi-select** checklists ([`AssignEntitiesDialog`](../src/components/workspace/AssignEntitiesDialog.tsx)) — double-click would be ambiguous vs. toggling selection.
- **Immediate pick** flows ([`EntitySearchPicker`](../src/components/entitySearch/EntitySearchPicker.tsx), [`TextureDialog`](../src/components/TextureDialog.tsx), [`ModelDialog`](../src/components/ModelDialog.tsx)) — single click already selects and closes.
- **Configure-then-apply** flows ([`PerformanceBoosterDialog`](../src/components/PerformanceBoosterDialog.tsx)) — row pick is only the first step.
- **Native `<select>`** or mode-choice dialogs (Link vs. Copy buttons only) — no list row to double-click.

Confirm handlers passed to `onConfirm` must use the row id directly (not React selection state), because `setState` from `onSelect` is async.

### Styling primitives

- **Theme tokens**: [`theme.ts`](../src/config/theme.ts) — colors, z-index (`popover`, `popoverElevated`); prefer over scattered hex.
  - **Stacking contract** (guarded by `src/config/theme.zIndex.test.ts`): `header` < `floatingDialog` < `modal` < `menu`. Body-portaled dialogs render ABOVE the top menu (`BuilderHeader`); portaled menus (header `DropdownMenu` panels — portaled to body on open — and the copy context menu) sit above every dialog so menus stay usable while a dialog is open. Body-portaled `WorkspaceFloatingDrawer`s pass `zIndex={theme.zIndex.floatingDialog}`.
- **Shared button/row styles**: [`sharedStyles.ts`](../src/components/sharedStyles.ts).
- **Validated JSON editor**: [`ValidatedJsonTextarea.tsx`](../src/components/ValidatedJsonTextarea.tsx).
- **Anchored popover shell**: [`anchoredPopoverShellStyle`](../src/components/AnchoredPopover.tsx) — `theme.bg.panel` + `theme.border.default`.

---

## Resizable surfaces

| Surface                                  | Infrastructure                        | Edges                                     |
| ---------------------------------------- | ------------------------------------- | ----------------------------------------- |
| Watch panel, trace I/O, Configure drawer | `WorkspaceFloatingDrawer` `resizable` | left, right, bottom, both bottom corners  |
| Add transformer dialog                   | `Modal` `resizable`                   | bottom-right corner (`useCornerBrResize`) |
| Texture Maker window                     | `useCornerBrResize`                   | bottom-right corner                       |
| Modal-based pickers (when `resizable`)   | `Modal`                               | bottom-right corner only                  |

**Rule:** new **floating in-pane** panels → `WorkspaceFloatingDrawer` with `resizable`. New **modal** dialogs that need resize → `Modal` with `resizable`. Do not copy resize mouse handlers into feature components.

---

## Decision checklist (new UI work)

1. **Blocking + centered?** → `Modal`.
2. **Floats inside a host element (editor pane, pipeline card)?** → `WorkspaceFloatingDrawer` portaled to that host.
3. **Anchored to a toolbar button, small, no drag?** → `AnchoredPopover`.
4. **Column split inside an existing layout?** → dedicated split component (like `WorkspaceDocsSplit`), not a floating drawer.
5. **Needs resize?** → use the shell's built-in `resizable` prop or `useCornerBrResize`; never add a one-off handle in the feature file.
6. **Position/size should persist?** → `WorkspaceFloatingDrawer` `positionStorageKey` stores `{ x, y, width?, height? }` when `resizable`.
7. **Touching styles?** → `theme` + `sharedStyles` first.

---

## Audit backlog — duplication and convergence opportunities

Track status here when consolidating. Update this table whenever a row is fixed or a new duplicate is found.

| Item                                            | Status             | Notes                                                                                                                                                                             |
| ----------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mini-map visibility controls | **Done** | The scene toolbar controls the mini-map in Builder and Play. Removed the separate mobile map disclosure. Builder's HUD menu uses the same visibility state as the toolbar. |
| Mobile game input | **Done** | Direction pads and action buttons share the virtual keyboard state across Builder and Play. Free-camera navigation also consumes that state. The HUD steering wheel remains display-only. |
| Mobile touch control size | **Done** | One persisted factor (`useMobileControlScale`, localStorage `mobileControlScale`) is edited by the `SceneToolsToolbar` size stepper, which renders only where `useTouchInputAvailable` reports touch. The same factor scales pad diameter, glyphs, insets, gaps, buttons and the stick travel in `MobileKeyboardControls`. Touch detection was lifted out of that component into the shared hook, so keep future touch-only surfaces on it. |
| Spieltester-Vorschaubilder | **Offen (niedrig)** | Spielstände und Berichte zeigen kleine Bildvorschauen aus unterschiedlichen Speicherformaten. Beide verwenden den vorhandenen Floating Drawer. Bei einem dritten Verbraucher eine gemeinsame Vorschau prüfen. |
| Project loading progress | **Done** | The start page and File menu share `useExampleWorldLoader` for cancellation and progress, and reuse `ProjectLoadingDialog`, `Modal`, and `IndeterminateLoadingBar`. |
| Mobile Builder menu | **Done** | `MobileBuilderMenu` reuses `Modal` and the desktop `MenuItemConfig` actions for touch navigation. |
| Modal corner resize vs. drawer edge resize      | **Done (partial)** | `useCornerBrResize` shared by `Modal` + `TextureMaker`; drawer uses `floatingDrawerLayout` + `FloatingDrawerResizeHandles`. Full edge resize on `Modal` still optional follow-up. |
| `BrushToolPopover` + `TextureMakerBrushPopover` | **Done**           | Both use `AnchoredPopover` + `useAnchoredPopover`.                                                                                                                                |
| `BrushToolPopover` hardcoded hex                | **Done**           | Shell uses `theme.bg.panel` / `theme.border.default`; CTA uses `theme.button.primary`.                                                                                            |
| `TextureMaker` window resize                    | **Done**           | Uses `useCornerBrResize`.                                                                                                                                                         |
| Trace I/O drawers (IN/OUT)                      | **Done**           | `WorkspaceFloatingDrawer` `resizable` enabled.                                                                                                                                    |
| Watch / drawer size persistence                 | **Done**           | `positionStorageKey` persists `{ x, y, width?, height? }`.                                                                                                                        |
| `EntitySearchFilterPopover`                     | **OK**             | Plain filter content; wrap in `AnchoredPopover` if a third anchored filter popover appears.                                                                                       |
| `Workspace` shell overlay                       | **Intentional**    | Full-screen shell; do not fold into `Modal`.                                                                                                                                      |
| `Sidebar` resize                                | **Intentional**    | Layout-specific toggle resize; keep separate. *Drag mechanism* now shared via `usePointerDrag` (see audit row below).                                                                                                                                     |
| `TransformerCustomCodeEditor` height handle     | **Intentional**    | Editor-specific vertical resize; not a dialog pattern. *Drag mechanism* now shared via `usePointerDrag` (see audit row below).                                                                                                                            |
| Drag/resize pointer capture (5 implementations, 3 mechanisms) | **Done (2026-10-19)** | Was: `useCornerBrResize` (pointer+capture), `WorkspaceFloatingDrawer` (document mouse), `Sidebar` (document mouse), `TransformerCustomCodeEditor` (document mouse), `WorkspaceDocsSplit` (document mouse). All mouse-only implementations now share `usePointerDrag.ts` (pointerdown → setPointerCapture → move/up/cancel, total-from-start deltas, `onStart` veto). Touch support is additive (`touch-action: none` on handles; drawer handles get >=24px straddled hit targets with unchanged inside coverage). `useCornerBrResize` stays as-is (already pointer+capture, corner-specific clamps). Surfaces themselves stay intentionally separate (rows above). |
| Extend `Modal` to full edge resize              | **Open (low)**     | Only needed if a centered modal requires left/top edge drag.                                                                                                                      |
| Param editors (pipe strip, 4 JSON textareas)    | **Done**           | One `ParamField` / `ParamForm` / `ParamsJsonEditor` (`src/components/params/`) used by `PipeConfigDrawer`, the stage Configure drawer (Params / JSON tabs), `TransformerEditor` and `WorkspaceGlobalTransformerPanel`. Drawers are the existing `WorkspaceFloatingDrawer`; no new floating infra. Entity-id params use the shared `EntitySearchPicker` inside `ParamField` (`EntityIdControl`, world via `ParamEntityProvider` mounted around the Transformers tab; plain text without it). Open (low): the picker sits in an inline popover under the field, not an `AnchoredPopover`; the `ParamField` row is a `div` for id types (a `label` would forward result clicks). |
| Stage drawer shows stage params, not effective values | **Done** | `StageParamsForm` takes a `paramContext` (pipe layers from `EntityStageRuntime.paramLayersForMember`) and shows effective values with a `from pipe: <layer>` badge; edits go to the winning layer. See feature-transformers.md "Param forms". |
| Training Mazes / Crux / Widen-freeze panel | **Done (2026-10-14 merged; sidebar move 2026-10-15)** | ONE parameterized `MazeTrainingDialog.tsx` serves all three sets via a `trainingSet` prop (`TrainingSet`: worlds, car ids, watch labels, tile texts, `<set>-training-*` testids, per-set candidate localStorage slot) — no copied panel. Since the 2026-10-15 sidebar move it lives as the **Training tab of the right sidebar**: `PropertySidebar` gets a fifth `tabConfig` entry and renders the section node the Builder passes via its `trainingPanel` prop (the Builder owns the training-set state, the play callback, the live run and — lifted out of `PropertySidebar` — the persisted `builderRightSidebarTab` tab state); **File → "Training…" opens the right drawer on the training tab** (no floating dialog anymore). The old floating chrome (body portal, header drag, collapse strip, all-edges resize) was removed together with its single-consumer hook `usePanelEdgeResize.ts` — the shared `floatingDrawerLayout` + `FloatingDrawerResizeHandles` stay in use by `WorkspaceFloatingDrawer`; the obsolete `trainingPanelPos` / `Size` / `Collapsed` localStorage slots are simply no longer written (left in place for old profiles). The set tab bar (Mazes / Crux / Widen-freeze via `TRAINING_SETS` in `trainingSets.ts`, `key`-remount per tab), the model-selector PICKER (2026-10-21, user request — replaces the 2026-10-19 native `<select>`: the trigger button in the candidates row opens a TABBED `AnchoredPopover` menu portaled to body — one TAB per group (Deployed / Islands / Milestones / Ships / Runs / Other), each with a small inline SVG icon + short label and an explainer line under the panel title; only the active tab's entries render, picking an entry KEEPS the menu open (a `×` close button right of the tab bar closes it; outside click / Escape / trigger re-click close too), reopening the menu lands on the SELECTED candidate's group, per-candidate gen badge + provenance tooltip, viewport-clamped with `min(420px, 60vh)` height cap; since 2026-10-21 the menu is corner-RESIZABLE (bottom-right handle via the shared `useCornerBrResize`, floors 288×160, viewport-clamped against the panel's anchor rect; an explicit size replaces the `maxHeight` cap, the entries area is the only scrolling region and the tab bar stays FIXED above it); the tab grouping is id-shape based in `MazeTrainingDialog.tsx` (`candidateGroupKey`) so new candidates.json entries land in a tab automatically, unmatched ids fall into "Other"; the Runs tab SUB-categorizes its checkpoints by run family (`candidateRunSubGroupKey`: Pipeline chunks / Stretches / Obstacle fluency / Detour focus / Deadend fix / Recovery re-polish / Fitness shaping / Rangieren / Further checkpoints — one SUB-TAB pill per family under the group tabs, only the active family's entries render; sub-tab testids `<set>-training-candidates-subtab-<key>`, active block keeps `<set>-training-candidates-subgroup-<key>`) — the per-run rows describe the DEPLOYED candidate; the row averages follow the selected model; selecting re-loads a live run right away and the accent border marks an active selection. The old collapsible chips row, its toggle and the one-chip summary are GONE — the obsolete `trainingPanelCandidatesCollapsed` / `<set>TrainingPanelCandidatesCollapsed` localStorage slots are simply no longer written, left in place for old profiles like the retired panel slots + candidate-reactive integer AVERAGES (`Ø Best` / `Ø Worst` via `meanRound`) in that same row under the header, the world rows with health dots and the live-run overlay are unchanged; the route thumbnails measure the section (ResizeObserver; jsdom keeps a 300×600 sidebar-default fallback) through the unchanged `routeTileThumbHeightPx` (40–176 px clamps — no cap tuning needed: ~65 px per tile at the 300 px default sidebar width, 40 px floor at the 180 px minimum). The score-stage code and exporter tooling are shared modules too (`src/policyEvolution/trainingScoreStage.ts`, `tools/renn-mcp/trainingThumbSvg.ts` + `trainingScoreRun.ts`). |
| Training Mazes / Crux / Widen-freeze / Schlau / Schlau Mazes panel (set count + per-car tab bars) | **Done (2026-10-23)** | The parameterized `MazeTrainingDialog` gained two more sets with NO new panel code: `SCHLAU_MAZE_TRAINING_SET` (the maze-bridge worlds `schlau_maze_1..10`, maze-style way tiles, the shared schlau candidates file + `applySchlauCandidate` so any schlau model drives any maze task) joins `SCHLAU_TRAINING_SET` on the schlau car. Every car with more than one set now renders its own tab bar (renn: Mazes / Crux / Widen-freeze; schlau: Schlau / Schlau Mazes; single-set cars stay tab-less); the active set key persists per car (`builderTrainingSetKey` record in the Builder). The schlau maze worlds left File → Example Worlds: the menu exclusion is the single-source `TRAINING_SET_EXAMPLE_WORLD_IDS` (trainingSets.ts, derived from `TRAINING_SETS`) — it covers BOTH menu sources (build glob + dev agent-list merge) and cannot drift when a set gains worlds. No duplication found: everything is descriptor data + the existing shared panel. |
| DropdownMenu body portal + own dismiss effect | **Open (low)** | `DropdownMenu` portals its open panel to `document.body` (needed to escape the header stacking context and stay above dialogs) with its own fixed-position/scroll/resize and outside-click/Escape effect — a third variant besides `useAnchoredPopover` and the pipe-nav tree dismiss. If a fourth appears, extract the shared `useDismissOnOutside` + a shared menu-portal hook. |

---

## Current consumers (reference)

### `Modal`

- `SaveDialog`, `AvatarDialog`, `TransformerDocs`, `TransformerTemplateDialog`
- `AddTransformerDialog` (**resizable** via `useCornerBrResize`)
- `AssignEntitiesDialog`, `WorkspaceConflictDialog`, `PerformanceBoosterDialog`, `VideoConversionDialog`
- `AssetPickerDialogLayout` (texture/model/sound pickers)

### `WorkspaceFloatingDrawer`

- `TransformerWatchPanel` — **resizable**, layout persisted (`rennWorkspaceWatchPanelPos`)
- `TransformerPipelineHorizontal` — trace IN/OUT (**resizable**), Configure JSON (**resizable**)

### `AnchoredPopover`

- `BrushToolPopover` (builder scene brush)
- `TextureMakerBrushPopover` (studio brush; `closeOnEscape={false}` — parent handles Escape stack)

---

## Related docs

**Game Tester confirmations** use the shared `Modal` through
[`GameTesterDialog.tsx`](../src/components/gameTester/GameTesterDialog.tsx).
The dialog host stays inside the scene for fullscreen use. Destructive
confirmations show progress while deletion runs.

**Audit backlog — Game Tester confirmations (resolved)**: Save deletion and
report deletion use the shared modal confirmation component. Save and retest
loads allow cross-world and cross-build attempts. Their unreachable
version-confirmation dialogs have been removed.

- Workspace shell and Watch: [`feature-workspace.md`](feature-workspace.md)
- Custom transformer overlays: [`feature-coding-custom-transformers.md`](feature-coding-custom-transformers.md)
- Cleanup history: [`codebase-cleanup-audit.md`](codebase-cleanup-audit.md) (shared UI phases)

**Builder sidebars (`layout/Sidebar.tsx`)**: besides the toggle/resize button, an open sidebar has a full-height 8px grab strip on its inner edge (`sidebar-edge-resize-left|right`) that drags the width (no collapse-on-click, unlike the button).

**Audit backlog — dismiss behaviour**: the pipe-nav tree row menu (`PipeNavTree`, "Add before / after / child") has its own outside-click / Escape / scroll dismiss effect, duplicating `useAnchoredPopover`'s. Any new popup, menu or row action must close on outside click and Escape; consider extracting a shared `useDismissOnOutside` and switching the tree to it.

**Dropdown submenu activation (resolved)**: touch taps toggle the submenu. Mouse hover opens it, and the first click keeps it open. The separate dismiss implementations remain in the audit backlog.

**Audit backlog — frame stats dragging**: `FrameStatsOverlay` still registers its own window pointer listeners for its drag handle. Consider using the shared `usePointerDrag` hook when updating the panel chrome.

**Game Hub mini-map overlay** — The scene-local overlay uses the shared `usePointerDrag` and `clampDrawerPosition` utilities for positioning. It remains inside the scene so it follows fullscreen and avoids intercepting driving input outside its bounds. Its options are inline and the expanded map uses `Modal`.

The mini-map uses settlement and landmark icons with hover, keyboard and touch tooltips. The expanded map retains place names. Marker interaction stays inside the map SVG and uses no additional floating panel.
