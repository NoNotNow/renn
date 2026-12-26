# Handoff — transformer compute and framework scheduling

Status: implemented locally and merged into main; final broad regression verification and live publication are not confirmed in this chat. Current checkout when this note was written: main at 41689b74.

## User goal

Make Renn smooth on phones by reducing transformer compute and spreading independent work across animation frames. Scheduling belongs to the framework, separate from code-defined parameters. Every transformer (including built-in presets) and pipeline node must have scheduling controls that apply recursively, with per-child overrides and reset to inherited settings. Use cheap Luna workers, flat parallelism for disjoint work, and keep the coordinator's context small.

## Work already done

- Fixed frame timing aggregation across physics catch-up steps. Optimized occupancy tile reads, stale scans, hidden visualization, and redundant region scan.
- Self Hunt Flexible focus car: grid search interval 0.1 → 0.3 s. Six-seed health passed; catches 1→0, trouble frames 30→0; headless p95 21.28→12.94 ms. Other cars/settings unchanged.
- Frame scheduling: stable entity phase, once per selected animation frame, held continuous outputs, accumulated dt, optional deadline and urgent control bypass. The frame-cadence trial had no catches/trouble in two 1800-step seeds; default remains opt-in because rate and driving quality can change.
- Separated framework scheduling from script parameters. Scheduling tab in node Configure, shared by custom and built-in stages and pipe nodes. Model supports scheduling and scopeScheduling, recursive per-field inheritance, node reset, legacy settings compatibility, scope remapping during node moves, and library/schema synchronization. Implementation checkpoints efbda72b, 4c0d2464, ff86df1d are present on main.

## Read before further work

- [Transformer compute budget and benchmark results](transformer-compute-budget.md)
- [Framework scheduling model and usage](feature-transformers.md#framework-scheduling)
- [Self Hunt Flexible status](improve-car-self-hunt-flexible.md)
- [UI infrastructure](feature-ui-infrastructure.md), [repo rules](../AGENTS.md), and updated [cost-first orchestration skill](../.agents/skills/orchestrate/SKILL.md).
- Runtime: `src/transformers/transformerExecutionScheduler.ts`, `src/transformers/transformerRegistry.ts`, `src/transformers/customCodeTransformer.ts`.
- Model/edit: `src/utils/transformerScheduling.ts`, `pipeStageResolve.ts`, `schedulingScopeRemap.ts`, `pipeNavMutations.ts`; `world-schema.json`.
- UI: `src/components/params/SchedulingForm.tsx`, `src/components/workspace/pipeNav/PipeConfigDrawer.tsx`, `src/components/workspace/TransformerPipelineHorizontal.tsx`.

## Remaining verification / queue

1. Establish current HEAD and avoid touching unrelated assets or orchestration skill edits. Previous local logs under /tmp are unavailable in the current host session.
2. Last confirmed framework batch: app typecheck and production build passed, 280 focused tests passed, then 61 mutation tests passed including new cross-parent move coverage. Full suite was interrupted/handed off before final results; a newly failing WorldPanel.test.tsx appeared while it was running, cause unconfirmed. Compare current failing tests to relevant baseline on this checkout. Last confirmed pre-framework suite had 3,866 passed, 98 failed, 82 skipped; known failures include training data and sandbox IPC/listen. Do not claim a clean full suite.
3. Run focused scheduling model, mutation, runtime, registry and Workspace tests; check scheduling on root, nested pipe, preset, custom stage, linked/copy nodes, reset and live updates. Test actual phone FPS only if a device is available. Preserve full-rate safety/controls unless explicitly configured.
4. Commit selectively if there are new changes and follow deployment rules. An earlier auto-review denied push/publication to GitHub NoNotNow/renn pending explicit authorization; do not bypass it. Verify current remote/deployment status before any live-site claim.

RISK: frame scheduling is cooperative and cannot interrupt a slow synchronous invocation. Default schedules remain unchanged. Actual phone FPS and the latest full regression outcome remain unverified. Keep unrelated asset and generated-file churn out of owned changes.
