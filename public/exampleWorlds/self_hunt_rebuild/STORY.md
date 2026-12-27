# Self Hunt Rebuild — Story

The narrative spine, the gaps filled, and where every beat lives in the world.
Coordinates are world `[x, z]` with `y` given where height matters. Entity ids are
from `world.json` and are verified against the file.

This is a design document, not a claim of implementation. The world currently ships
with **no scripts and no player character on foot** (see
[What exists](#what-exists-vs-what-the-story-needs)). Everything below is written so
each beat can be built on top of a mechanic the engine already has.

---

## 1. Logline

A rebuilt human wakes at the crossroads shrine with no memory and one job: gather
the eight pieces of a resonance core, take the command seal from the machines that
guard it, and launch the last intact rocket to the station that keeps calling.

The hunt is for the self. The station's voice turns out to be a recording the player
made of themselves, and the "self" is thirty-seven rebuilds old.

**Themes.** Repetition that feels like ritual. Machines that obey a seal instead of a
person. A world that has been rebuilt so many times the villages have learned to
dislike visitors.

**Tone.** Quiet, dry, hand-built. Wonder at the villages, unease at the Foundry. No
shouting, no villain monologue, no combat.

---

## 2. The world in fiction

The valley is one of the **cycles**. Districts read as layers of a rebuilt world, not
a country:

| Place | Where | What it is in the story |
|---|---|---|
| Crossroads plaza | `[0, 0]` | The shrine where each rebuild wakes. Beacon pedestal `district_0156`, nine-tail guardian `crossroads_plaza_0144` on top of it. |
| Four inner quarters | `±42` on each axis | Koi Harbor `[-42,-42]`, Saffron Court `[42,-42]`, Wolfwood `[-42,42]`, Prism Reach `[42,42]`. Craft quarters. They hold no shards — they hold *talk*. |
| Eight outer villages | ring, radius 250–400 | Sunstone Court `[-249,-108]`, Savannah Lanterns `[-194,-268]`, Painted Highlands `[11,-338]`, Jade Lanterns `[231,-268]`, Boreal Crossing `[291,-43]`, Tidal Myth Isles `[201,192]`, Astral Crags `[-159,212]`, Ochre Waterholes `[-329,112]`. Each has a `• monument base` — the shard sockets. |
| Kitsune Sanctuary | `[-42..42, -171..-77]` | The shrine keepers. Fox guardian statue at `[-15,-151]`. Where the coupe key was hidden. |
| Nocturne Launch Basin | `[45, 435]` | Three pads: `[20,411]`, `[70,411]`, `[20,459]`, each with a **Rocket support** pedestal, each with an `aurora-vehicle-*`. Only the west site still flies. |
| The Village | `[141..255, 288..421]` | The last inhabited settlement, east of the basin. The place the story is quietly about. |
| Obsidian Foundry | `[435, -155]` | The machine district. Two halls at `[393,-177]` and `[477,-177]`, roofs at `y 6.6`, two relic pedestals at `[418,-131]` and `[458,-179]`. |
| Nox Hollow | `[-421..-500, -237..-314]` | The Gardener — the vine guard — and the archive slabs. Optional side beat. |
| Maya mountain | summit at `z ≈ 1690–1800` | Past the basin. Nothing to do with the main line except that it proves the world keeps going without you. |
| International Space Station | `[45, 10105, 455]` | `nocturne-orbital-iss`. The signal. The end. |

---

## 3. Cast

- **The Seeker** — the player. Rebuild Thirty-Seven. Wakes at the shrine, no memory,
  hands that know how to drive. Says almost nothing.
- **MOTHER** — a voice on the beacon, patient and slightly broken, repeating words
  she has used many times. Gives every objective. Is a recording.
- **The Witness** — the nine-tail guardian statue on the pedestal. Speaks exactly
  once, in three words, when the Seeker is close enough to touch it.
- **Warden-9** — the west Foundry sentinel (`baked-visual-nocturne-sentinel-west`).
  Walks. Pursues the car inside 100 m of sight, stops 8 m away, remembers for 3 s.
- **The Sitter** — the east sentinel (`baked-visual-nocturne-sentinel-east`). Never
  walks. It has stood on the relic avenue long enough that moss has started.
- **Tally** — the tracked hauler (`nocturne_district_00147`). Speaks in manifest
  lines. Grabs the coupe, holds it five seconds, drops it. After the seal, it is the
  only thing in the world strong enough to carry the coupling.
- **The Gardener** — the Nox Hollow vine guard (`myth-landmark-vine-emissary`).
  Lifts the coupe and throws it. Optional ally, optional hazard.
- **The Origin** — a body in a bay on the station with the Seeker's face. Never
  speaks. Appears in one shot.

---

## 4. The spine

Nine beats, in the order the game plays them. Each beat names the world anchor it
uses so it can be built without inventing new assets first.

### Act I — Waking (on foot)

1. **Wake at the shrine.** The Seeker starts on the stone of the crossroads plaza at
   `[0, 0]` beside the beacon pedestal, camera behind them, sun low. MOTHER's first
   line arrives after a few seconds of nothing. The Witness says: *"You hid it."*
2. **Walk to the coupe.** The coupe sits on the boulevard at `[2,-22]`, twenty-odd
   metres south. It has fuel, tyres, and no way in. MOTHER: *"There is a key. You
   know where."* The prompt is the shrine avenue north — three vermilion gates at
   `z -91`, `-108`, `-133`, then the garden.
3. **Recover the brass key.** The key hangs from the bronze cap of the fox guardian's
   plinth at `[-15,-151]`. A note in the Seeker's own handwriting is beside it:
   *"If you are reading this, it worked. Drive."* This is the thematic hinge: the
   first self you meet is the one who set the puzzle.

### Act II — The ring (car)

4. **Start the coupe, receive the manifest.** Driving the coupe for the first time
   wakes Tally's channel (cargo band). Eight markers appear on the Game Hub map, one
   per outer village. Each `• monument base` holds one **resonance shard**. The coupe
   is required because the shards only respond to a moving machine passing over the
   socket, and because they are too heavy to carry by hand.
5. **Run the eight villages.** Any order. Each shard gives one memory fragment
   (a wagon, a wedding, a bad winter, a machine that came asking for a cup of water)
   and one point of green `score` on the HUD. The ring is 1.9 km of driving.
   When the eighth lands, the core forms and MOTHER says the thing she has been not
   saying: the core is only permission. Authority is elsewhere.

### Act III — The Foundry (getting past the machines)

6. **Enter the Foundry and take the seal.** MOTHER sends the Seeker to the Obsidian
   Foundry for the **Command Seal**. Two relic pedestals: `[418,-131]` holds a decoy
   with a surveyor robot hovering over it like a bored guard; the real seal is on
   `[458,-179]`, on the relic avenue. Warden-9 patrols the crossway and chases the
   car; Tally patrols the same crossway and grabs the car if it lingers. Cross the
   avenue once, take the seal, do not stop under the crane.
7. **Become the operator.** The seal is the machines' own credential, not a weapon.
   With it in hand the guards accept a human inside them — this is the in-fiction
   reason the game already lets the player select a guard as avatar with `+` / `−`.
   Warden-9 is now the Seeker's walker. Tally is now the Seeker's crane.

### Act IV — The relay (walker + hauler)

8. **Move the ignition coupling.** The west rocket at `[20,411]` is flight-worthy but
   its **ignition coupling** was removed by the Foundry: the machines' standing order
   is *prevent departure*. The coupling sits on a gantry shelf on the east hall roof
   at `[477, 6.6, -177]`. Only a walker reaches it; only a hauler can carry it 730 m
   down the Nocturne road to the pad. The beat is a three-stage relay, and the player
   changes bodies to perform it:
   1. **Warden-9** climbs to the shelf and drops the coupling onto the Foundry apron
      at `[435,-155]`.
   2. **Tally** grabs it with the claw and drives the Nocturne road — the player rides
      as Tally, three times the speed with `shift`, boom swinging on the arrow keys.
   3. Back in the coupe, the player docks the coupling into the rocket's collar by
      setting it down on the pad pedestal under the west vehicle.

### Act V — The launch

9. **Load, seal, ignite, arrive.** With eight shards, the seal and the coupling in
   place, driving onto the west **Rocket support** pedestal at `[20,411]` ignites the
   existing launch cinematic. The cut to the tracking shot is already implemented. The
   ending takes over where the launch currently freezes: at `spent` (t = 20 s) the
   camera cuts to the ISS, the vehicle docks, and the last scene plays.

---

## 5. The gaps, and how each is closed

These are the holes in the pitch as it stood. Each answer is chosen to reuse an
existing mechanic rather than add a system.

**Gap 1 — Why is the player on foot and who tells them what to do?**
They are rebuilt, not rescued: each cycle begins at the shrine. On foot because the
coupe's key is deliberately not with the coupe — the previous rebuild left a test for
the next one. MOTHER supplies the voice; the Witness supplies the cruelty.

**Gap 2 — Why can the car not be driven at first, and why is the key where it is?**
The key is at the Kitsune shrine `[-15,-151]`, 130 m north of the car, because the
person who hid it was the player. This is what makes the first ten minutes of walking
feel like an answer rather than a chore: the walk is the first riddle about yourself.

**Gap 3 — What are the eight items and why does the car collect them?**
Resonance shards — physically heavy, magnetically fussy, one per outer village
monument. They are the rocket's guidance core, and the count of eight exists because
there are eight villages, not because eight is a magic number. The coupe is required
because the shard sockets only release to a moving machine, which turns "drive the
valley" into the middle act rather than a fetch list glued to the plot.

**Gap 4 — Why go to the robots, and what do they guard?**
The core is permission; the **Command Seal** is authority, and the machines hold it
because it is their own operator credential. The decoy pedestal exists because the
Foundry has learned that rebuilds come looking.

**Gap 5 — Why does the seal give control of the machines?**
It is a root token, not a remote control: the machines read whoever carries it as
their operator. That is why `+` / `−` avatar swapping can be presented as a story
grant instead of a debug feature, and why the transition is a change of *identity*
rather than a change of *tool*.

**Gap 6 — What must the robot and the hauler do together, and why both?**
The launch basin's rocket is missing its ignition coupling, and the coupling was
taken by the machines to keep the world sealed. It is on a roof shelf at `y 6.6`. The
walker reaches height, the hauler carries mass and distance, the coupe carries the
player and the shards. Three bodies, three abilities, one object — the beat is
impossible for any single vehicle, which is exactly what the pitch asked for.
The maintenance drones can keep an older directive than the seal and try to take the
coupling back — optional pressure, free of new assets, since they already fly.

**Gap 7 — Why three rockets and one launch?**
East and south were stripped in earlier cycles; their tanks are drilled and their
collars are empty. The west vehicle is the only one the machines have not finished
disabling, because the coupling is still sitting on their roof. This also lets the
two dead pads be readable set dressing instead of decoration.

**Gap 8 — How does the launch reach the station?**
Currently it does not: `rocketLaunchSim` runs `ignition → spool → liftoff → ascent →
farewell → spent` over 20 s, reaching ~900 m/s, and then freezes. The story needs a
post-`spent` handoff: cut, place the vehicle at the ISS docking pose, and play the
final scene. The ISS entity already exists at `[45, 10105, 455]` with
`colliderEnabled: false`, so the cut can simply move the vehicle's visual to a port
pose and let the camera orbit.

**Gap 9 — What is at the station, and why would the game end there?**
The Origin: a body in a bay with the Seeker's face, and a log that counts thirty-seven
attempts. MOTHER stops being a voice from orbit and becomes a recording of the Seeker
made before the first rebuild. The last line hands the world back: *"There is nobody
up here. There is everybody down there."* The end card is the loop — *Cycle 37
complete. Begin 38* — which is also the honest reason the game is replayable.

**Gap 10 — Where is the pressure?**
There is no weapon and no health model, so pressure comes from being handled: the
Warden stops 8 m away and stares, Tally picks the car up and puts it down where it
likes, the Gardener throws it. Nothing kills the Seeker; everything interrupts them.
If you want a clock later, the honest one is the beacon: MOTHER's signal degrades
each act, and the last transmission is cut off mid-word.

---

## 6. Quest spec

Eleven objectives. `id` is a suggestion for the entity or flag name.

| # | Objective (HUD line) | id | Trigger | Anchor |
|---|---|---|---|---|
| 0 | *(no HUD)* Wake up | `q_wake` | spawn | shrine `[0,0]` |
| 1 | Reach the coupe | `q_coupe` | proximity ≤ 4 m | `plaza-coupe` `[2,-22]` |
| 2 | Find the key at the fox shrine | `q_key` | proximity ≤ 3 m | `[-15,-151]` |
| 3 | Start the coupe | `q_start` | key held + enter | `plaza-coupe` |
| 4 | Collect shards **n/8** | `q_shard` | car passes over socket | 8 monument bases |
| 5 | Drive to the Obsidian Foundry | `q_foundry` | proximity ≤ 40 m | `[435,-155]` |
| 6 | Take the Command Seal | `q_seal` | proximity ≤ 3 m on real pedestal | `[458,-179]` |
| 7 | Board a machine | `q_operate` | seal held + avatar swap | Warden-9 or Tally |
| 8 | Lift the coupling from the hall | `q_lift` | Warden reaches roof shelf | `[477, 6.6, -177]` |
| 9 | Haul it to the west pad | `q_haul` | Tally arrives with coupling | `[20,411]` |
| 10 | Launch | `q_launch` | all gates + pedestal contact | `nocturne_district_00400` |

Shard sockets, one per outer village:

| Shard | Monument base |
|---|---|
| Sunstone | `[-249,-108]` |
| Savannah | `[-194,-268]` |
| Painted Highlands | `[11,-338]` |
| Jade Lanterns | `[231,-268]` |
| Boreal Crossing | `[291,-43]` |
| Tidal Myth Isles | `[201,192]` |
| Astral Crags | `[-159,212]` |
| Ochre Waterholes | `[-329,112]` |

---

## 7. Items

| Item | Where | Rule |
|---|---|---|
| **Brass ignition key** | fox guardian plinth `[-15,-151]` | Picked up on foot. Only opens the coupe; never needed again. |
| **Resonance shard ×8** | eight village monuments | Picked up by the coupe, not on foot. Counts on the HUD score. |
| **Command Seal** | relic pedestal `[458,-179]` | Held while boarding machines. The decoy at `[418,-131]` gives nothing but a line. |
| **Ignition coupling** | east hall roof `[477, 6.6, -177]` | Heavy. Only the claw can carry it; only the walker can reach it. |

Optional side objects, already in the world and worth a line each: the archive slabs
at the Foundry (`[-448..-421, -232]`), the Nox Hollow exhibit dais `[-485,-299]`, the
Maya plaques past the basin.

---

## 8. Voice lines

Written to be dropped into `ctx.snackbar(...)` as-is. Short, because the overlay is
ten seconds by default.

**MOTHER**
- `"...you are awake. Good. Stand still until the ringing stops."`
- `"There is a car on the boulevard. There is no key in it. You know why."`
- `"Eight villages. Eight pieces. I will not pretend the drive is short."`
- `"The core is only permission. The Foundry keeps the authority."`
- `"Do not stop under the crane. I have said this before. You never listen."`
- `"The coupling is on the roof. You put it there, technically."`
- `"It is a long road to the pad. Tally does not need you to talk."`

**The Witness**
- `"You hid it."`

**Tally**
- `"MANIFEST: 1 OF 1. IGNITION COUPLING. MASS EXCEEDS CARRIER."`
- `"CAR DETECTED. HOLDING. FIVE SECONDS. YOU MAY KEEP THE PAINT."`

**Warden-9**
- `"AUTHORITY RECOGNISED. STEP IN."`

**The Origin, from the station log**
- `"Cycle thirty-seven. The rebuild found the key in three minutes. It always does."`
- `"There is nobody up here. There is everybody down there."`

---

## 9. Route map

Approximate, at coupe speed, ignoring the eight-village order being free:

```
shrine [0,0]
  └─ 22 m south ──► coupe [2,-22]
       └─ 130 m north, on foot, through three gates ──► key [-15,-151]
            └─ back to coupe ──► 8-village ring ≈ 1.9 km
                 Sunstone [-249,-108] → Savannah [-194,-268] → Painted Highlands [11,-338]
                 → Jade Lanterns [231,-268] → Boreal [291,-43] → Tidal Myth [201,192]
                 → Astral Crags [-159,212] → Ochre Waterholes [-329,112]
                      └─ ≈ 830 m ──► Obsidian Foundry [435,-155]
                           └─ seal [458,-179]
                                └─ roof shelf [477,-177] → apron [435,-155]
                                     └─ ≈ 730 m by hauler ──► west pad [20,411]
                                          └─ launch ──► ISS [45,10105,455]
```

---

## 10. What exists vs what the story needs

| Beat | Status | Path |
|---|---|---|
| Coupe as player avatar, drive | **exists** | `plaza-coupe`, transformers `coupe-input` + `coupe-drive`, camera target already set |
| Warden-9 pursuit, Tally grab, Gardener throw | **exists** | `foundry-*`, `hauler-guard-*`, `nox-guard-*` transformers; guards wake within 23 m |
| Manual machine control (`+`/`−`) | **exists** | choose guard as avatar; `foundry-walker-input`, `hauler-guard-input` |
| Launch cinematic from pad contact | **exists** | `Rocket support` name match, `createRocketLaunchRuntime` |
| ISS as a visible object | **exists** | `nocturne-orbital-iss` |
| **On-foot avatar** | **missing** | no humanoid avatar exists. Build one kinematic entity with `characterController`, or a dynamic body with an `input` + `person` preset, and set `avatar`. The Kitsune inhabitants show the world's part-built humanoid style. |
| **Quest state, pickups, HUD lines** | **missing** | world has `scripts: {}`. Use `onUpdate` proximity scripts, `ctx.snackbar` for lines, `ctx.setScore` for shards. |
| **Gate on the rocket** | **missing** | launch is unconditional today. Needs a flag check before `igniteRocket`, or a support-pedestal swap script. |
| **Coupling carry** | **partial** | claw grab and boom aim exist; carrying a second object over 730 m needs the coupling as a dynamic body and a held-grab target. |
| **Post-`spent` ISS dock** | **missing** | at t = 20 s the launch freezes; add a cut to `[45,10105,455]` and a port pose. |

---

## 11. Open decisions

1. **Eight shards or four?** Eight uses the whole map and makes the middle act 45
   minutes; four (inner quarters) makes it 12 and leaves the outer villages as
   scenery. Recommendation: eight, with the four quarters supplying hints only.
2. **On foot: full walkable avatar, or a one-scene walking intro?** A full avatar is
   the better game and the bigger build, because the world has no humanoid model.
3. **Ending A** — the Origin is dead and MOTHER is her recording; the Seeker returns
   down to the Village. **Ending B** — the Origin is alive and the Seeker merges into
   her, ending the cycles. Recommendation: A, because it leaves the world playable
   after the credits and explains the replay as cycle 38.
4. **Does the Gardener stay optional?** It can carry the car, which makes it the
   natural shortcut through the Foundry act if you accept its terms.
5. **Is there a clock?** Recommendation: no timer. Degrading beacon audio only, so
   the pressure is unease rather than failure.
