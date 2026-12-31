# Explorer running elbow motion

## Human measurements

- Tartaruga et al. measured 16 trained male distance runners at 4.4 m/s.
  Their elbow range over a stride was 38.84 ± 12.60° (mean ± SD), using
  sagittal video and markers. This is peak-to-peak excursion, not a bend of
  39°. The sample and speed limit its generality.
  [Original paper, Table 1 and methods](https://miotec.com.br/pdf/2012_Tartaruga_et_al.pdf)
- Mwangi et al. tested ten elite distance runners using prescribed arm actions
  on a treadmill. In their comparison, a moving elbow could be more economical
  than holding 90° and the narrower 70–90° condition performed well. These were
  instructed conditions, so the angles do not establish the natural timing or
  a universal optimum.
  [Original study, trials and discussion](https://www.journalcra.com/sites/default/files/issue-pdf/643.pdf)
- Yegian et al. found that bending the elbow during running reduced shoulder
  torque and increased elbow torque compared with straight-arm running. Oxygen
  consumption did not differ between the running conditions in their small
  sample. This supports a bent running posture without prescribing one exact
  angle or motion curve.
  [Original study](https://pubmed.ncbi.nlm.nih.gov/31289110/)

## Animation implications

Use the shoulder to drive the alternating arm swing and let the elbow flex and
extend through the cycle. A bent posture near 90° with a starting excursion of
roughly 20–40° peak-to-peak is a reasonable tuning range, not a measured range
for every runner. Try more flexion on the forward swing and less on the rear
swing, with a small phase offset, then compare against motion capture and the
rendered rig. The studies above do not establish a universal phase offset.
Define the convention explicitly: anatomical flexion is 0° at full extension,
whereas the internal angle between upper arm and forearm is 180° there.

The generated clip already has a running forearm hinge curve in
`scripts/generate-explorer.mjs` (`flex` and `quaternion(fore, ...)`). Before
changing its amplitude, check that the runtime plays that track, the local
hinge axis bends the elbow in the intended plane, and the sleeve follows the
joint. Inspect both arms over a full stride at normal and slowed playback.

## Current runtime check

A headless run of `CharacterAnimation` with the shipped `explorer.glb`, after
restoring the standing state, sampled the left arm at 3.6 m/s on flat ground.
The shoulder-to-elbow and elbow-to-wrist vectors give 71.9–107.8° of anatomical
flexion, 35.9° peak to peak. At the most forward and rearward elbow positions,
flexion was 105.9° and 73.9° respectively. The local forearm rotation alone
ranges from 63.1–99.6° because the rest-pose bone vectors are already slightly
bent. Both Run and RunFast carry the same authored forearm track. This check
establishes that the joint moves in the runtime; it says nothing yet about how
natural the sleeve or hand looks in the rendered scene, which the profile pass
below takes up.

Those numbers come from the curve the repository ships today,
`flex = 1.42 + .32*delayed` in `scripts/generate-explorer.mjs`, which
`6a257b25` introduced when it softened the running arm pose. The 48° peak to
peak this section carried earlier belongs to the pre-`6a257b25` curve
(`1.48 + .43*delayed`, 69.4–117.8°, forward 115.1°, rear 72.0°) and is
superseded; replaying that older curve reproduces the old figures to 0.2°,
which is how the two were separated. 35.9° sits inside the 20–40° peak-to-peak
range suggested above and within one standard deviation of Tartaruga et al.
(38.84 ± 12.60°), so nothing here argues for changing the amplitude.

A rendered profile pass (two bursts of ten frames, `KeyW` held, camera orbited
about 90° into a side view; the second burst at the play-mode 0.25× Zeitlupe,
roughly 2.4 and 1.3 strides of the 0.69 s cycle) supports three observations.
The elbow bends in the intended plane: the forearm stays in the picture plane
of the side view across both bursts, swings forward and back with the leg
swing, and no frame shows it crossing the torso or turning outward. The sleeve
follows the joint: it covers the elbow continuously, no gap opens, and no
forearm pokes through, though at the most flexed frames the inner-elbow side
shows a small step where the half-angle sleeve mesh slides over the upper arm.
The arm reads as a runner's arm from the side: the hand travels between chest
height in front and hip height behind while the elbow stays bent, and no frame
shows the hand clipping the hip or the backpack.

Three points stay unverified. Only the arm on the camera side could be judged,
because the far arm sits behind the torso and backpack in every frame; that the
two arms share one clip up to a mirrored phase is a measurement, not a
rendering. The character is about 260 device pixels tall in these frames, so a
seam finer than that would not show. And one side view cannot rule out
penetration on the far side of the body.
