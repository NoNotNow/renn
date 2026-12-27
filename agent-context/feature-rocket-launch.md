# Rocket launch

Touching a rocket's support pedestal ignites it: ignition flash, ground smoke, a slow lift and a
hard acceleration into the sky, with local light, camera shake and a procedural rumble.

## World contract

The launch layer is discovered from world data. Nothing is hardcoded per world.

| Rule | Where | Default |
|------|-------|---------|
| Trigger collider | a `static` entity with an enabled collider whose **name** matches `/rocket support/i` | [`rocketLaunchRuntime.ts`](../src/runtime/rocketLaunchRuntime.ts) `DEFAULT_ROCKET_SUPPORT_PATTERN` |
| Launch vehicle | an entity that **draws a model** whose model id or entity id matches `/vehicle/i` | `DEFAULT_ROCKET_VEHICLE_PATTERN` |
| Pairing | each vehicle binds to the nearest support collider within 8 m; a support is claimed once | `SITE_PAIRING_RADIUS_M` |
| One-shot | a launch runs once per site per scene load; `reset()` returns the vehicle to its pad pose | `igniteRocket` |

Both patterns can be overridden through `createRocketLaunchRuntime({ supportPattern, vehiclePattern })`.

In `self_hunt_rebuild` the three Nocturne Launch Basin sites are `aurora-vehicle-west|east|south`
bound to `nocturne_district_00400` (**Rocket support**). Drive onto the pedestal under a rocket.

## Split model

The basin used to draw one `aurora-launch-vehicle` GLB containing pad, service gantry and vehicle,
so moving it would have moved the whole installation. [`scripts/generate-spacecraft.mjs`](../scripts/generate-spacecraft.mjs)
now exports three models from one build:

- `aurora-rocket` — unchanged combined model, still used by the `spacecraft_gallery` showcase
- `aurora-launch-installation` — pad and service gantry, stationary
- `aurora-vehicle` — rocket body only, `static` and `colliderEnabled: false`, moved by the launch layer

Placement follows the loader's normalisation. A model is re-centred on its own bounds and drawn with
`modelScale` equal to its largest dimension, so a model-space point `m` lands at `P + (m - c)` for
entity position `P` and bounds centre `c`. Each part therefore sits at
`Ppart = Pfull + (cPart - c)` with `modelScale = Dpart`.

The generator enforces the two invariants the runtime relies on: the vehicle's tallest dimension must
be its height (so the engine exit is half a vehicle height below its centre), and the two parts'
combined world AABB must match the full rocket within 1e-3. Any future remodel of `rocket()` fails
loudly instead of rendering offset.

## Timeline

Constants live in [`rocketLaunchSim.ts`](../src/runtime/rocketLaunchSim.ts).

| Phase | Window | Vehicle | Effect |
|-------|--------|---------|--------|
| `ignition` | 0 – 0.3 s | held on the pad | white-orange flash, light ramps to full |
| `spool` | 0.3 – 1.5 s | held on the pad | flame to 25 m, ground smoke spreads sideways |
| `liftoff` | 1.5 – 3 s | 0 → 6 m/s, ~3 m up | plume revealed, the weight reads here |
| `ascent` | 3 – 8 s | 6 → 180 m/s, ~290 m up | hard acceleration, persistent trail |
| `farewell` | 8 – 20 s | to 900 m/s, out of sight | trail thins, remaining smoke disperses |
| `spent` | after 20 s | — | launch frozen, particles live out their lives |

Height is integrated from the speed curve, so the motion is identical at any frame rate the
semi-fixed loop produces. Thrust fades over 9 – 14 s and the light over 6 – 11 s.

## Modules

| File | Role |
|------|------|
| [`rocketLaunchSim.ts`](../src/runtime/rocketLaunchSim.ts) | pure timeline: phases, speed curve, thrust/glow/flame, camera trauma, shake noise |
| [`rocketLaunchRuntime.ts`](../src/runtime/rocketLaunchRuntime.ts) | site discovery, contact watch, vehicle posing, plume and audio driving, camera shake |
| [`rocketLaunchAudio.ts`](../src/runtime/rocketLaunchAudio.ts) | filtered noise + sub-bass WebAudio rumble, silent when the browser has no audio stack |
| [`fx/particleSystem.ts`](../src/runtime/fx/particleSystem.ts) | reusable instanced billboard particles, one draw call, preallocated, free-list recycled |
| [`fx/smokeTexture.ts`](../src/runtime/fx/smokeTexture.ts) | deterministic noise-broken sprite atlas entry |
| [`fx/rocketPlume.ts`](../src/runtime/fx/rocketPlume.ts) | fire + smoke + light + engine core for one vehicle |

The particle system is the foundation for other effects (explosions, dust, chimneys, vehicle
exhaust): construct a `ParticleSystem` with a capacity, texture and blending, add `object` to the
scene once, then `spawn()` per frame and `update(dt)` from a per-frame hook.

## Frame-loop integration

`runSceneFrame` takes an optional `effects` port (`SceneFrameEffects` in
[`sceneFrameLoop.ts`](../src/runtime/sceneFrameLoop.ts)):

```
physics step → syncFromPhysics → effects.update(dt) → camera → culling → render
                                                          ↑ beginRender(cam)
                                                          ↓ endRender(cam)
```

`beginRender`/`endRender` bracket the main pass only, so a camera shake offset never reaches the
rear-view mirror pass, the CSS2D labels or the next frame's camera update. The runtime is created and
disposed with the frame loop in
[`sceneRuntimeSessionFrame.ts`](../src/runtime/sceneRuntimeSessionFrame.ts), which is what makes a
world restart put every rocket back on its pad.

## Tuning knobs

| Knob | Location | First-pass value |
|------|----------|------------------|
| Flame capacity / smoke capacity | `rocketPlume.ts` | 800 / 600 |
| Emissive core size, light intensity curve | `rocketPlume.ts` | `scale² * 0.6`, decay 2, range `scale * 10` |
| Camera shake radius and amplitude | `rocketLaunchTrauma` (90 m), `shakeOffsetInto` (±0.25 m at full trauma) |
| Rumble master gain | `rocketLaunchAudio.ts` | 0.5 |

## Verification

```
npx vitest run src/runtime/rocketLaunch src/runtime/fx   # timeline, runtime, effect and audio units
npx vitest run src/runtime/rocketLaunch.integration.test.ts   # real Rapier contact → launch → lift
npx vitest run src/runtime/rocketLaunchWorldBinding.test.ts   # shipped world binds three sites
node --test scripts/spacecraft-models.test.mjs                # split models keep the same world AABBs
node scripts/generate-spacecraft.mjs                          # regenerate, then confirm a clean diff
```

## Known limits

- The particle shaders compile on a real driver, but jsdom cannot render: a browser run is still the
  only way to judge how the smoke and flame look.
- Audio starts on the first audible frame; a browser that has not seen a user gesture stays silent.
- The tilt of a real rocket (gravity turn) is deliberately not modelled: the vehicle climbs straight.
- Support pedestals must keep `colliderEnabled` on. A sensor or a disabled collider produces no
  contact manifold, and the runtime polls contact manifolds rather than collision events.
