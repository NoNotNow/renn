# Sky Steps ladder verification

- Phase: complete, fresh-world continuous routes and deliberate ladder entry verified. No background run or PIDs.
- Sky Steps route and ladder checks pass 7/7 in the isolated checkout.
- Window ladder ascent and descent each measured a maximum 0.036667 m transition step. Safe camera traces recorded zero collisions, jumps, or blocked lines across 166 and 171 frames respectively.
- Full-route safe camera traces cover 6,445 forward and 6,301 reverse frames. Both recorded zero camera collisions and jumps. The visibility diagnostic reported 89 and 77 invisible frames respectively.
- Recheck with `SKY_CAMERA_TRACE=safe npx vitest run src/physics/skyStepsMoonRoutes.integration.test.ts` and inspect `test-results/sky-camera/*-summary.json`.
