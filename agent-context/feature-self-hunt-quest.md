# Self Hunt quest

The canonical playable scene is [self_hunt_rebuild](../public/exampleWorlds/self_hunt_rebuild/world.json). The [story](../public/exampleWorlds/self_hunt_rebuild/STORY.md) describes the full arc and the [TODO list](../public/exampleWorlds/self_hunt_rebuild/TODO.md) tracks what remains.

## Play

Open **File → Example Worlds → self_hunt_rebuild**, then Play. The astronaut starts beside the wreck at the edge of the boulevard. Follow the avenue north through the Kitsune district to the fox shrine. Approach the white fox and collect the gold key by walking close to it. The fox leads back over the bridge and waits if the astronaut falls behind. Approaching Plaza Coupe with the key transfers control to the car. Cycling back to the astronaut with the Game HUD avatar controls exits beside the car.

Eight cyan navigation instruments sit on small shrines in the outer villages. Approach them on foot or in the car in any order. A message shows the collected count. Fixed labels on the Game Hub map identify the crash site, fox shrine and village shrines.

Progress is held in the running world and resets on reload. Map labels identify fixed sites even after collection. Objective messages are temporary. The Foundry seal, machine control, coupling transport, rocket installation and launch, ISS docking, ending and persistent progress remain open.

The fox follows the road and bridge using downward ground rays and checks forward clearance before each move. It waits when the way is blocked. Its route uses the authored bridge crossing.

The vehicle transition hands control over cleanly. Stepping out leaves the astronaut facing away from the car, so the forward key walks off instead of into the chassis; the direction follows the door and seat markers, so a right-hand door works too. Keys still held while walking are ignored for the vehicle until they are released, so boarding while moving does not arrive as throttle and steering. The astronaut walks up the 0.42 m plaza kerb because its `characterController.maxStepHeight` is 0.45.

## Authoring

- [Fox generator](../scripts/generate-white-kitsune.mjs) exports a white, red-tipped kitsune with nine independent tail pivots, head and leg motion. It uses Renn's `rennMotion` node extras. The entity must remain kinematic for motion to advance.
- [Wreck generator](../scripts/generate-hunt-wreck.mjs) exports the grounded spacecraft.
- [Navigation generator](../scripts/generate-hunt-navigation.mjs) exports the collectible instrument.
- [Encounter scripts](../scripts/self-hunt-gameplay.mjs) and [navigation scripts](../scripts/self-hunt-navigation.mjs) are embedded in the world. The install scripts are one-time installers and reject an already installed world. When changing a script, update its embedded definition and run the world synchronization test.

## Verification

- `node --test scripts/self-hunt-{gameplay,navigation,world}.test.mjs` checks encounter state, all eight pickups and world bindings.
- `npx vitest run src/utils/worldMap.test.ts src/test/scenarios/self-hunt-quest.integration.test.ts` checks map labels, GLB motion, physics-backed guide movement and avatar transfer from freshly loaded poses.
- `npx vitest run src/test/scenarios/self-hunt-vehicle-transition.integration.test.ts` drives the real pipeline (Rapier, registry, avatar session, script runner, authored GLBs): the astronaut walks off after exiting, and a held walking key does not set the parked car drifting.
- `npx vitest run src/test/scenarios/explorer-step-curb.integration.test.ts` walks the authored explorer against the 0.42 m plaza slab and fails if the kerb blocks it again.
- `npx tsc --noEmit -p tsconfig.app.json --incremental false` checks application types.
- `npx vitest run src/test/scenarios/self-hunt-fox-route.integration.test.ts` replays the route against the world's static primitive colliders and checks bridge height and arrival. Mesh and moving colliders are outside this replay.
- The fox was visually inspected from front and side using Chromium with Renn's articulated-model normalization. [Front](../docs/self-hunt/white-kitsune-preview.png) and [side](../docs/self-hunt/white-kitsune-side.png) previews show the white coat, red tips and gold details. These are isolated model renders.
- The full Vitest baseline before this change reported 43 failed files, 434 passed and 22 skipped, with 251 failed tests, 4403 passed and 86 skipped. Failures included existing policy evolution, AV scenarios and a dropdown test.
- The full rerun added one failure from the guard test expecting the old landing coordinates. The test now checks the authored spawn position and passes in the focused rerun.

## Crash-site wake-up

The explorer starts west of the wreck at `[21, 1.055, 68]`, facing the crash site. The initial pose lies on the back and holds until a fresh keyboard press in Play. The 2.65-second GetUp clip then moves through seated and crouched poses into Idle. Character movement resumes after the clip finishes. A guard-hit respawn returns to the same position.

- [Animation generator](../scripts/generate-explorer-wakeup.mjs) adds the clip to the committed explorer rig without changing its geometry. Run `node scripts/generate-explorer-wakeup.mjs` to regenerate the separate wake-up asset.
- [Visual preview](../docs/self-hunt/explorer-wakeup-preview.png) shows five sampled poses rendered in Chromium with the model normalization used by Renn.
- `node --test scripts/self-hunt-wakeup.test.mjs` checks the spawn, respawn and animation bindings.
- `npx vitest run src/runtime/characterWakeUp.test.ts src/runtime/characterAnimation.test.ts src/runtime/characterAttention.test.ts` checks playback and blending. `npx vitest run src/runtime/sceneRuntimeWakeUpKey.test.ts` checks keyboard handling.
- `npx vitest run src/runtime/characterWakeUp.integration.test.ts` checks the movement lock with Rapier.

## Builder preview and wreck orientation

In Builder, select the astronaut and press a key to preview GetUp. If no character is selected, the current avatar or the world camera target is used. Preview works with physics disabled. Text fields and browser shortcuts do not trigger it.

The wreck declares its authored Y-up axis so import preserves its horizontal hull. [Chromium comparison](../docs/self-hunt/wreck-orientation-preview.png) shows the old and corrected imports using Renn's axis conversion. The preview uses an isolated scene with a ground grid.

Run `npx vitest run src/runtime/characterWakeUp.integration.test.ts src/runtime/sceneRuntimeWakeUpKey.test.ts src/test/scenarios/self-hunt-wreck-orientation.test.ts` to verify Builder playback and the imported bounds.
