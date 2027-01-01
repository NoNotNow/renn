# Explorer ladder animation

The explorer's procedural pose uses world-space two-bone contacts in
`src/runtime/explorerLadderContacts.ts`. The controller supplies rung geometry
and, during a supported upper landing crossing, the deck height, edge and
transition progress. The pose lifts free limbs over the lip, braces the palms,
and steps the feet onto the deck in sequence. Entering reverses the sequence.
The controller owns the body trajectory and collision checks.

The sequence is an animation choice. Biomechanics studies provide context:

- [Griffin et al., 2023](https://pubmed.ncbi.nlm.nih.gov/37669589/) measured
  roof-to-ladder transitions in 17 regular climbers and found that walk-through
  extensions change the required friction direction.
- [Simeonov et al., 2017](https://pmc.ncbi.nlm.nih.gov/articles/PMC5127282/)
  found that a walk-through top eased ladder-to-roof transitions in a study of
  32 participants, with different results for roof-to-ladder transitions.
- [Effects of Aerial Ladder Rung Spacing on Firefighter Climbing Biomechanics](https://pmc.ncbi.nlm.nih.gov/articles/PMC10111962/)
  describes alternating weight transfer between the feet and the supporting
  and stabilizing role of the hands.

Run `npx vitest run src/runtime/explorerLadderContacts.test.ts src/runtime/explorerVerticalMotion.test.ts`
for the authored explorer's contact and posture checks.
