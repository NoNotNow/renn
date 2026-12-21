---
name: improve-car
description: Improve the autonomous car in self_hunt_flexible.
disable-model-invocation: true
---

# Improve car

Work on the fleeing AV in Self Hunt Flexible. Read
[`improve-car-self-hunt-flexible.md`](../../../agent-context/improve-car-self-hunt-flexible.md)
for scope, status and verification commands. Update its status and session log
after a working session.

## Scope

| Field | Default |
| --- | --- |
| World | `self_hunt_flexible` |
| Entity | `entity_1779823253285_brtkx1p` (Player Car copy) |
| Pipe | `global_av_autopilot` |
| Behavior | Flee tracked chasers while navigating obstacles and pursuing wanderer goals |

The same entity ID in `hunt_repair2` uses `pipe3`. Use that world only
when explicitly requested. Its tracker is
[`improve-car-player-copy.md`](../../../agent-context/improve-car-player-copy.md).

## Workflow

1. Read [AV Lab](../../../agent-context/feature-av-lab.md) and
   [AV Stack](../../../agent-context/feature-av-stack.md). Inspect the
   current world binding and stage source before changing behavior.
2. Follow [defined headless start](../../../.cursor/rules/agent-headless-defined-start.mdc).
   Reload the world and reset all entities to document poses before every run.
   Use the AV Lab with the focus entity and fixed seeds. Capture baseline
   metrics and inspect trajectories for the reported failure.
3. Diagnose the responsible stage or binding. Edit the global stage source
   under `public/global/transformers/` or the focus binding as appropriate.
   Check the impact on chasers sharing the pipe. Follow
   [the generic MCP rule](../../../.cursor/rules/agent-mcp-no-project-names.mdc)
   when using MCP. Keep world and entity IDs out of new application code.
4. Sync shipped stage code and example worlds with
   `npm run sync:global-pipeline` when changing global stages. Run the
   relevant regression tests and repeat the same headless runs. Compare
   aggregate results and inspect paths; use additional seeds when needed.
5. For a finished user-visible change, follow
   [deploy after each step](../../../.cursor/rules/deploy-after-each-step.mdc).
   Stage only owned files, commit, push and run `npm run deploy`. Report the
   commit, publication result and what to inspect in File → Example Worlds →
   Self Hunt Flexible. Agent-only documentation changes need no deploy.
6. Record results, remaining issues and verification commands in the tracker.

## Browser verification

Use [work-on-project](../work-on-project/SKILL.md) when interactive Builder
verification is needed. Export MCP-edited worlds to `public/exampleWorlds/`
following [the sync rule](../../../.cursor/rules/agent-mcp-example-world-sync.mdc).
Reset before each run and verify the actual path in Play.
