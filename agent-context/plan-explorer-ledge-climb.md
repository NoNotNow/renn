# Explorer ledge climb research and plan

## Findings

- The Australian Parkour Association's [climb-up technique guide](https://motricidadehumana.org/wp-content/uploads/2015/08/parkour-techniques-and-movements.pdf) (p. 15) describes anchored hands and split feet pressing against the wall, with leg drive initiating ascent and arm support completing it. This is coaching guidance for a real climb-up, not a measured timing curve.
- Croft, Schroeder and Bertram's [parkour wall-climb experiment](https://doi.org/10.1242/jeb.190983) measured ground and wall reaction forces and centre-of-mass motion. Their work-based model captured the horizontal-to-vertical transition, with intermediate run-up speed balancing positive and negative leg work. This supports keeping approach momentum and a leg push. It does not provide joint curves for a mantle.
- Epic's [Motion Warping documentation](https://dev.epicgames.com/documentation/en-us/unreal-engine/motion-warping-in-unreal-engine) describes aligning root motion with a target during a defined animation window, including a mantle hand-placement window. This supports anchoring contact to the measured ledge rather than playing a fixed translation.
- Rapier's [autostep documentation](https://www.rapier.rs/docs/user_guides/javascript/character_controller_stairs/) specifies grounded activation, a maximum height and minimum usable width. Autostep is a collision facility and does not provide hand contacts or a mantle pose.

## Proposed implementation

1. Preserve existing automatic low steps and ordinary jump behavior. On a fresh Up press near a blocked face, probe forward for the face, downward from above for a walkable top, and test capsule clearance and landing support. Reject excessive heights, ceilings, thin tops, and obstacles behind the player. Keep ordinary jump as fallback.
2. Store the contact point, face normal, target top, starting pose and progress. Use the existing physics owner to move the capsule on a bounded, collision-checked path. Align the approach to the ledge normal. Keep the target in support-local coordinates for moving supports if supported by the query API.
3. Animate approach and leg drive, reach to the fixed hand target, pull/push through the shoulders, tuck and bring a knee onto the top, then stand and settle into the existing gait. Drive pose from climb progress and actual target height. Preserve foot/hand anchors where reachable using limb IK and fade smoothly at entry and exit.
4. Abort safely on lost support, obstruction or reversal. Do not teleport through ceilings or walls. Keep legacy controllers unchanged unless opted in.
5. Test short and tall reachable ledges, running and standing approaches, ordinary jump without ledge, too-high/narrow/blocked tops, input release and reversal, and resumed gait. Inspect the explorer in the example world.

The timings and joint angles are tunable animation parameters, not measurements from these sources. The research does not supply a ready-made motion capture clip or universal formula.
