# Explorer knee motion reference

The reference in `scripts/explorer-gait-reference.mjs` fits the single-axis tibia
channels of CMU Graphics Lab Motion Capture Database trial 07_01 (walking).
The source is https://mocap.cs.cmu.edu/subjects/07/07_01.amc and the matching
skeleton is https://mocap.cs.cmu.edu/subjects/07/07.asf. A mirror of the motion
is https://github.com/Logan-Shi/GPDM-trajectory-generation/blob/master/07_01.amc.

The CMU database states that motions are free for all uses and may be included
in commercial products, with no direct resale of the data, including converted
data. See https://mocap.cs.cmu.edu/ for terms. The application uses a fitted
five-harmonic curve of averaged, phase-aligned knee flexion, not a distributed
copy of the capture. The data used in this project was obtained from
mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.

To reproduce, download the original AMC and run
`node scripts/fit-explorer-knees.mjs /path/to/07_01.amc`. The output is the
coefficient array for the reference module, in radians. The fit samples 128
points over frames 91–221 on the left and 26–156 on the right, averaging
the two sides. Phase zero approximates left midstance, with right midstance
at 0.5. This is a knee flexion prior, not a complete retargeted capture.
Hip and ankle orientation and contact positions are solved by the gait
geometry. Contact intervals are an engineering approximation and should be
checked against the skeleton and floor in subsequent motion validation.
