# Explorer walking motion

The walk uses phase-aligned public motion capture from the CMU Graphics Lab
Motion Capture Database. The data used in this project was obtained from
mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.

The [subject 7 index](https://mocap.cs.cmu.edu/search.php?subjectnumber=7)
labels 07_01 as walking and 07_04 as slow walking. The BVH conversions came
from the [CMU conversion mirror](https://github.com/una-dinosauria/cmu-mocap).
The [CMU terms](https://mocap.cs.cmu.edu/) permit commercial use and prohibit
direct resale of the data, including converted data. Raw captures are not
included in the project.

The files used were
- [07_01.bvh](https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/master/data/007/07_01.bvh), SHA-256 `f8d82ea6ed1aab0cb7d9ee680f476b65471e2322e1da84add8a8527a2cb0b9a2`
- [07_04.bvh](https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/master/data/007/07_04.bvh), SHA-256 `320fceb9f8269b8d44f5142385e98e236eccc24cee3728d8227a4933abb82564`

Run `node scripts/fit-explorer-walk-reference.mjs /path/07_01.bvh /path/07_04.bvh`
to reproduce `src/runtime/explorerWalkReference.mjs`. The extractor uses
forward kinematics, estimates phase from the relative foot positions and
their velocities, and fits three periodic harmonics to sagittal arm angle,
elbow flexion, knee flexion and foot pitch. Left and right samples are
phase-aligned. The generated curves are approximations, not a direct replay
of a captured subject.

The walk uses the arm and elbow curves, a knee prior for swing height and
a bounded foot-pitch correction in swing. Heel and forefoot contact remain
geometrically constrained. Pelvis height is limited by leg reach during
support. A 1.55 m stride at 1.8 m/s gives about 139 steps per minute.
The relaxed posture and stride are artistic choices calibrated to the
explorer's proportions. Two trials from one subject do not establish a
population average. Backward walking reverses the phase and is not fitted
to a separate backward-walking capture.

Regenerate both shipped models with `node scripts/generate-explorer.mjs`
and `node scripts/generate-explorer-wakeup.mjs`. Run
`npx vitest run src/runtime/explorerWalking.integration.test.ts` to check
knee and elbow range, opposing arm swing, support, and contact slip on the
exported model.
