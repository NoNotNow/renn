# Explorer walking and foot contact

## Scope

Implement a data-driven, reversible walk for the explorer in `self_hunt_rebuild` as the next step. Keep other rigs and games unchanged by making the new locomotion mode opt-in through rig metadata. Preserve vehicle, wake-up, idle, run, attention and braking behavior. The research is in [research-explorer-gait.md](research-explorer-gait.md).

## Current behavior

`scripts/generate-explorer.mjs` generates the explorer GLB with sinusoidal thigh, knee and foot rotations. Its +Z forward rig has hip, thigh, shin and foot bones. `src/runtime/characterAnimation.ts` advances the walk action using unsigned horizontal speed, so backward travel still plays forward. There is no foot planting. `renderItemRegistry.syncFromPhysics` supplies authoritative positions before render interpolation. The existing `raycast` returns distance and entity ID, but no surface normal. Existing arm contact IK in `characterAnimation.ts` provides a useful integration precedent.

## Proposed algorithm

Use a sampled, measured walking cycle as a prior, signed distance to drive its phase, and analytic two-bone leg IK with world-space contact anchors to enforce stance. Keep the data and its source, attribution, license, units, coordinate basis and processing script together. Select an explicitly redistributable motion recording after checking its terms. Retarget joint rotations using the source and explorer rest poses. Identify heel strike, toe off and swing from measured foot trajectories and velocities, then validate them visually. Preserve measured timing and interpolate quaternion samples with shortest-path slerp. Derive knee lift from the measured swing, including the advancing leg in either playback direction.

Let `f` be the actor's unit forward vector projected onto the horizontal plane, `delta` its resolved horizontal displacement, and `D` the calibrated distance per full cycle in world units. Update unwrapped phase by `phase += dot(delta, f) / D`; sample at `phase - floor(phase)`. Negative displacement therefore traverses the same samples backward. Do not advance on blocked movement or idle. Estimate signed displacement using a midpoint heading when turning; handle turning in place separately through planted-foot constraints. Derive `D` from the calibrated source stride and rig scale, and constrain stride adaptation to reachable leg lengths. Reset phase and anchors on teleports, respawns and vehicle transitions. Use the existing animation path when metadata is absent.

The reference can use periodic cubic interpolation of measured samples or a fitted Fourier series `q_j(u) = a_j0 + sum_k(a_jk cos(2πku) + b_jk sin(2πku))`. Fit coefficients from actual samples and choose the representation using held-out error and clearance tests. No measured coefficients have been extracted yet. Use the reference for knee bend and foot pitch, with contact constraints taking priority.

For each leg, during stance retain the world-space sole contact anchor captured at touchdown. During swing interpolate from release to a predicted next touchdown, with measured sole clearance and foot pitch; reverse the same contact schedule when phase decreases. Raycast downward for target height and surface normal, excluding the actor and sensors. Extend the physics query to return a normal where needed. On moving supports store the anchor in support-local coordinates and transform it back each step. Smooth transitions near contact boundaries while enforcing full weight in the interior of stance. Track heel and ball contact points separately during foot roll so that rotating the ankle cannot slide the sole. Reverse playback must traverse contact events in reverse order and retain anchors through a mid-stride reversal. Account for sole-to-ankle offset and align the foot to the support normal.

For hip `H`, ankle target `A`, segment lengths `a,b`, and unit direction `u=(A-H)/|A-H|`, clamp distance `d` into `(|a-b|, a+b)`. Set `x=(a²+d²-b²)/(2d)` and knee position `K=H+x*u+sqrt(max(0,a²-x²))*v`, where `v` is the projected, normalized forward knee pole perpendicular to `u`. Aim thigh and shin at the solved segments, convert world rotations into parent-local rotations, then orient the foot. Handle degenerate poles with the previous stable pole. Adjust pelvis height conservatively for reach; if constraints conflict, report residual error and release/replant safely. Exact no-slip is only possible for reachable contacts on known support surfaces.

Apply IK after mixer sampling and before attention offsets. Restore the previous additive pose before the next mixer evaluation to avoid drift. Use physics-step state for anchors and interpolate consistently for rendering. Suppress the solver during vehicle and get-up clips. Avoid applying walk IK to untagged rigs or running until a separately validated run solution exists.

## Implementation sequence

1. Acquire and verify a licensed source cycle, record provenance, build a reproducible extraction/retarget script and inspect the resulting leg trajectories. Add tagged leg bones, sole offsets, contact intervals and stride metadata to the explorer only.
2. Add a pure signed phase sampler and two-bone solver with unit tests. Test both directions, wraparound, segment lengths, unreachable targets and near-singular poles.
3. Add ground queries and per-character contact state, then integrate with the mixer and authoritative physics poses. Support flat ground first, then slopes, stairs and moving platforms. Reset on discontinuities and animation overrides.
4. Add deterministic headless tests using a freshly loaded world for each run. Measure stance sole world velocity and maximum anchor drift, swing clearance, contact transitions, forward/reverse sample symmetry, blocked motion, turns, variable speed, teleports and vehicle transitions. Record maximum and RMS contact drift in metres and relative contact speed in m/s. Establish tolerances from measured rig scale and solver precision, then enforce them in regression tests. Include final rendered transforms in the checks so interpolation cannot introduce visible sliding. Test unrelated GLB rigs and existing explorer vehicle/attention tests.
5. Regenerate `explorer.glb` and its dependent wake-up asset if rig metadata or tracks change. Verify the exported assets and run focused tests and typecheck. Inspect the explorer in File → Example Worlds → `self_hunt_rebuild` after reloading from document poses. Commit only owned files, push, and deploy after the implementation step.

## Acceptance

The advancing foot visibly clears the floor and the supporting sole stays fixed relative to its support within the measured tolerance. Walking backward decreases the same phase used for walking forward. A blocked actor does not march in place. Unreachable terrain produces a controlled fallback. Existing untagged rigs and vehicle/get-up animations retain their behavior.
