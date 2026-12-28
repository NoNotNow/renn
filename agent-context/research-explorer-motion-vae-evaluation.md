# Explorer Motion VAE experiment

## Result

An isolated JavaScript port of the [EA/UBC Motion VAE](https://github.com/electronicarts/character-motion-vaes) joystick actor and mixture decoder produced finite output for five 90-frame runs. It did not demonstrate reliable directional or stop tracking in this preliminary test. It is not connected to the runtime. The experiment has no PyTorch parity check or retargeted visual inspection, so it cannot establish the quality of the upstream model.

At a commanded speed of 0.25 source units per frame, the mean local root displacement over frames 30–89 was as follows. The stop command used speed zero.

| Command | Mean local delta X, Y | Mean yaw |
| --- | --- | --- |
| Forward | 0.411, −0.019 | −0.002 |
| Side + | 0.400, −0.024 | −0.017 |
| Side − | 0.346, 0.027 | 0.024 |
| Back | 0.157, 0.027 | 0.080 |
| Stop | 0.324, −0.013 | −0.009 |

The upstream environment uses 30 Hz, a 267-value pose history and two joystick values. The controller produces a 32-value latent vector, scaled by four before decoding. The decoder uses six experts and outputs a source pose representation with root motion, joint positions and velocities. This requires a separate skeleton retargeter and contact handling for the explorer. The test uses the upstream sample pose and a fixed world command angle, updating the source facing from predicted yaw. The measured JS execution time was roughly 1.4–1.8 ms/frame on the test Mac, excluding rendering and retargeting. This is not a browser performance measurement.

## Reproduce

The script [evaluate-explorer-motion-vae.cjs](../scripts/evaluate-explorer-motion-vae.cjs) is an experimental independent port of the upstream inference math. Download the three files from the [upstream repository](https://github.com/electronicarts/character-motion-vaes) into a temporary directory, then run `node scripts/evaluate-explorer-motion-vae.cjs DIRECTORY`.

| Upstream path | SHA-256 |
| --- | --- |
| `vae_motion/models/con_JoystickEnv-v0.safetensors` | `81b62b9bec3b926ce3474849e96a1db215ec9dcd745c6b50d2975e08b1b28b3c` |
| `vae_motion/models/posevae_c1_e6_l32.safetensors` | `5c77e84f3de3469b9f390c280739992eec8a3e5c5323effa1f4b908368459e40` |
| `environments/pose0.npy` | `8a1a9e5ab12a70d016b6a91b5c58c11a6acf420319f7827644fec80d98d1ea3a` |

No upstream weights or motion files are distributed with Renn. The upstream repository has a BSD-3-Clause code license. Verify model and training-data terms separately before distributing weights. Before adopting this approach, compare outputs against the upstream PyTorch implementation on identical inputs, inspect the generated pose visually, and test retargeting and contact quality against the procedural baseline.
