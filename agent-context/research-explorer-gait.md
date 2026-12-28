# Explorer walking motion research

## Recommendation

Use a **distance-driven, motion-capture-informed gait with world-space footplant constraints and two-bone inverse kinematics (IK)**. Sample the same periodic reference at signed phase for reverse playback. During stance, lock the foot contact to the world; during swing, lift and move the free foot to its next contact. Solve hip and knee toward these targets and orient the ankle/foot separately. This is a proposed adaptation for Renn, not a claim that a single universal human gait equation exists.

Kovar, Schreiner and Gleicher describe exact footplant constraints and smooth corrections to motion-capture data, including heel and ball contacts, root adjustment and near-singular legs. Their method permits small leg stretching; for a rigid explorer, instead constrain reachable targets or adjust pelvis position and report infeasibility. [Footskate Cleanup for Motion Capture Editing](https://graphics.cs.wisc.edu/Papers/2002/KSG02/) · [Full paper](https://research.cs.wisc.edu/graphics/Papers/Gleicher/Mocap/cleanup.pdf)

## Real motion references

- [CMU Graphics Lab Motion Capture Database](https://mocap.cs.cmu.edu/) states its data is free for all uses. [Walking trials](https://mocap.cs.cmu.edu/search.php?maincat=3&subcat=2) include normal, slow and brisk walking and a navigation trial with backward and sideways motion. The database supplies ASF/AMC and links to other formats. Start with a clean straight walking trial, e.g. subject 7, and use multiple complete strides. Check foot contacts and source coordinate conventions before retargeting. The database cautions that some hand/toe joints are not actually captured.
- [Camargo et al. 2021](https://doi.org/10.1016/j.jbiomech.2021.110320) provide 3D lower-limb biomechanics for 22 adults across level, treadmill, ramp and stair conditions. The [Georgia Tech lab page](https://www.epic.gatech.edu/opensource-biomechanics-camargo-et-al/) describes markers, force plates and inverse kinematics. [Dataset part 1](https://data.mendeley.com/datasets/fcgm3chfff/2) is CC BY 4.0. This is an alternative for biomechanics and validation, with attribution required if derived data is redistributed. The source archives are large.
- Extract sagittal hip, knee and ankle curves and foot contact intervals from a selected licensed clip. Normalize each heel-strike-to-heel-strike cycle to phase 0–1, retain left/right timing and source units, average only aligned clean cycles, and fit periodic interpolation or a small Fourier series. Preserve source, trial IDs, license, mapping and extraction script. Validate against held-out cycles. The following formula is a proposed fit form, with coefficients to be measured, not invented measurements.

## Candidate equations

For joint angle j and normalized phase u, fit

    q_j(u) = a_j0 + sum_{k=1..K} [a_jk cos(2πku) + b_jk sin(2πku)].

Use e.g. K = 3–6 as an initial experiment and choose using held-out error and continuity. Periodic cubic interpolation is a simpler alternative if Fourier overshoot harms knee clearance. These curves supply a reference pose and knee bend preference. Contact IK takes priority over reference angles.

Let s be signed root displacement along the walking direction and L the calibrated full stride distance. Advance u = fract(u + Δs/L). Use measured achieved displacement after collision resolution, not requested speed. Reverse Δs to sample the same pose sequence backwards. Keep phase unwrapped internally for contact event crossings. At rest retain phase and contact anchors. For turns, scalar distance along a single forward axis is insufficient. Track per-foot world anchors and predict the next landing from the actual path and facing. Avoid interpreting ordinary backward walking as forward walking played backwards when biomechanical realism of backward walking is desired. The requested behavior is explicit time reversal.

For swing, with normalized swing progress r in [0,1], use quintic smoothstep S(r) = 6r^5 − 15r^4 + 10r^3. A simple initial target is p = (1−S)p_takeoff + S p_landing + up × h × sin²(πr), with h scaled to the rig and checked for floor clearance. This has zero endpoint velocity in world space for fixed endpoints. Prefer measured foot trajectory and foot pitch from the reference where available. In stance, p_contact = constant world anchor on static ground, or platform-local anchor transformed to world on moving ground. Heel-to-ball roll needs separate contact points and a rigid foot transform; locking the ankle while rotating the foot can still slide the sole.

For planar two-link IK with thigh length a, shin length b, hip H and ankle target A, let d = |A−H| and clamp d to [|a−b|+ε, a+b−ε]. The internal knee angle is γ = acos((a²+b²−d²)/(2ab)); flexion is π−γ. The hip angle relative to the hip-to-ankle direction is acos((a²+d²−b²)/(2ad)), with sign selected by the knee pole. For 3D use the pole projected perpendicular to the hip-to-ankle axis to define the bend plane. Handle zero distances and degeneracy explicitly. Map to the rig’s local axes and joint limits. Clamping alone cannot satisfy an unreachable planted foot. Adjust pelvis within bounds, shorten steps or surface an explicit reach failure.

## Synchronization and tests

The contact lock is exact only while the target is reachable and the final applied pose uses the same root transform as the rendered body. Update after physics movement, use world-space anchors, and verify via forward kinematics of the final sole contact point. A swinging foot should clear the floor, especially as the leg advances. Reverse playback must reverse contact event order as well as phase; retain anchors across direction changes and avoid jumping to newly computed contacts. Distinguish root teleport/reset from ordinary movement.

Measure stance contact displacement and velocity relative to the supporting surface, swing clearance, reach error, joint limits and cycle continuity. Test forward, reverse, stopping, mid-stride reversal, variable speed, blocked motion, different frame rates, slope and moving support if supported by the existing controller. Exact zero sliding is a constraint goal subject to reachable geometry and numerical tolerance. Verify both numeric forward kinematics and visible motion.
