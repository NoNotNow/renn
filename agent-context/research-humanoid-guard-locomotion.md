# Humanoid guard locomotion

## Explorer lessons

- Drive gait phase from resolved movement, using the rig scale and signed forward travel. Blend walking and running with separate stride and contact profiles. Reset temporal state on discontinuities. See `src/runtime/characterAnimation.ts`.
- Keep the supporting sole fixed to the sampled surface, or in the moving support's local frame. Solve the leg toward the contact, allow the free foot to swing, and account for heel and toe roll. Reach limits constrain what can be planted. Turns and lateral steps need their own contact handling. See `src/runtime/explorerFootPlant.ts`, `src/runtime/explorerFootRoll.mjs` and `agent-context/research-explorer-gait.md`.
- Running has flight intervals, while walking typically has double support. Use distinct contact schedules and align body height and swing with them. See `src/runtime/explorerGaitProfile.json`, `src/runtime/explorerVerticalMotion.ts` and `agent-context/explorer-foot-research.md`.
- Add bounded torso and arm adjustments for actual travel and turning, and restore the base pose before applying the next offset. See `src/runtime/explorerBodyMotion.ts`.

## Applying the lessons to robots

Use each robot's own joint axes, limits, dimensions, stride, weight and movement style. Start with the existing articulated model and opt in per rig if contact solving is added. A heavy robot can have shorter, slower steps and a different torso response. Check whether a model is meant to hover before requiring foot contact.

The west and east Foundry sentinels share an articulated GLB. Their current gait uses displacement-driven `rennMotion` joint rotations, as defined in `scripts/generate-foundry-robot.mjs` and evaluated in `src/runtime/modelMotion.ts`. The Explorer's foot-contact solver is separate and does not automatically apply to these models.

## Investigating stiff gliding

The reported guard and route are unknown. Check the actual root displacement alongside hip and knee angles after loading the world from its document poses. Inspect whether motion is frozen, whether the body is static, whether a displacement is treated as a teleport, and whether the model has motion metadata. `src/runtime/renderItemRegistry.ts` and `src/runtime/modelMotion.ts` show the relevant update path. These are possible checks, not a confirmed cause.

For validation, measure planted-sole drift, swing clearance, reach and joint continuity during starts, stops, turns and pursuit. Preserve unrelated rigs and their defaults. Existing examples include `src/runtime/explorerFootPlant.test.ts`, `src/runtime/explorerRunning.integration.test.ts`, `src/runtime/explorerPivot.integration.test.ts` and `src/runtime/foundrySentinelPose.integration.test.ts`.
