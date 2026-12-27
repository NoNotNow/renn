# Character and kinematic vehicle movement

Set `bodyType` to `kinematic` and choose **Physics → Movement** in Builder.
Direct kinematic movement remains the default. The character controller uses the
entity's existing collider and resolves each requested `setPose` against Rapier
before the fixed physics step. Gravity continues when no transformer requests a
pose. Use a simple capsule or box for an animated character.

The controller supports wall sliding, ground snapping, slopes, and automatic
steps. Distances use world units and `maxSlopeAngle` uses radians in JSON.
`gravityScale` defaults to 1. Animation uses resolved horizontal displacement.
Authored GLTF locomotion clips are blended with idle clips when available.
Existing procedural model motion also uses the resolved position.
When a separate Run or Sprint clip exists, locomotion blends into it between
2.5 and 4 m/s. Playback rate follows movement speed.

The kinematic vehicle mode shares collision resolution, limits yaw with
`maxTurnRate` in radians per second, and projects travel onto the forward axis.
It defaults to no automatic steps and a 30-degree maximum slope. Dynamic vehicles
with suspension keep their existing rigid-body physics.

## Collision groups

Membership and filter are 16-bit masks. Automatic membership uses environment
1, character 2, vehicle 4, dynamic 8, kinematic 16, and trigger 32. The default
filter is 65535. Both colliders must accept the other's membership. A trigger
sensor reports overlaps and does not obstruct character movement.

## Verification

Reload `self_hunt_rebuild` from **File → Example Worlds** before each run.
The west Foundry sentinel and Nox Hollow vine guard opt in. Building collision
proxies remain enabled and decorative meshes remain non-colliding.

Run the focused tests with `npx vitest run src/physics/characterMovement.integration.test.ts src/physics/characterController.test.ts`.
The synthetic scaling benchmark is opt-in with
`RENN_CHARACTER_BENCH=1 npx vitest run src/physics/characterMovement.benchmark.test.ts`.
It measures command submission and physics steps for 10, 50, 100, and 250
moving characters without rendering.

Navigation meshes and crowd avoidance remain future work. The controller
resolves physical movement and does not find routes around obstacles.

## Mouse and trackpad steering

Click the renderer canvas while controlling a kinematic character in a follow,
third-person, or first-person camera to capture the pointer. Horizontal mouse or
trackpad movement turns the character through the `look_yaw` action, expressed in
signed radians per second. Movement transformers add `look_yaw * dt` to yaw.
Vertical movement adjusts camera pitch. Captured horizontal two-finger scrolling
also turns the character. Escape releases capture. Changing avatars, entering
editor navigation, pausing, leaving the window, or unmounting also releases it.

The explorer in `self_hunt_rebuild` uses W/S to move, A/D to turn, and Shift to
sprint at 8 m/s. Its model is rotated to match the engine's forward direction,
so the third-person camera follows behind it. The provisional spawn is near the
central shrine until the crashed spacecraft is placed.
