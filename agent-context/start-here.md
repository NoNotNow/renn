# Renn – Start Here

**Renn** is a browser-based 3D game world builder and runtime. Users build worlds with entities, physics, and scripts; then play them in a separate view.

## Key concepts

- **Entity**: a 3D object with shape, physics body, material, optional scripts, and optional transformers.
- **World**: JSON document (`world-schema.json`) containing entities, gravity, lighting, and camera config.
- **Transformer**: converts user input or AI intent into physics impulses (see `feature-transformers.md`).
- **Script**: JavaScript receiving a single `ctx` (event-specific shape); events: `onSpawn`, `onUpdate`, `onCollision`, `onTimer`. See `feature-scripting.md`.
- **Physics**: Rapier WASM. Forces must be reset each frame (see `feature-transformers.md`).

## Task → file map

| I'm working on… | Read… |
|---|---|
| Collision-aware character and kinematic vehicle movement | `feature-character-controller.md` |
| Overall structure / data flow | `architecture.md` |
| Entity movement, input, physics behavior | `feature-transformers.md` (in-app **Transformer docs**: prose in `transformerDocs/content/{en,de}/*.md`, glossary `content/glossary.yaml`, API `transformerApiReference.ts`) |
| Input + car2 paradigms (layering, presets, transferability) | `transformer-paradigm-input-and-car2.md` |
| Scripts, game API, events, intellisense | `feature-scripting.md` |
| Property panel, inspector, live poses, picking (incl. 3D model meshes), no-update-loop | `feature-inspector.md` |
| AV evolution (param tuning of the AV car: CLI `npm run av:evolve`, Builder Tools → AV evolution panel, `window.__rennAvEvolution`, MCP `av_evolution_*`) | `feature-av-evolution.md` |
| Policy evolution (neural driving policy evolved from scratch, `npm run policy:evolve` / `policy:islands`, `src/policyEvolution/`) | `feature-policy-evolution.md`; **handoff / current state: `handoff-policy-evolution.md`**; next direction (net in the AV car, command-following): `plan-policy-in-av-car.md`; planned next: roadmap-guided maze car ("Beacon") — `plan-beacon-roadmap.md`; planned next training: dead-end turn tasks + deeper net — `handoff-schlau-turn-training-2026-10-23.md` |
| Explorer groups (folders, tree, Group/Ungroup/Add/Remove buttons, Cmd+G) | `feature-groups.md` |
| Future rigging concept (Rapier joints, story mapping, UI sketch) | `feature-rigging-roadmap.md` |
| Global model/material/shape presets (IndexedDB, Presets tab) | `architecture.md` (Persistence, ModelPresetPanel) |
| World update path, rebuild triggers, minimal reload strategy | `feature-world-update-reload.md` |
| What is done / what is left to build | `project-status.md` |
| Refactor / cleanup backlog (completed items + follow-ups) | `codebase-cleanup-audit.md` (archive: `codebase-cleanup-history.md`) |
| Doc ownership / anti-duplication rules | `README.md` § Doc rules |
| Example worlds and JSON configs | `example-worlds.md` |
| Rotation/direction coordinates (Euler, radians, caveats) | `direction-rotation-coordinates.md` |
| WebGPU backend, meshlet pipeline, fallback matrix, benchmark plan | `plan-webgpu-meshlet.md` |
| Physics force accumulation quirk | `feature-transformers.md` (resetAllForces) |
| Video textures on materials (transcode, picker, VideoTexture) | `feature-video-texture.md` |
| **Workspace** — unified behavior authoring (scripts + transformers + organize, migration plan) | `feature-workspace.md` |
| Entity search picker (filters, history, sidebar + workspace) | `feature-entity-search.md` |
| Collision-aware follow camera and overview | `feature-safe-follow.md` |
| Mobile keyboard controls and camera gestures | `feature-mobile-controls.md` |
| Dialogs, floating panels, resize handles, UI duplication audit | `feature-ui-infrastructure.md` |
| Canonical names — stages, bindings, param scopes, merge rules | `nomenclature.md` |
| Agent program–run–fix (transformers, probes, MCP) | `feature-agent-logic-verification.md` |
| Agent project setup (bundles, MCP dev, in-game attach) | `feature-agent-authoring-setup.md` |
| Self-driving **Player Car copy** in hunt_repair2 (status + `/improve-car`) | `improve-car-player-copy.md` |
| AV car stuck / jittering in a real world: deterministic runs, triggers, scene replay, pipe timing | `feature-av-lab.md` |
| Learned per-car route memory (Wegegedächtnis: graph of driven lanes + seen openings, waypoint via `av.carrot`) | `feature-av-route-memory.md` |
| Planned: area memory (tri-state occupancy grid + free regions, frontier push through unknown, waypoint via `av.carrot`) | `plan-av-occupancy-memory.md` |

## Tech stack (quick ref)

| Concern | Library |
|---|---|
| 3D rendering | Three.js |
| Physics | Rapier (`@dimforge/rapier3d-compat`) |
| UI | React + Vite |
| Script editor | Monaco |
| Persistence | IndexedDB (idb) + JSZip |
| Validation | Ajv (JSON Schema 2020-12) |
| Tests | Vitest + Playwright |

## Key source paths

```
src/
├── types/world.ts          # Entity, Shape, Vec3, Rotation types
├── config/theme.ts         # UI color/z-index tokens (prefer over scattered hex)
├── loader/loadWorld.ts     # World JSON → Three.js scene
├── physics/rapierPhysics.ts
├── runtime/renderItemRegistry.ts
├── runtime/sceneFrameLoop.ts  # Per-frame sim/render; semi-fixed accumulator helper (world `simulation` settings)
├── scripts/scriptCtx.ts    # ctx types and alloc
├── scripts/gameApi.ts      # backing for ctx
├── transformers/           # Transformer system
├── contexts/ProjectContext.tsx
└── components/SceneView.tsx  # Main render + game loop
```
