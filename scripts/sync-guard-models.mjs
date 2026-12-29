/** Copy the generated example-world guard models to the shared character library. */
import { copyFile } from 'node:fs/promises'

const source = 'public/exampleWorlds/self_hunt_rebuild/assets/'
const destination = 'public/global/characters/'
for (const [generated, shared] of [
  ['foundry-robot-articulated', 'foundry-sentinel'],
  ['alien-vine-guard', 'nox-vine'],
  ['robot-surveyor', 'surveyor'],
  ['robot-hauler-guard', 'tracked-hauler'],
  ['robot-hover-drone', 'maintenance-drone'],
]) {
  await copyFile(source + generated + '.glb', destination + shared + '.glb')
}
