# Explorer walking and running research

## Findings

Human walking and running have different contact patterns. Walking normally
includes double support, while running commonly has an aerial interval between
alternating contacts. A walk curve played faster cannot create that interval
while the stance constraints still demand ground contact.

- Dorn, Schache and Pandy, *Muscular strategy shift in human running* (2012),
  [original study](https://pubmed.ncbi.nlm.nih.gov/22573774/) and
  [paper DOI](https://doi.org/10.1242/jeb.064527). In their data, increases in
  running speed up to roughly 7 m/s involved a larger proportional increase
  in stride length than in stride frequency. Above that range the balance
  shifted. This supports emphasizing length at the explorer's 3.6 m/s cap.
  Their small sample is not a universal prescription for a character.
- Segers et al., *Biomechanics of spontaneous overground walk-to-run
  transition* (2013), [original study](https://pubmed.ncbi.nlm.nih.gov/23619411/).
  Seventeen participants showed a switch in the transition step, including
  the launch of the first flight phase. A smooth visual blend remains useful,
  but contact timing should distinguish the two gaits.
- Hansen et al., *The role of stride frequency for walk-to-run transition in
  humans* (2017), [original study](https://www.nature.com/articles/s41598-017-01972-1).
  The measured transition stride frequency was about 70.8 ± 3.1 strides/min
  in their treadmill protocol. This is roughly 1.18 full cycles/s, or
  142 steps/min for alternating steps. It is not a fixed cadence for all
  speeds or people.
- Morin et al., *Effects of altered stride frequency and contact time on
  leg-spring behavior in human running* (2007),
  [original study](https://doi.org/10.1016/j.jbiomech.2007.05.001).
  At 3.33 m/s, changing contact time strongly affected leg stiffness.
  Contact time therefore deserves its own parameter rather than being
  implied only by playback rate.

## Motion data

The [CMU Graphics Lab database](https://mocap.cs.cmu.edu/search.php?subjectnumber=9)
lists trials 09_01 through 09_11 as running, at 120 Hz. The database offers
AMC joint data and an ASF skeleton. For example, the source paths are
[09_01.amc](https://mocap.cs.cmu.edu/subjects/09/09_01.amc) and
[09.asf](https://mocap.cs.cmu.edu/subjects/09/09.asf). See the
[database](https://mocap.cs.cmu.edu/) for usage terms and attribution.
The existing walk fit uses 07_01, as described in
[the walk source notes](explorer-motion-source.md). The CMU index establishes
the trial labels, not their measured speed or precise contact times. Check
the downloaded frames and skeleton before selecting a cycle. The CMU host
timed out in the research environment. The original 09_01 AMC and matching
ASF were obtained from this [public mirror](https://github.com/Dalek12/Propriocept-Run/tree/main/public/mocap/cmu).
The root moved approximately 4.36 m in 1.225 s using the CMU unit conversion,
or 3.56 m/s. Left knee flexion peaks near frames 54 and 143, right near
10 and 98, implying approximately 1.35 full cycles/s and 2.64 m per cycle.
The short clip has only about one complete cycle per side.

The run knee prior in `scripts/explorer-run-knee-reference.mjs` fits tibia
flexion from left frames 10–95 and right frames 53–141. The vertical root
minima approximate midstance and are not force-plate contact measurements.
Run `node scripts/fit-explorer-run-knees.mjs 09_01.amc 10 95 53 141`
to reproduce the five-harmonic fit. It is a single-subject, single-clip
prior and should be validated on additional trials and rig renders.

As a cross-check, the [public CMU BVH conversions](https://github.com/una-dinosauria/cmu-mocap/tree/master/data/009)
for 09_01–09_06 and 09_11 gave root speeds of approximately 3.45–3.61 m/s.
Four complete cycles, selected using successive root-height minima and
alternating knee flexion, spanned 1.29–1.41 cycles/s. These are conversions
of the same subject, and root-height minima are only a proxy for midstance.

Another source is [Dorschky et al.'s measured walking and running data](https://www.frontiersin.org/journals/bioengineering-and-biotechnology/articles/10.3389/fbioe.2020.00604/full),
described with walking at 1.8–2.0 m/s and running at 3.1–3.3 m/s among
other speeds. The study describes 595 valid cycles and phase-normalized
hip, knee and ankle angles. The authors also publish
[optical and inertial recordings on Zenodo](https://doi.org/10.5281/zenodo.11522050).
Check the underlying dataset's access and terms before importing.
[Reznick et al.](https://www.nature.com/articles/s41597-021-01057-9)
also publish kinematics and kinetics including walk/run transitions, though
their running trials reach only 2.4 m/s.

## Implementation guidance

Define a stride as a complete left-to-left cycle and a step as half a stride.
At steady speed, stride length L = speed / stride frequency f. The explorer
uses a 2.5 m running stride, giving 1.44 cycles/s or 173 steps/min at 3.6 m/s.
This design value is close to the captured cadence and shortened for the
rig's reach. At the new 5.04 m/s maximum, the 3.5 m fast stride preserves
the same 1.44 cycles/s. The fast stride is an artistic extrapolation beyond
the measured 3.5 m/s trials. The walking stride remains 1.35 m.

For phase zero at left midstance and 0.5 at right midstance, a symmetric
stance window of width d cycles per leg gives double support when d > 0.5
and flight when d < 0.5. Each flight interval lasts (0.5 − d) / f seconds.
The implemented running duty fraction is 0.30. At 1.44 cycles/s this gives
roughly 0.14 s of flight between contacts. The fast run uses a 0.21 duty
fraction to keep the extended leg within reach, giving about 0.20 s of flight
at 5.04 m/s. These are tunable approximations.
The sole must be released in flight, and body height and swing pose must
agree with the contact schedule. Existing walking contact windows remain intact.

For a future full-body retarget, compute forward kinematics from the AMC and matching
ASF, detect candidate contacts from low sole height and low horizontal
velocity, inspect the detected intervals, then align complete cycles at
left midstance. Resample each cycle to [0,1), shift right cycles by 0.5,
and fit periodic joint curves with separate walk/run coefficients. Check
joint axes and angle conventions against the rig. The current tibia-only
walk fitter is insufficient for contact detection or complete retargeting.
Keep the original captures outside the shipped app, and record trial IDs,
frame ranges, units and fitting procedure with any derived coefficients.

Use resolved movement to advance phase and lock reachable stance targets
in world space or the moving support's frame. Longer strides need a
reachable target and smooth swing trajectory, including a forward lift
and knee flexion. Test forward and reverse travel, walk/run transitions,
flight without locks, turning, changing frame rates and reach limits.
Backwards travel can reverse phase for the requested playback behavior,
although it will differ from biomechanical backward running.
