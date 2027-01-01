# Collision-aware follow camera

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
The camera and look target use damped motion. Filtered movement provides
bounded lookahead during climbs. Obstruction release is delayed and eased to
reduce flicker around edges.

The Sky Steps example enables this setting in
`scripts/generate-sky-steps.mjs` and its shipped world document.
