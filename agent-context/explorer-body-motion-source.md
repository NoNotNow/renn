# Explorer directional body reference

The directional offsets in `src/runtime/explorerBodyReference.ts` are fitted
from CMU navigation trials 41_02 and 41_03. The existing straight gait remains
the base pose. These coefficients describe a small directional correction
for the spine, chest and upper arms. They do not constitute a complete
full-body motion-matching database or a biomechanical model.

The data used in this project was obtained from mocap.cs.cmu.edu.
The database was created with funding from NSF EIA-0196217.

## Source and terms

The [CMU database](https://mocap.cs.cmu.edu/) allows use in commercial
products and prohibits direct resale of the data, including converted data.
The [subject 41 index](https://mocap.cs.cmu.edu/search.php?subjectnumber=41)
describes the trials as forward, backward, sideways and diagonal navigation.
The original host timed out during extraction. The BVH files came from the
[public conversion mirror](https://github.com/una-dinosauria/cmu-mocap)
and its [conversion notes](https://github.com/una-dinosauria/cmu-mocap/blob/master/READMEFIRST.txt).
The converter adds a T-pose first frame. Raw files are not included here.

Download [41_02](https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/master/data/041/41_02.bvh)
and [41_03](https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/master/data/041/41_03.bvh)
for local reproduction. Their SHA-256 hashes are respectively

- 2d4c715ee4222af34732067fd883edb1d1e3b6d8ffa61a6e0a93b55e5a5817fd
- 8e139a9c7b0faf07a2b626c868aaa2d702919326437aefc704104b1864cc42c3

## Reproduce

Run `node scripts/fit-explorer-body-reference.mjs /path/41_02.bvh /path/41_03.bvh`
for coefficients and held-out errors. Add `--typescript` to print the
generated TypeScript module. Review the output before replacing the module.

The extractor samples at 30 Hz, estimates root velocity and yaw rate over a
0.2-second window, converts BVH units to metres, and projects velocity into
the +Z-forward, +X-left, +Y-up character frame. It estimates gait phase from
the feet and fits regularized least squares for local Euler angles. The arm
rotations are conjugated into a relaxed arm basis. The exported directional
terms use lateral speed, yaw rate, their magnitudes, and their products with
forward speed. Baseline speed and phase terms are excluded from the runtime
correction so that straight movement retains the authored animation.

## Validation and limitations

Training on 41_02 yielded 1,091 samples. The held-out 41_03 trial yielded
1,482 samples. The script prints RMS angular errors in radians for the
complete fit and for the same fit with directional terms removed. The
directional terms improve several axes and worsen others. The validation
uses the measured phase and is not an end-to-end rendering or retargeting
test. The trials may involve the same performer. The source does not cover
all explorer running speeds, and the arm basis mapping is approximate.

The runtime should bound directional inputs and offsets and retain the
existing contact solver. Validate on the actual explorer rig in addition to
checking these regression errors.

The runtime replaces the fitted torso roll with a bounded balance calculation.
For a +Z-forward rig, positive yaw and forward speed produce acceleration
toward +X. The torso therefore rolls about local −Z. The sign reverses when
travel or yaw reverses. The fitted roll could lean outward on running turns,
so only the other torso axes and the arm offsets use the fitted values.
The bounded turn angle is multiplied by 0.4 to reduce sideways tilt by 60%.

## Offline motion matching experiment

`node scripts/match-explorer-motion.mjs /path/41_02.bvh /path/41_03.bvh`
builds a 30 Hz local frame index and matches future root trajectory, optionally
including foot positions and velocities. It reports source frame numbers for
inspection and held-out matching costs. Run
`node --test scripts/explorer-motion-matching.test.mjs` for the selector tests.
The experiment does not yet retarget or play selected poses. A production
matcher would need continuous pose transitions, contact constraints, runtime
index profiling and a larger set of motion examples.

For the mirrored trials, the index contained 1,081 frames and 148 sampled
held-out queries had mean combined cost 0.0474. This cost depends on the
chosen weights and is not a measure of rendered animation quality. The
two clips do not establish coverage for all turns or running speeds.
