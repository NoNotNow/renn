/**
 * Attach the returned onUpdate script to each navigation part. The parts'
 * live positions hold collection progress across the separate entity contexts.
 */
export const SELF_HUNT_NAVIGATION_SCRIPT_ID = 'self-hunt-navigation-collect'

export function createSelfHuntNavigationScript({
  partIds = Array.from({ length: 8 }, (_, i) => `self-hunt-nav-${i + 1}`),
  explorerId = 'explorer-player',
  vehicleId = 'plaza-coupe',
  radius = 3,
  heightTolerance = 3,
} = {}) {
  const config = JSON.stringify({ partIds, explorerId, vehicleId, radius, heightTolerance })
  return {
    event: 'onUpdate',
    source: `
const config = ${config};
const id = ctx.entity.id;
if (!config.partIds.includes(id)) return;
const part = ctx.getPosition(id);
if (!part || part[1] < -500) return;
const active = ctx.getCurrentAvatar();
if (active !== config.explorerId && active !== config.vehicleId) return;
const player = ctx.getPosition(active);
if (!player || Math.hypot(player[0] - part[0], player[2] - part[2]) > config.radius ||
    Math.abs(player[1] - part[1]) > config.heightTolerance) return;
// Hide the collectible below the world. The position is shared by all
// instances of this script and is reset with the world.
ctx.setPosition(id, part[0], -1000, part[2]);
const collected = config.partIds.filter(partId => {
  const position = ctx.getPosition(partId);
  return position && position[1] < -500;
}).length;
ctx.snackbar("Navigationsteil eingesammelt. " + collected + "/" + config.partIds.length, 4);
`
  }
}
