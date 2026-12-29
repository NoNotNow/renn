# Quadruped gait research

## Findings

- In a physical quadruped experiment, a lateral-sequence walk touched down in the order right hind, right fore, left hind, left fore. The measured stance duty factor was 61%. The same robot also exhibited a walking trot with 53.2% stance. These are measurements of that robot and controller, not universal constants. See [Sprawling Quadruped Robot Driven by Decentralized Control](https://pmc.ncbi.nlm.nih.gov/articles/PMC7820706/), section 3.1 and figure 3.
- A separate quadruped design study describes trotting as alternating diagonal pairs, with one pair swinging while the other supports the body. It constructs separate swing and support foot trajectories with piecewise quintic polynomials. See [A Quadruped Robot with Three-Dimensional Flexible Legs](https://pmc.ncbi.nlm.nih.gov/articles/PMC8309749/), section 2.4 and figure 9.
- Physical experiments on a quadruped also show that coordinating trunk movement with leg motion can improve locomotion performance for that design. The amount and direction of trunk motion depend on the mechanism. See [Sprawling Quadruped Robot Driven by Decentralized Control](https://pmc.ncbi.nlm.nih.gov/articles/PMC7820706/), section 3.1.

## Application to the Foundry surveyor

For a heavy, slowly walking surveyor, use four staggered footfalls and a longer stance interval. A quarter-cycle offset between successive touchdowns and a stance fraction near 0.75 are initial artistic choices that keep approximately three feet in stance. At faster speeds, a separately tuned diagonal trot is an option if the asset and movement support it.

During stance, move the foot backward relative to the body at the actual forward speed so it remains planted in world space. During swing, lift and advance it smoothly, then lower it to the next contact. Solve the articulated leg toward the foot target within its reach. Small, phase-linked trunk motion can convey weight transfer. These are animation design choices informed by the studies, not measured parameters for this asset.
