import { convertWorld } from './bake-world-assemblies.mjs'
import { kitsuneGroups } from './bake-kitsune-details.mjs'
import { nocturneGroups } from './bake-nocturne-objects.mjs'
import { districtGroups } from './district-assembly-groups.mjs'
import { noxAlienModels } from './nox-alien-models.mjs'
import { villageDetailGroups } from './bake-village-details.mjs'
let input = ''
for await (const chunk of process.stdin) input += chunk
const world = JSON.parse(input)
if (world.entities.some(e => e.id.startsWith('baked-visual-'))) {
  process.stdout.write(JSON.stringify({ world, stats: { groups: 0, alreadyConverted: true } }))
} else {
const additionalGroups = [
  ...kitsuneGroups(world.entities),
  ...nocturneGroups(world.entities),
  ...districtGroups(world.entities),
  ...villageDetailGroups(world.entities),
]
const result = await convertWorld(world, {
  outputDir: process.argv[2],
  additionalGroups,
  replacementModels:noxAlienModels,
  // Ground structures and bridge rails are reachable from the terrain or deck.
  isReachable: e => (e.position?.[1] ?? 0) <= 3.5,
})
process.stdout.write(JSON.stringify(result))

}
