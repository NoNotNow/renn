# Collision-aware follow camera

In Builder, open the Camera panel and enable **Adaptive camera**. Expand **Adaptive camera settings** to adjust responsiveness, movement lookahead, obstacle release delay and overview height. The settings are saved with the world. The switch is active with Control **Follow** and Mode **Third person**. Other modes retain their usual behavior. Reset adaptive settings restores the original tuning values.

Set `world.camera.safeFollow` to `true` with `control: "follow"` and
`mode: "thirdPerson"` to enable the swept camera. Other camera modes and
worlds retain their existing behavior.

In play, press **V** to toggle the elevated corner overview. The camera holds
its selected world-space position and looks toward the player. It selects a
new corner when the player moves out of range or the sightline stays blocked.
It uses the same collision checks as the normal view and can move closer under
cover. Mouse orbit and zoom remain available in the normal view.

The camera sweeps a sphere enclosing its near plane against opaque world
meshes, checks the sightline to the followed entity and slides along contacts.
The normal view follows the player's current position and orientation each
frame. It keeps its chosen framing while the player remains visible and the
camera can move safely. Brief interruptions at edges do not trigger a new view.
When player rotation presses the camera against a wall, the camera slides
along the surface and eases rotation until the preferred position is reachable.
Once the path to the character's aligned view stays clear, the camera eases back
into alignment. If the aligned destination stays clear but a wall blocks camera
travel, the camera can jump to that destination. Orbit and zoom input can change
the view directly. Filtered
movement provides bounded lookahead for obstacle checks.

Blocked-view searches and recovery trail searches run in small batches across
frames. Sweeps also skip groups of triangles outside the swept volume, reducing
the work needed around detailed scenery.

The Sky Steps example enables this setting in
`scripts/generate-sky-steps.mjs` and its shipped world document.

Optional `world.camera.adaptiveFollow` values are `smoothing` (3–20, default 9; higher responds faster), `lookAhead` (0–0.4 seconds, default 0.12), `recoveryDelay` (0–1 seconds, default 0.25), and `overviewHeight` (5–40 world units, default 16). Worlds without `safeFollow` remain unchanged until enabled.

## Character fade near the lens

`world.camera.fadeFollowCharacter` fades the followed character when the
third-person camera comes close enough to clip its surface. The Camera panel
exposes it as **Fade followed character**. It defaults to off and only applies
to Control **Follow** with Mode **Third person**. Turning it off restores the
original materials. Sky Steps opts in through its generator and world document,
next to `safeFollow`.

## Follow target offset

The Camera panel's **Follow target offset** shifts the focus point in world
coordinates for all follow modes. The default is `[0, 0, 0]`. Camera placement,
the entity position and collision checks remain unchanged. First person uses a
focus point ten world units along the current viewing direction before applying
the offset. The setting is stored as `world.camera.followTargetOffset`.
