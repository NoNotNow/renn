# Explorer foot and running research

## Findings

- Running has a flight interval between toe-off and the opposite initial contact. A running gait should permit both feet to be airborne, whereas ordinary walking has double support. This distinction matters if a future speed transition is added. [Hamner et al., running speed and mass-center accelerations](https://pmc.ncbi.nlm.nih.gov/articles/PMC3979434/) report shorter stance and earlier toe-off at higher running speeds.
- The ankle plantarflexes toward toe-off, with speed-dependent joint excursions. In Hamner et al., peak ankle plantarflexion increased by 10° between 2 and 5 m/s, alongside larger peak hip and knee flexion. These are study-specific differences, not universal target angles. [The energetic behaviour of the human foot across a range of running speeds](https://pmc.ncbi.nlm.nih.gov/articles/PMC6043578/) also reports shorter ground contact at increasing speed and changes in ankle orientation at initial contact. Avoid assuming all runners land heel-first.
- [A public dataset of running biomechanics](https://pmc.ncbi.nlm.nih.gov/articles/PMC5426356/) reports data from 28 subjects at 2.5, 3.5 and 4.5 m/s, including lower-limb kinematics and kinetics. Both stride length and cadence increased with speed. Use the paper's associated data and confirm availability and license before copying any derived curves into the repository.
- [Kovar, Schreiner and Gleicher](https://graphics.cs.wisc.edu/Papers/2002/KSG02/) explicitly model heel and ball footplants and smooth corrections to avoid footskate. The [full paper](https://research.cs.wisc.edu/graphics/Papers/Gleicher/Mocap/cleanup.pdf) explains contact annotation and reach handling. Planting the ankle while pitching a rigid foot moves the sole. Instead hold the active sole point fixed and compute ankle position from the desired foot orientation and the sole-to-ankle offset.

## Implications for implementation

The explorer now has a toe hinge at the ball of the boot. During running,
the heel rises while the toe remains aligned to the support plane. The ankle
is repositioned around the active heel or ball point using
`p_ankle = p_anchor − R_foot · r_contact`. At zero pitch both pivot choices
agree. The contact anchor is retained in the support frame on moving platforms.
Reach limits can still prevent exact contact.

The roll uses a smooth phase curve with a bounded correction from the measured
ankle reference below. Its world-space pitch and contact endpoints are
artistic approximations. The faster profile increases the push-off angle by
about 7° and reduces stance from 0.30 to 0.19 of a full stride. At 1.44 cycles/s
this changes the scheduled flight interval from about 0.14 s to 0.22 s.
The fast profile shifts the foot path rearward and adds a trailing swing
arc immediately after toe-off. The forward swing is bounded to avoid a
kicking motion. The spine leans forward by 0.12 rad in the run and 0.17 rad
in the fast run. These reach and lean values are artistic tuning choices. Walking, pivoting, crouching and jumping retain their existing
contact behavior. Backward playback reverses the gait phase and contact schedule.

The runtime and generated clips share the roll curve in
`src/runtime/explorerFootRoll.mjs`. Regenerate the models with
`node scripts/generate-explorer.mjs` and
`node scripts/generate-explorer-wakeup.mjs`. The running integration test
checks rear-foot push-off, toe orientation, contact slip, flight, forward
reach and thigh angles.

## Reproducing a running ankle reference

The original CMU host timed out during retrieval. The public [BVH conversion of CMU 09_01](https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/master/data/009/09_01.bvh) was retrieved from the [mirror](https://github.com/una-dinosauria/cmu-mocap/tree/master/data/009). CMU labels subject 9 as running in its [trial index](https://mocap.cs.cmu.edu/search.php?subjectnumber=9). This is a converted BVH, not the original AMC/ASF. The SHA-256 of the retrieved file is `90641ccca814b9d8d59f63576a548bb5612477364462d142a9f741268fbe3b78`.

Download the BVH to a temporary path and run:

    node scripts/explorer-run-ankle-reference.mjs /path/to/09_01.bvh

The script performs forward kinematics using the BVH channel order, measures the angle between the shank and ankle-to-toe direction projected onto the shank sagittal plane, and subtracts the BVH rest angle. Positive values mean dorsiflexion relative to that rest configuration and negative values mean plantarflexion. These values are geometric proxies, not OpenSim anatomical joint angles. It identifies local minima of left ankle height at frames 3, 49 and 87 (120 Hz), treats them as approximate midstance, and averages two interpolated cycles at 16 equally spaced phases. Phase zero is approximate midstance, and is not heel strike or toe-off. The resulting degrees are:

    -6.91, -3.38, -1.15, 0.88, -0.03, -3.14, -8.72, -16.29,
    -23.21, -19.04, -18.28, -19.22, -20.38, -20.75, -20.40, -17.26

The short clip and height-based alignment limit reliability. Inspect actual contact events and compare additional clips before treating this as a general running curve. The source is not checked into the repository. [CMU's usage guidance](https://mocap.cs.cmu.edu/) allows inclusion in commercial products and disallows reselling the data directly, including converted data.
