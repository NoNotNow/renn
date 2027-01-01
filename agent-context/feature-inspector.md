# Inspector (Property panel)

**Character vertical motion** is editable under **Physics → Movement → Character controller**.
Enable Vertical motion to edit jump, climb, mantle, crouch and ledge grab settings.
Traversal enables precision jumps, sitting and ladder traversal. Corner transfer
requires traversal to take effect. Changing a setting preserves the other settings
on each selected character. Shared character edits remain in the current project
until explicitly saved to the shared library.

The inspector is the right-side panel that edits the **selection** (one or more entities): name, transform, shape, physics, material, 3D model, transformers, and script attachments. With **multiple** entities selected, fields show a shared value only when all agree; otherwise they show an empty input with a **“Mixed”** placeholder (see *Mixed-value editing* below). Edits apply to **every** selected entity, but only to the sub-field the user actually changed. It reads from the world document and optional live pose data so displayed poses stay in sync with the running scene.

**Multi-select**: In the **left entity explorer**, **Cmd/Ctrl+click** toggles one entity in or out of the selection; **Shift+click** selects every entity **between** the anchor (last plain-selected entity) and the clicked row in visible tree order; a normal click replaces the selection with one entity. In the **3D viewport**, **Shift+click** still behaves like **Cmd/Ctrl+click** (toggle into/out of the selection) via the pick handler. **Escape** clears the selection when focus is not in an input. **Clone** is disabled when more than one entity is selected.

### Multiselect user stories

**Selection and navigation**

- As a builder, I extend selection with **Cmd/Ctrl+click** on the viewport (toggle), or **Cmd/Ctrl+click** / **Shift+range** in the entity explorer list as above. On macOS, **Ctrl+click** on the canvas would otherwise open the browser “Save Image As…” menu; the viewport suppresses that so **Ctrl** matches **Cmd** for additive pick.
- As a builder, I **replace** selection with a normal click on one entity when I want to drill into a single object.
- As a builder, I press **Escape** to clear selection when I am not typing in an input.

**Transform and gizmo**

- As a builder, I **move / rotate / scale** several unlocked entities at once using the **world-space pivot** at the average position; locked entities stay selected but **do not** participate in the gizmo.
- As a builder, I edit **position / rotation / scale** in the inspector; each **axis** that differs shows empty (“Mixed”) while agreeing axes show their value. Editing one axis sets only that axis on every entity and keeps each entity's own other axes.
- As a builder, one **gizmo drag** produces **one undo step** for the whole group move.

**Shape and layout**

- As a builder, I select entities with **different primitive types** (e.g. box and sphere) and set shape to **pyramid** so **each** becomes a pyramid sized from **its own** characteristic size (see [`shapeConversion.ts`](../src/utils/shapeConversion.ts) / [`multiSelectShapeChange.ts`](../src/utils/multiSelectShapeChange.ts)).
- As a builder, I select many objects of the **same** primitive type with **different** numeric parameters: the inspector shows the **primary** (first-selected) entity’s numbers; when I commit a change, **all** selected get those same parameters (uniform bulk edit, not a per-row spreadsheet).
- As a builder, when my selection **mixes trimesh, GLTF-on-primitive, and plain primitive**, I see the **yellow warning** and narrow the selection before shape/material editing.

**Mixed shape types (multi-select, different primitives)**

When several entities are selected and **shape types differ** but the shape section is still shown (uniform layout class), shared numeric parameters appear **by semantic role**: values merge only across shapes that actually have that field (`null` / empty when those values disagree). Committing updates **only** entities whose shape supports that parameter; others are unchanged.

- As a builder, I set **Radius** once for any mix of **sphere, cylinder, capsule, and cone** in the selection.
- As a builder, I set **Height** when **any** selected shape has a vertical extent (**box, cylinder, capsule, cone, pyramid**); e.g. **box + sphere** changes the box only.
- As a builder, I set **Width** and **Depth** when **any** selected shape is a **box**; only boxes are updated.
- As a builder, I set **Base size** when **any** selected shape is a **pyramid**; only pyramids are updated.
- As a builder, the **Shape** type dropdown still shows `—` until I pick a new type; type changes use per-entity size preservation ([`multiSelectShapeChange.ts`](../src/utils/multiSelectShapeChange.ts)).
- **Non-goals:** **Plane** and **trimesh** do not gain fake shared rows with primitives beyond the rules above.

**Examples:** **Sphere + cylinder** — align **Radius**, then adjust **Height** for the cylinder only. **Box + pyramid** — match **Height** for a common vertical size; **Base size** affects pyramids only.

See [`mixedShapeDimensions.ts`](../src/utils/mixedShapeDimensions.ts).

**Physics**

- As a builder, I set **body type**, **mass**, **friction**, **restitution**, and **damping** once for every selected entity.
- As a builder, I use **Refresh from physics** with multiple selected to pull poses from the scene into the document for **each** id in one action.

**Material and appearance**

- As a builder, I paint **color / roughness / metalness / opacity** across selected primitives when the material section is available (merged or uniform override paths).
- As a builder, with **model + primitive** selections that qualify, I toggle **Show shape wireframe** or **Override with material** in bulk where the UI allows.

**Entity identity and safety**

- As a builder, I **delete** all unlocked selected entities in one action; delete stays disabled if **any** selection is locked.
- As a builder, I **toggle lock** for the whole selection (mixed lock states are normalized when toggling).
- As a builder, I see **ID** as `—` when multi; **bulk rename** (name blur) sets the **same** name on every selected entity.
- As a builder, **Clone** is unavailable with multi-select to avoid ambiguous copies.

**Models and transformers**

- As a builder, I assign the **same GLTF** to multiple primitive-backed entities when the 3D Model section is visible.
- As a builder, I align **transformer stacks**: when stacks **differ**, I see mixed state; committing applies the **same** stack to **all** selected.

**Copy payload**

- The Entity section’s copy payload is **`entities[]`** when multiple are selected, or a **single entity** when one is selected (`copyPayload` in PropertyPanel).

**Examples**

- **Fleet:** Select many crates → body **dynamic**, high friction, same transformer preset → one undo reverts the batch.
- **Visual pass:** Select a uniform group (same layout class) → adjust **roughness** together.
- **Rescue sim:** Select **dynamic** props → **Refresh from physics** after play to commit settled poses.

### Multiselect + undo / systems (contract)

| System | Rule |
|--------|------|
| **Discrete inspector edits** | One gesture → one `pushBeforeEdit` / commit path; bulk `updateAll` must **not** fire multiple undo snapshots for a single UI action. |
| **Vec3 scrubs** | `notifyScrubStart` / `notifyScrubEnd`: one scrub changing many entities still yields **one** undo step when applicable. |
| **Gizmo** | One undo step per completed group drag (unchanged). |
| **livePoses** | Display-only; never write `world` from the poller. |
| **Trimesh / model** | `shapePatchForEntity` still strips `model` / wireframe when switching to trimesh, etc. |

### Mixed-value editing (multi-select)

Helpers: [`mixedInspectorEdit.ts`](../src/utils/mixedInspectorEdit.ts); UI in `VectorField` (`mixed` + `onComponentChange`), `MaterialEditor` (`mix` + `onMaterialUpdate`), `ModelTransformSection`, `PropertyPanel` (`updateEach`).

- **Display**: a component / sub-field the entities disagree on shows an empty input with placeholder **Mixed** (colour: neutral swatch + “Mixed” text with `data-mixed="true"`; wrap selects: a “Mixed” option; texture: “Mixed” label). No fake common value is shown.
- **No edit, no change**: focusing/tabbing through a mixed number input without typing commits nothing (`DraggableNumberField` blur on a `null` value with empty text is a no-op). Scrubbing a mixed field is disabled (no meaningful origin); type a value or use relative mode.
- **Vectors** (position, rotation, scale, model position/rotation/scale): the edit is reported as one `{index, value, relative}` change and applied to **each entity's own vector** (`applyVecComponentChange`), so editing X keeps every entity's Y/Z. Linked-axes editing is suspended while any axis is mixed. **Relative mode** (existing absolute/relative toggle) adds the typed/scrubbed offset to each entity's own value, which is the way to do “+= n” on mixed numbers.
- **Material**: `mergeMaterialFields` compares effective values per sub-field (colour, texture, roughness, metalness, opacity, wraps, rotation, UV repeat/offset per axis). Every edit is an updater `(entityMaterial) => material` applied per entity, so changing only the colour keeps each entity's roughness / metalness / texture. An entity with no material gets a material containing just the edited field (defaults fill the rest).
- **Undo**: a mixed edit is still one `pushBeforeEdit` plus one `onWorldChange` (`updateEach` patches every selected entity in a single world update; Builder per-entity scene callbacks use the same undo-skip path), so one step.
- **Known limits / follow-ups**: (1) a set-vs-unset material mix on model/trimesh selections still shows the “Material override differs” message; (2) the native colour picker cannot show an indeterminate state, so choosing exactly the neutral mixed swatch colour (#808080) fires no change; (3) physics scalars, shape numbers and body type still use the uniform “same value to all” model (they only commit on a real edit, but have no relative mode); (4) bulk name rename still writes the same name to all.
- Tests: [`PropertyPanel.mixed.test.tsx`](../src/components/PropertyPanel.mixed.test.tsx).

### Property matrix (multiselect)

| Area | Agree | Differ | Bulk edit |
|------|-------|--------|-----------|
| Title / Name / ID | Shared values | Mixed / `—` for ID | Name → all same on blur |
| Lock | One state | Toggle normalizes all | All |
| Transform | Merged vec3 | Per-axis “Mixed” | Only the edited axis, per entity |
| Shape | Full editor | Type `—` when types differ; shared **Radius / Height / Width / Depth / Base size** when applicable ([`mixedShapeDimensions.ts`](../src/utils/mixedShapeDimensions.ts)) | Type change → per-entity preserve; same-type → uniform; mixed-type numeric → partial per shape |
| Physics | Merged | Empty | All |
| Material | Editor | Per-sub-field “Mixed” | Only the edited sub-field, per entity |
| 3D Model / Model-Transform | Merged / mixed | Mixed messages | All when allowed |
| Transformers | List | Mixed | All same on commit |
| Mixed layout | — | Warning hides shape/material | Narrow selection |

## Role

- **PropertySidebar**: Tabs (Properties | Scripts/Code | Assets | Presets). When **Properties** is active it renders **PropertyPanel**. The tab row’s **right side** shows **Dock / float** (layout toggle, persisted) and **Restore saved position and rotation** (reset icon) while the handler is wired: Builder calls `SceneView.updateEntityPose` per **unlocked** selected entity with that entity’s persisted world `position` / `rotation` (defaults from [`world.ts`](../src/types/world.ts)); **scale** is unchanged. The reset control is disabled when nothing is selected or every resolved entity is locked. Inverse direction from **Refresh from physics** (scene → document).
- **PropertyPanel**: Renders sections for the current selection (Entity, Transform, Shape, Physics, Material, 3D Model, Transformers). The header row includes an **Actions** group (`role="group"`, `aria-label="Actions"`) with icon buttons: **Refresh from physics** (optional), **Clone entity** (optional), **Delete** (optional; deletes all selected when any is unlocked). **JSON** textareas (transformer config, Avatar dialog advanced JSON) use a dynamic `<textarea rows>` from line count, capped at 30 ([`jsonTextareaRows.ts`](../src/utils/jsonTextareaRows.ts)), so short JSON is fully visible without a fixed max-height clip. It composes:
  - TransformEditor (position, rotation, scale)
  - ShapeEditor, PhysicsEditor, MaterialEditor, ModelEditor, TransformerEditor
- **EntitySidebar** (left, **Camera** tab when control is Follow): **Avatars** chips pick the follow-camera target; **Edit** (`aria-label` “Edit avatar settings”) opens **AvatarDialog**, which includes the same chip row ([`AvatarDialog`](../src/components/AvatarDialog.tsx) + [`EntitySidebar`](../src/components/EntitySidebar.tsx)) so you can switch the active avatar and which entity the dialog edits without returning to the sidebar. In **Playable & camera defaults**, **Set current camera as default** captures the live follow/orbit state from [`SceneView`](../src/components/SceneView.tsx) (`getAvatarFocusSnapshot`) and persists `orbitYaw`, `orbitPitch`, `orbitDistance`, `mode`, `control`, `distance`, `height`, and FOV under `entity.avatar.preferredCamera` (JSON schema). [`AvatarSession`](../src/runtime/avatarSession.ts) loads those values when focusing an avatar that has no in-memory session snapshot yet. When the Builder **Target** (follow) changes, `SceneView` calls `session.syncWorld(world)` then `setCurrentAvatar(target)` so each avatar’s saved angle and mode are applied instead of reusing the previous target’s orbit. The dialog’s **Transformers** and **Scripts** sections show thin name-lists (IDs/labels). Clicking an item opens the **Workspace overlay** anchored to that item. Direct **"Open Workspace — Transformers"** / **"Open Workspace — Scripts"** buttons are also available. Full editing (Monaco, event controls, Organize) happens in Workspace. `EntityScriptEditor` and `ScriptDialog` were removed in Workspace Phase 8 (2026-05-09).
- **Model-Transform** (when trimesh or `entity.model`): edits `modelPosition` / `modelRotation` / `modelScale`. For **primitive + 3D Model** (not trimesh), **Show shape wireframe** toggles `entity.showShapeWireframe`: the viewport draws edge lines for the **physics primitive** (same geometry as the invisible picker root), not GLTF triangle wireframe. Trimesh-only entities omit this control. Removing the model or switching the shape to trimesh clears the flag. Runtime sync: `RenderItemRegistry.syncAllShapeWireframeOverlays` + `loadWorld` / `updateShape` via [`shapeWireframeOverlay.ts`](../src/loader/shapeWireframeOverlay.ts); does not change [`getSceneDependencyKey`](../src/utils/sceneDependencyKey.ts).

## Data flow

- **Read**: Inspector gets `world` from ProjectContext (via Builder → PropertySidebar). For each selected id it uses optional **livePoses** for display. Merged values use helpers in [`entityInspectorMerge.ts`](../src/utils/entityInspectorMerge.ts).
- **User edits**: Changing a field calls `onWorldChange(newWorld)` or bulk scene updates (`onEntityPoseChange(ids, pose)`, `onEntityPhysicsChange(ids, patch)`, etc.).
- **Refresh from physics**: Refreshes **all** selected entities via `getCurrentPose` + `syncPosesFromScene` for each id.
- **Restore saved pose** (tab-row reset): Writes **document → scene** per entity (`handleResetPoseToSavedWorld` in [`Builder.tsx`](../src/pages/Builder.tsx)); does not mutate `world`.
- **Clone entity**: The “Clone” button calls `onCloneEntity` → Builder’s `handleCloneEntity`, which uses `cloneEntityFrom` ([`entityDefaults.ts`](src/data/entityDefaults.ts)) with `getCurrentPose` for position/rotation. Placement uses [`clonePlacement.ts`](src/utils/clonePlacement.ts): same **Y** as the source pose, lateral offset in **XZ** from flattened local +X (fallback +Z, then world +X), separation from shape-based half-extent plus a small gap. The clone gets a new id, `name` suffixed with ` copy`, and `locked: false`. Delete stays disabled when the source is locked; clone remains available.

See **architecture.md** for ProjectContext, SceneView, and world/version flow.

## No-update-loop rule

Polling (or any programmatic display update) must **not** call `onWorldChange` or `updateEntity`. Live display uses a separate state **livePoses** (passed into `PropertySidebar`, sourced from [`LivePosesPoll.tsx`](../src/components/LivePosesPoll.tsx) so `Builder` does not re-render on each poll). Updating that state only re-renders the inspector subtree; it does not change `world`, so SceneView’s effect (which depends on `world`) does not run and the scene is not reloaded. User edits continue to go through `onWorldChange` / `onEntityPoseChange` only.

## Undo / redo (Builder)

- **Menu**: Edit → Undo / Redo (shortcuts **Ctrl+Z**, **Ctrl+Shift+Z** or **Ctrl+Y**; **Cmd** on macOS). Disabled while focus is in an input/textarea/select so browser editing keeps normal behavior.
- **Scope**: Snapshots of `RennWorld` plus a shallow copy of the assets `Map` (blobs are not removed from IndexedDB on undo). History clears when the document is replaced (`documentEpoch`: new project, load project, static init, JSON import).
- **Gizmo**: One undo step per completed drag (pointer/mouse up → pose commit in Builder).
- **Draggable numbers** (`DraggableNumberField` / `Vec3Field` / `NumberInput`): Horizontal scrub with **velocity-scaled quadratic sensitivity** — slow drags stay fine, fast drags take larger steps with a smoothed transition (`scrubNumberScaling.ts`). One undo step per scrub (after dead zone), or per blur commit when the value changed. During transform scrubs, `livePoses` is bypassed so polled physics poses do not fight the scrubbed values.
- **Vec3 groups** (`VectorField` / `Vec3Field`): Each row has **absolute / relative** mode toggles and a **link / unlink** control. Relative mode shows zero deltas and applies edits as offsets from the baseline captured at mode switch (refreshed after each committed edit or scrub). Mode-switch blurs commit any in-progress typed value before capturing the relative baseline (`flushSync`). Linked mode propagates edits across active axes (uniform when all equal, proportional delta otherwise). Scale fields default to linked. `DraggableNumberField` skips blur commits on pass-through focus when a linked sibling edit updated the stored axis value but the input still shows the old number. Integration coverage: `src/test/scenarios/vector-field.integration.test.tsx` (absolute ↔ relative round-trips, linked/unlinked scale, PropertyPanel wiring).
- **Scene sync**: Applying undo/redo uses `applyEditorSnapshot` in ProjectContext (bumps `version` so SceneView reloads and matches the restored document).
- **Texture Maker**: While the Texture Maker panel is open, undo/redo **first** uses a separate draft stack ([`textureMakerHistory.ts`](../src/utils/textureMakerHistory.ts)) so only the studio draft and preview canvases update; when that stack is empty, behavior matches global undo above. Details: [feature-texture-compositor.md](./feature-texture-compositor.md).

Implementation: [`editorHistory.ts`](../src/editor/editorHistory.ts), [`textureMakerHistory.ts`](../src/utils/textureMakerHistory.ts), [`EditorUndoContext`](../src/contexts/EditorUndoContext.tsx), Builder + panel hooks.

## Commit-on-blur

Inspector text and number inputs (entity name, transform, shape, physics, material, etc.) use a **commit-on-blur** pattern: while a field is focused or actively scrubbed, its value is held in local state and is **not** overwritten by prop updates (e.g. from `livePoses` polling). When the user blurs the field, the value is parsed/validated and applied to the world via `onWorldChange` / `onEntityPoseChange`. Transform fields also set `transformScrubActive` in PropertyPanel during scrub so `livePoses` does not override scrubbed pose values. Implemented in `DraggableNumberField`, `NumberInput`, and the entity name input in PropertyPanel.

## Key files

```
src/
├── pages/Builder.tsx           # SceneView ref, getCurrentPose, handleRefreshFromPhysics, handleCloneEntity; wires `LivePosesPoll` → PropertySidebar
├── components/LivePosesPoll.tsx # Interval → `getAllPoses`; render-prop updates inspector subtree only
├── components/
│   ├── PropertySidebar.tsx     # Tabs; passes world, livePoses, onWorldChange, etc. to PropertyPanel
│   ├── PropertyPanel.tsx       # Selected-entity editor; displayPosition/displayRotation from livePoses or entity
│   ├── sharedStyles.ts        # Inspector UI: sidebarTextInputStyle, iconButtonStyle, removeButtonStyle, secondaryButtonStyle, thumbnailButtonStyle
│   ├── TransformEditor.tsx    # Position, rotation, scale inputs
│   ├── ShapeEditor.tsx
│   ├── PhysicsEditor.tsx
│   ├── MaterialEditor.tsx
│   ├── ModelEditor.tsx
│   └── TransformerEditor.tsx
├── utils/assetUpload.ts       # uploadModel, uploadTexture; used by ShapeEditor (trimesh), MaterialEditor, ModelEditor
├── persistence/indexedDb.ts   # defaultPersistence shared by inspector and asset UI
├── utils/clonePlacement.ts    # clone horizontal placement next to source (same Y plane)
├── data/entityDefaults.ts     # cloneEntityFrom(deep clone + id/name/pose)
├── utils/multiSelectShapeChange.ts  # bulk shape edits; per-entity type conversion when types differ
├── utils/mixedShapeDimensions.ts   # shared Radius/Height/etc. when multi-select shape types differ
```

## Builder header: gizmo mode

Move / Rotate / Scale / **Transform** toolbar buttons sit next to the **Shadows** switch in `BuilderHeader`. They set `gizmoMode` (`translate` | `rotate` | `scale` | `transform`). **Transform** shows move, rotate, and scale handles together; grab the handle you need (translate pickers take priority over rotate, then scale; translate handles are ~40% larger so they are not hidden by scale cubes). Scale drags use dampened sensitivity — strongest on the uniform center handle (`gizmoScaleSensitivity.ts`). **One** unlocked selected entity: gizmo attaches to that mesh with **`space: 'local'`**. **Several** unlocked entities: a scene **pivot** at the average position uses **`space: 'world'`**; dragging applies a group transform so all move/rotate/scale together; scale still bakes per entity on mouse up. Scale commits update `entity.scale` (and shape/model bake when applicable) via `RenderItemRegistry`. **Locked** entities stay in the selection but are excluded from the gizmo target set.

## Scene picking (click → inspector)

Selection in the 3D view uses a **raycaster** on entity meshes. GLTF/model entities have nested meshes; the first hit is often a **child** without `userData.entityId`. **Resolution**: `findEntityRootForPicking` in `src/utils/entityPicking.ts` walks parents until an object with `entityId` is found. **Load time**: `loadWorld.ts` also traverses each entity mesh and copies `entityId` / `entity` onto descendants so any intersected node identifies the entity. Drag plane uses the **root’s world position** so nested local positions do not skew the drag plane.
