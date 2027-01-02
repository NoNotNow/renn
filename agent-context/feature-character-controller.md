# Character and kinematic vehicle movement

Set `bodyType` to `kinematic` and choose **Physics → Movement** in Builder.
Direct kinematic movement remains the default. The character controller uses the
entity's existing collider and resolves each requested `setPose` against Rapier
before the fixed physics step. Gravity continues when no transformer requests a
pose. Use a simple capsule or box for an animated character.

The controller supports wall sliding, ground snapping, slopes, and automatic
steps. Distances use world units and `maxSlopeAngle` uses radians in JSON.
`maxStepHeight` defaults to 0.3 and is authored per entity, so a world raises it
only for the characters that need it. The astronaut of `self_hunt_rebuild` uses
0.45: the plaza is a 0.42 m slab, while the 0.6 m courtyard walls stay walls.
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
signed radians per second. Movement transformers add `look_yaw * dt` to the
heading derived from `input.quaternion`, then wrap it into −π…π. Reading only
`input.rotation[1]` is unsafe because XYZ Euler conversion folds that component
at ±90° and transfers the remaining rotation to X/Z.
Vertical movement adjusts camera pitch. Captured horizontal two-finger scrolling
also turns the character. Escape releases capture. Changing avatars, entering
editor navigation, pausing, leaving the window, or unmounting also releases it.

The explorer in `self_hunt_rebuild` uses W/S to move and A/D to turn. Holding
Shift walks at 1.8 m/s. All Explorer variants run at up to 8 m/s.
The Explorer walking transformer opts into `characterMotion.explorerAssist`.
Below 4 m/s, a direct approach to a drop stops about 0.22 m from the lip.
Keeping the same command held after this stop keeps the Explorer safe. Release
and press movement again to step over the lip. The override clears once the
Explorer moves away, jumps, or loses support. During a faster direct run,
holding movement through the edge allows a run-off. Releasing it while still
supported shortens the braking stride near the drop. `characterMotion.explorerDrive`
distinguishes held movement from the walking transformer's residual speed.
The edge guard and takeoff planner follow successive stair treads in both
directions. For a taller step down they check for another tread ahead or
behind before treating it as stairs. Along a walkway or stairs, support
probes steer shallow approaches inward
by up to 12°. A running jump can turn up to 12° at takeoff for a supported
landing across a gap. At running speed, pressing Up within 0.30 seconds
(up to 2.4 m) of a drop commits the Explorer to the lip. The final grounded
stride ends about 8 mm inside the edge. Takeoff preserves running speed
unless a nearer landing requires a shorter jump. In that case the Explorer
also pauses briefly on touchdown before resuming forward movement.
A fresh Up press within 0.12 seconds of running over the lip still jumps.
The controller aims from the measured edge, then accounts for distance
already travelled and height lost so the character continues from her
current pose. This grace period is single-use and excludes ordinary jumps.
Release Up and tap it again during the last 0.20 seconds of descent to
chain jumps. This skips the landing pause, carries horizontal momentum and
looks ahead up to 0.60 seconds (4.8 m at full speed) for the next lip.
The next takeoff independently checks landing distance and direction.
Holding Up does not queue a jump. Running starts
immediately at up to 7.2 m/s² and tapers near the target speed. The model is rotated
to match the engine's forward direction,
so the third-person camera follows behind it. The provisional spawn is near the
central shrine until the crashed spacecraft is placed.

## Steering and camera rotation math

The registry supplies the native physics quaternion `[x, y, z, w]` on each
transformer step. For an upright character, heading is
`atan2(2*(w*y + x*z), 1 - 2*(x*x + y*y))`. This comes from projecting the rotated
local −Z forward vector onto the ground plane. The next heading is
`atan2(sin(h + angularRate*dt), cos(h + angularRate*dt))`. Ground movement is
`speed*dt * [-sin(h), 0, -cos(h)]`. External pose resets take effect on the next
step because heading is read from the current quaternion.

The first-person camera composes `Qentity * Ry(yaw) * Rx(pitch)`. The equivalent
local forward vector is `[-sin(yaw)*cos(pitch), sin(pitch), -cos(yaw)*cos(pitch)]`.
Pitch therefore remains independent of horizontal heading. Total pitch, including
the default upward angle, is clamped to ±89°. Orbit cameras apply the same bound
after including their base elevation `atan2(height, radius)`. Overshoot is discarded
so reverse input works immediately. A yaw-preserving quaternion basis also handles
an exact vertical view caused by camera position smoothing.

`src/test/scenarios/character-steering.integration.test.ts` exercises the shipped
movement code through the real registry and Rapier for 960 steps, including
keyboard/mouse turning, both directions, walking, and an external pose reset.
The measured maximum errors are 0.00000234 rad in heading and 0.00000608 m in
position. `src/camera/cameraController.test.ts` checks 5,047 analytic first-person
directions over two revolutions and seven elevations. Maximum direction-vector
error is 9.31e-16, with quaternion length error below 2.23e-16. Regression checks
also cover pitch saturation, immediate reversal, invalid samples, and avatar
camera restoration. Editor free-flight keeps its existing unrestricted rotation.

## Running stops

Releasing movement ramps the braking acceleration up and then tapers it near
rest. At 60 Hz on flat ground, a full-speed run reaches 99% of top speed in about
1.03 s. Braking from top speed takes about 1.23 s and 1.45 m until velocity is
clamped to zero. A new direction immediately redirects acceleration.
When W and S overlap, the most recently pressed key takes priority. Releasing
it restores the key still held. Reversals continue through zero without a stop
interval. Collision resolution still applies.

Rigs can opt into a small additive recovery lean with
`characterRig.brakingLean` and tagged `spine`, `chest`, `leftUpperArm` and
`rightUpperArm` bones. The runtime detects a loss of actual running speed,
including collisions, and springs the torso and arms back to the mixer pose.
Walking stops do not trigger the stumble. Tests cover recovery and braking
distance in `characterBraking.test.ts` and `character-steering.integration.test.ts`.

## Humanoid arms and attention

The explorer GLB is generated locally by `scripts/generate-explorer.mjs`.
Clavicles, upper arms, forearms, wrists, and elbow sleeve helpers have independent
bones. Forearms bend about a fixed anatomical hinge axis. Each sleeve helper
rotates by half the elbow angle to retain volume at the fold. Elbow flex is about
approximately 12–25° idle, 9–49° walking, and 63–100° running in local hinge
rotation. Running uses a slightly smaller forward shoulder swing and a lower
peak elbow bend to keep the hands from rising too high. Shoulder swing
opposes the legs. Elbow flexion peaks after the forward shoulder swing, and
wrist motion follows with a slight phase delay. The sleeve helper follows half
the elbow angle. `src/test/scenarios/explorer-animation.test.ts` checks the
exported GLB for sufficient elbow excursion and matching sleeve rotation.

The walking thigh swings farther forward and the knee bends during the
forward recovery phase. The example world's walk speed is 1.8 m/s. A rig may
set `characterRig.walkReferenceSpeed` to calibrate playback cadence and the
walk-to-run blend. Rigs without it retain the 1.5 m/s reference.

Tagged rigs opt into `CharacterAttention` through bone GLTF extras. The
`characterRole` values are `neck`, `head`, `leftEye`, `rightEye`, `leftUpperLid`,
`rightUpperLid`, `leftLowerLid`, and `rightLowerLid`. Lid bones also provide
`blinkClosedAngle`, a signed local-X rotation. Rig metadata `characterRig` can
declare `forwardAxis` as `+Z` or `-Z`. Roles are discovered below normalization
wrappers. Engine code does not depend on asset-specific bone names.

Attention is layered after the locomotion mixer. Before each mixer update, the
previous additive pose is removed; the new authored pose is captured before gaze
offsets are applied. This prevents drift and preserves the animation tracks.
Registry target context is refreshed after camera placement. Animation time is
advanced only in physics sync, so render interpolation does not double its speed.

Visible characters within six metres and the frontal 65° cone can attract a small
head turn. A target hold and distance hysteresis prevent flickering between
neighbours. Physics rays reject targets behind walls. A frontal camera within
five metres can receive short glances while idle. Running attenuates social
attention. Head movement is limited to 25° yaw and 12° pitch, shared with the neck;
eyes lead with faster smoothing and small intermittent shifts. Blinks last about
160 ms and recur every three to six seconds. Per-instance deterministic timing
keeps different characters from blinking together.

`src/runtime/characterAttention.test.ts` checks rotated/scaled model hierarchies,
target selection, occlusion, running attenuation, camera glances, blink recovery,
and compatibility with mixer-authored head tracks. Closed-lid coverage and elbow
deformation are also inspected on the exported model in local renders.

## Explorer hip- to shoulder-height step

Walk or run forward against a fixed step above the Explorer’s regular 0.85 m
climb limit and up to 1.55 m. No jump input is required. The controller checks
both palm contacts, the top surface and standing clearance, then sweeps the
capsule up and over the edge. The step uses a direct mantle with
`style: 'step'`. The hands brace, knees tuck, and a lead foot takes the
weight before forward drive resumes. Reversing or crouching cancels the
move. The climbable surface has to stand on the floor so its face reaches
the feet. A slab floating above a gap leaves no face at foot height and
does not start a step. A floor finish laid on the structural box may be a
separate collider from the face below it, as in the `sky_steps` aisle
vault. Higher walls retain the jump and ledge-grab
controls. See the
[coaching examples and animation notes](research-explorer-hip-step.md).

## Explorer running stairs

A capsule can briefly lose support or slide backwards when Rapier resolves
a tall riser. The Explorer checks the leading tread and sweeps the capsule up
and forward for clearance. The physics body reaches the tread immediately.
Display interpolation spreads this rise across several frames while gait
distance and ground queries keep using physics poses. As the gait blends
into running, the trailing foot releases its downward pull on the pelvis.
See `explorerStairStep.integration.test.ts` and `explorerStairMotion.integration.test.ts`.

## Explorer gait and foot contact

The explorer opts into distance-driven walking through `characterRig.explorerGait`
and a local-space `strideLength`. Resolved displacement along the rig's +Z
forward axis advances or reverses the same phase. The generated walk uses a
CMU-derived knee flexion curve and geometric hip and ankle angles. See
[the motion source](explorer-motion-source.md) for attribution and limits.

The runtime locks the sole during reachable stance on sampled surfaces and
reapplies the constraint after render interpolation. The foot target is held
in world space on static ground and in the support's frame on moving bodies. Unreachable
contacts fade out. Walking blends with idle and run, which can temporarily
reduce the lock during transitions. Other rigs retain their existing playback.
The explorer also declares separate `runStrideLength` and `fastRunStrideLength`.
Its run poses use shorter stance fractions with an airborne interval between
contacts. The runtime blends the run poses and stride lengths with speed. The
run swing is shaped by a knee prior fitted to CMU running data. See
[the running research and parameters](explorer-running-research.md).
The running foot roll and articulated toe use a separate
[ankle reference and contact model](explorer-foot-research.md).

Regenerate the assets with `node scripts/generate-explorer.mjs` followed by
`node scripts/generate-explorer-wakeup.mjs`.

### Explorer steering and vertical controls

In **File → Example Worlds → self_hunt_rebuild**, W/S move forward and backward,
A/D turn, Left/Right arrows strafe, Up jumps or climbs a reachable step, and
Down holds a crouch. Shift walks. Diagonal speed is capped at the selected
movement speed. Up must be released before another jump. Crouching slows travel
and standing is blocked when the collider would intersect a ceiling.

Walking turns retain the distance-driven walk phase and its stance schedule.
World-space sole targets and two-bone IK keep reachable stance feet planted.
In-place pivots and strafing use predicted steps, then hand control back to
the walk phase when forward travel resumes.
At rest, a small turn rolls onto the ball of the inside foot. Its forefoot
contact stays fixed on the support while the heel and body turn. During a
larger turn the free foot steps around and takes over support. Reversing
turn direction changes the rotation immediately. The heel lowers and the feet
settle when turning stops. See `explorerPivot.integration.test.ts` for
full-turn tests using the shipped model.
The torso and arms receive bounded directional offsets fitted from CMU
navigation trials. Turn lean uses the signed forward speed and yaw rate to
lean toward the centre of the turn. Reversing travel reverses the lean.
Crouch and airborne poses are layered before foot constraints.
The character controller owns movement and collision resolution. The explorer
opts into `verticalMotion.automaticClimb` to step onto reachable ledges while
walking or running. Up alone jumps immediately from the ground, including near a
ledge. From rest, press W and Up together for a standing long jump. The Explorer
lowers its hips and swings both arms back, then drives them forward and up.
The walking transformer signals forward intent with `characterMotion.standingJumpForward`;
the controller pairs it with a fresh jump press.
At the gesture the controller checks for a nearby lip and samples static landing
surfaces ahead. It moves to the lip during preparation and aims the jump at a
reachable patch with room for the capsule. A tap commits to the jump. Ordinary steps and descents use autostep, ground snapping and gravity.
The configured `climbHeight` limits the higher automatic steps. Controllers
without `automaticClimb` retain the existing Up-to-climb behavior.
Up jumps when no ledge is within reach. During the jump the explorer can catch
a fixed ledge automatically, hang for about 0.32 seconds, pull up, bring a knee
over and stand. The torso stays upright during the hang. Forward lean is delayed
and limited by an estimated head volume at the lip.
An immediately reachable ledge can be caught from the ground. Low steps remain
automatic. Reversing or crouching releases the grip. Losing support or finding
a new obstruction returns control to gravity. The controller checks the face,
walkable top, landing footprint and capsule clearance, and sweeps each move.

`verticalMotion.ledgeGrab` opts in with shoulder height and shoulder-to-wrist
length as fractions of standing collider height. The detector checks the
distance to the lip against that arm length, including horizontal and lateral
reach. The explorer ratios come from the normalized shoulder, elbow and wrist
positions in `public/global/characters/explorer.glb`. The character's jump and
the available clearance determine the world-space height it can reach.
At takeoff the controller searches the forward jump envelope. Its height
includes the ballistic jump height and arm reach. During flight it also samples
the nearby reach window to find opposite or newly visible ledges. The selected
lip is tracked against the shoulders, including motion between physics steps.
The arms reach when the lip enters range. Clearance is checked at the catch.
The older `mantleHeight` setting remains available for direct mantles on other
controllers. Moving ledges are currently unsupported. Hand IK is reach-limited,
and facing stays fixed during the catch and climb.
The wrist joints turn independently. Fingers point upward while reaching past
the face and forward across the top once the wrists clear the lip.
See [the ledge climb research and plan](plan-explorer-ledge-climb.md).

During a running jump, the controller retains horizontal travel and applies
the configured vertical launch speed and gravity. The explorer chooses the
leading leg from its takeoff pose. The airborne animation extends the trailing
foot, brings the leading knee forward and swings the arms in opposition.
The pose changes during descent and blends into a short landing compression
before returning to the distance-driven gait. A held Up key does not repeat
the jump. Walking jumps and Up alone retain their existing posture.
Moving support targets follow the support's physics transform. Reach limits can
still prevent exact contact, especially at running speeds.

See [body motion source](explorer-body-motion-source.md) for the fitting
procedure and limitations, and [the Motion VAE experiment](research-explorer-motion-vae-evaluation.md)
for the pretrained comparison. The neural experiment and motion-matching
selector remain offline and do not control the explorer.

## Seitliche Explorer-Schritte

Im Beispiel `self_hunt_rebuild` steuern die linken und rechten Pfeiltasten die
Seitwärtsbewegung. Die seitliche Zielgeschwindigkeit beträgt die Hälfte der
entsprechenden Vorwärtsgeschwindigkeit. Bei diagonaler Eingabe bleibt das
Vorwärtstempo entsprechend der Eingabenormierung begrenzt.

Bei überwiegend seitlicher Bewegung wechseln Führungs- und Nachstellbein
streckenabhängig ab. Die Fußziele liegen seitlich versetzt und werden über die
Standzeit am Boden gehalten. Die Hüfte sinkt abhängig vom Seitentempo ab,
damit die Beine die Ziele erreichen. Beim Anhalten setzen sich die Füße
nacheinander zurück, beim Wechsel zum Vorwärtsgang werden die Kontakte
überblendet. Die Berechnung berücksichtigt bewegliche Standflächen.

Die Regressionstests laufen mit
`npx vitest run src/runtime/explorerLateral.integration.test.ts src/runtime/explorerFootPlant.test.ts src/test/scenarios/character-steering.integration.test.ts`.

## Seitliche Explorer-Schritte

Im Beispiel `self_hunt_rebuild` steuern die linken und rechten Pfeiltasten die
Seitwärtsbewegung. Die seitliche Zielgeschwindigkeit beträgt die Hälfte der
entsprechenden Vorwärtsgeschwindigkeit. Bei diagonaler Eingabe bleibt das
Vorwärtstempo entsprechend der Eingabenormierung begrenzt.

Bei überwiegend seitlicher Bewegung wechseln Führungs- und Nachstellbein
streckenabhängig ab. Die Fußziele liegen seitlich versetzt und werden über die
Standzeit am Boden gehalten. Die Hüfte sinkt bei Seitwärtsbewegung höchstens
12 cm ab. Die Fußziele werden früh im Schritt an das aktuelle Tempo angepasst
und vor dem Aufsetzen eingefroren. Beim Anhalten setzen sich die Füße
nacheinander zurück. Beim Wechsel der Bewegungsart werden Position und
Geschwindigkeit der Füße für den Übergang übernommen. Beim Abbremsen des
Vorwärtsgangs landen die Füße wieder in der Standposition. Die Berechnung
berücksichtigt bewegliche Standflächen.

Die Regressionstests laufen mit
`npx vitest run src/runtime/explorerLateral.integration.test.ts src/runtime/explorerFootPlant.test.ts src/test/scenarios/character-steering.integration.test.ts`.


Small movements use the standing footprint and short, distance-dependent
adjustments. Swing height scales with the requested foot displacement. A
short input responds on the first frame and removes the remaining acceleration
when released, keeping the resulting travel bounded.

## Precision traversal

Choose **Explorer (parkour)** or open **File → Example Worlds → sky_steps**.
The regular Explorer keeps its original controls. The variant enables
`characterController.verticalMotion.traversal` alongside the existing
`ledgeGrab` rig. Reachable lips are measured from solid collision geometry.

- W/S move, A/D turn, Shift walks. Up jumps forward from rest. W+Up from rest prepares a long jump. In a run,
  tap Up within 0.30 seconds of a drop to delay takeoff to the lip.
- Jump toward the first wall. Keep W or Up held to pull up after the catch.
  Release forward and jump input to hang, use brief W/S inputs to swing,
  tap Up to pull up, or hold Down to slide along the wall.
  Left/Right moves hand over hand along a continuous lip, including the
  sides of adjacent stair treads. Each palm targets its own support height.
- Run across the amber-edged gap. Face the ladder and hold Up to ascend or
  Down to descend. While attached, these keys control the ladder and cannot
  trigger a jump or ledge grab. The far staircase works in either direction.
- Space toggles sitting on a nearby supported edge or stair tread. The
  controller checks clearance and holds the selected pose until standing.
  Landings flex the knees according to the vertical distance from the apex
  to the resolved landing point. The follow camera smooths vertical changes.

The course is a closed basilica: a tall narrow nave between two pointed arcades
(nave 13 m wide, 26 m to the ridge, aisles with galleries at both sides, a
crossing bay open to the roof over the choir), a lower east transept that holds
the side route, and a chancel end with a raised altar and a rose window. Five
stages climb the west aisle, each joined by a different move, and the same
platform heights are asserted by `src/physics/cathedralAscent.integration.test.ts`:

- 0.0 → 3.0 m: a 12-step running staircase, then the west landing.
- 3.0 → 6.0 m: the sensor ladder on the landing, exited onto the wall gallery.
- 6.0 → 6.2 → 6.5 → 6.8 m: three wall galleries 1.6 m apart, cleared by
  running jumps (tap Up before the lip; the buffered takeoff fires at it).
- 6.8 → 9.1 m: jump and catch the triforium lip, then Left/Right hand over hand
  along it to the rest gallery. The lip is one collider from the wall to the
  niche screen, so the shimmy never crosses a seam.
- 9.1 m: the seat-able niche bench (0.55 m tread, Space), then a 0.55 m gap and
  a 2.508 m grab to the high tribune at 11.6 m over the choir, which looks back
  down the nave.

The original central route still works unchanged: jump into the grip lip at
2.5 m, cross the gap to the landing, climb the ladder to the lookout at 5.5 m
and take the far staircase down in either direction. The eastern side route in
the transept keeps its staggered platforms and its narrow hanging ledge, where
Left/Right moves along the measured ledge face.

For a ladder use a static, unrotated box with `ladder: true` and
`colliderSensor: true`. Match its top to the exit platform and place it
about 0.2 m in front of the +Z face. Visible rails and rungs are separate
non-colliding decoration. Place the first rung center 0.2 m above the
sensor bottom and the others at 0.3 m intervals. The contact solver
expects 0.08 m tall rungs centered 0.03 m in front of the sensor.
Regenerate the course with
`node scripts/generate-sky-steps.mjs`.
