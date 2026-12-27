# Rocket launch

Touching a rocket's support pedestal ignites it: ignition flash, ground smoke, a slow lift and a
hard acceleration into the sky, with a cinematic camera, local light, camera shake and a procedural
rumble.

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
| `ignition` | 0 – 0.3 s | held on the pad | fire and ground smoke already burning on the first frame, white-orange flash, light ramps to full |
| `spool` | 0.3 – 1.5 s | held on the pad | full thrust by 0.9 s, flame at 25 m, ground smoke spreads sideways |
| `liftoff` | 1.5 – 3 s | 0 → 6 m/s, ~3 m up | plume revealed, the weight reads here |
| `ascent` | 3 – 8 s | 6 → 180 m/s, ~290 m up | hard acceleration, persistent trail |
| `farewell` | 8 – 20 s | to 900 m/s, out of sight | trail thins, remaining smoke disperses |
| `spent` | after 20 s | — | launch frozen, particles live out their lives |

Height is integrated from the speed curve, so the motion is identical at any frame rate the
semi-fixed loop produces. Thrust starts at `ROCKET_IGNITION_THRUST` (0.32) rather than zero, so the
plume is visible the instant the car touches the pedestal, reaches full power at 0.9 s, then fades
over 9 – 14 s; the light fades over 6 – 11 s.

## Modules

| File | Role |
|------|------|
| [`rocketLaunchSim.ts`](../src/runtime/rocketLaunchSim.ts) | pure timeline: phases, speed curve, thrust/glow/flame, camera trauma, shake noise |
| [`rocketLaunchRuntime.ts`](../src/runtime/rocketLaunchRuntime.ts) | site discovery, contact watch, vehicle posing, plume and audio driving, camera shake |
| [`rocketLaunchAudio.ts`](../src/runtime/rocketLaunchAudio.ts) | filtered noise + sub-bass WebAudio rumble, silent when the browser has no audio stack |
| [`fx/particleSystem.ts`](../src/runtime/fx/particleSystem.ts) | reusable instanced billboard particles, one draw call, preallocated, free-list recycled |
| [`fx/smokeTexture.ts`](../src/runtime/fx/smokeTexture.ts) | deterministic noise-broken sprite atlas entry |
| [`fx/rocketPlume.ts`](../src/runtime/fx/rocketPlume.ts) | fire + smoke + light for one vehicle |

The plume draws over the world: both systems run with `depthTest: false` and a render order of
1000/1001. A depth-tested billboard whose centre sits behind the pad is clipped into a hard straight
edge, which reads much worse than smoke that covers the tower it is actually engulfing.

The particle system is the foundation for other effects (explosions, dust, chimneys, vehicle
exhaust): construct a `ParticleSystem` with a capacity, texture and blending, add `object` to the
scene once, then `spawn()` per frame and `update(dt)` from a per-frame hook.

## Launch camera

The shot is taken over automatically when a launch ignites, as long as the game camera is within
420 m of the pad. It is a real cinematic cut, not an orbit offset:

- **Pivot** rides the climbing vehicle (`pad + height + 0.45 × vehicle height`), so the rocket stays
  centred in frame the whole way up.
- **Distance** grows with the climb (`75 m + 0.55 × height`), so the rocket shrinks instead of
  filling the screen — that is what lets it disappear into the sky.
- **Height** rises as `9 m + 0.16 × height`: the camera climbs too, so the pad stays in shot early on
  and the view tilts up progressively.
- **Azimuth** is taken once from wherever the player was already looking, then drifts 0.028 rad/s so
  the shot is never a static tripod.
- **Entry** eases in over 0.55 s, the shot holds until 12.5 s, and **release** eases back over 1.6 s.

The camera is fully independent of the car: the pose the shot starts from is frozen when it begins, so
the entry blend cannot inherit the car's movement, and during the hold the pose comes from the pad and
the vehicle alone.

The shot ends early only on a **fresh** drive press after a 1 s grace period, so the key the player was
already holding to reach the rocket does not cut the shot; release and press again to leave.

## Frame-loop integration

`runSceneFrame` takes an optional `effects` port (`SceneFrameEffects` in
[`sceneFrameLoop.ts`](../src/runtime/sceneFrameLoop.ts)):

```
physics step → syncFromPhysics → effects.update(dt)
            → camera controller → effects.applyCamera(cam, { cancelPressed })
            → culling → render (beginRender → render → endRender)
```

`applyCamera` runs after the controller has placed the camera and before the culling pass, so the
cinematic view drives what is actually drawn. `endRender` restores the controller's own pose (shake
first, then the takeover), so a frame never leaks into the mirror pass, the editor's saved free pose
or the next camera update. The runtime is created and disposed with the frame loop in
[`sceneRuntimeSessionFrame.ts`](../src/runtime/sceneRuntimeSessionFrame.ts), which is what makes a
world restart put every rocket back on its pad.

## Tuning knobs

| Knob | Location | First-pass value |
|------|----------|------------------|
| Flame capacity / smoke capacity | `rocketPlume.ts` | 800 / 600 |
| Light intensity curve | `rocketPlume.ts` | `scale² * 0.6`, decay 2, range `scale * 10` |
| Emission rates (flame, ground smoke, trail, flash) | `rocketPlume.ts` | 90 + 420·thrust, 70 + 150·thrust, 30 + 95·thrust per second |
| Plume draw order | `rocketPlume.ts` | `depthTest: false`, renderOrder 1000 (smoke) / 1001 (flame) |
| Thrust at ignition, time to full power | `rocketLaunchSim.ts` | 0.32, full by 0.9 s |
| Camera shake radius and amplitude | `rocketLaunchTrauma` (90 m), `shakeOffsetInto` (±0.25 m at full trauma) |
| Launch camera distance/height/climb, entry/hold/exit, azimuth drift | `rocketLaunchCamera.ts` |
| Camera takeover range | `CINEMATIC_MAX_DISTANCE_M` (420 m) in `rocketLaunchRuntime.ts` |
| Rumble master gain | `rocketLaunchAudio.ts` | 0.5 |

## Verification

```
npx vitest run src/runtime/rocketLaunch src/runtime/fx   # timeline, runtime, camera, effect and audio units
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
- Everything the plume draws is a soft billboard. An additive emitter mesh at the engine was tried
  once and removed: a mesh has a silhouette, so it read as a bright disc with a hard edge.
- Because the plume ignores the depth buffer, smoke also covers geometry that is genuinely in front
  of it. That is the accepted trade: the alternative draws hard straight cut lines through the cloud.
- During the takeover the main pass and the culling pass use the cinematic camera; the rear-view
  mirror and CSS2D labels are drawn after `endRender`, so they keep the game camera.
- Support pedestals must keep `colliderEnabled` on. A sensor or a disabled collider produces no
  contact manifold, and the runtime polls contact manifolds rather than collision events.
