// World script for the Foundry sentinels. Contact is measured at the visible fist.
const id = ctx.entity.id;
const home = id === "baked-visual-nocturne-sentinel-east" ? [458, 7.75, -132] : [435, 7.3, -195];
const activeId = ctx.getCurrentAvatar();
const clearPose = () => ctx.setTransformerParam(id, "custom", "attackPose", {
  shoulder: 0, elbow: 0, waist: 0, weight: 0
});
if (activeId === id) {
  ctx.foundryAttack = undefined;
  clearPose();
  return;
}
const isHuman = entity => !!entity && (entity.model === "global-explorer-model" ||
  entity.characterRef === "explorer" || entity.characterRef === "explorer-fast");
// A driven coupe is a target. An empty parked car is not.
const driving = activeId === "plaza-coupe";
const targetId = driving ? activeId : isHuman(ctx.getEntity(activeId)) ? activeId :
  isHuman(ctx.getEntity("explorer-player")) ? "explorer-player" : null;
const robot = ctx.getPosition(id);
const target = targetId && ctx.getPosition(targetId);
const forward = ctx.getForwardVector(id);
const x = target && robot ? target[0] - robot[0] : 0;
const z = target && robot ? target[2] - robot[2] : 0;
const distance = Math.hypot(x, z);
const inTerritory = !!(target && robot &&
  Math.hypot(target[0] - home[0], target[2] - home[2]) <= 30 &&
  Math.hypot(robot[0] - home[0], robot[2] - home[2]) <= 38);
const inRange = !!(inTerritory && forward && distance > .001 && distance <= 5.2 &&
  Math.abs(target[1] - (robot[1] - 6.9)) <= 3 &&
  (forward[0] * x + forward[2] * z) / distance >= .35);
const attack = ctx.foundryAttack ??= { targetId: null, elapsed: 0, checked: false };
const reset = () => { attack.targetId = null; attack.elapsed = 0; attack.checked = false; };
if (attack.targetId && (attack.targetId !== targetId || !inTerritory)) reset();
if (!attack.targetId && inRange) { attack.targetId = targetId; attack.elapsed = 0; attack.checked = false; }
let shoulder = 0, elbow = 0, waist = 0, weight = 0;
if (attack.targetId && target) {
  attack.elapsed += Math.max(0, ctx.dt || 0);
  const t = attack.elapsed;
  const ease = v => { const u = Math.max(0, Math.min(1, v)); return u * u * (3 - 2 * u); };
  if (t < .65) {
    const u = ease(t / .65);
    shoulder = -2.7 * u;
    elbow = -1.65 * u;
    waist = -.15 * u;
  } else if (t < .9) {
    const u = ease((t - .65) / .25);
    shoulder = -2.7 + 1.55 * u;
    elbow = -1.65 * (1 - u * u);
    waist = -.15 + 1.3 * u;
    // Keep the forearm folded early in the swing, then reach for the target.
    weight = ease((t - .75) / .15);
  } else if (t < 1.12) {
    shoulder = -1.15; waist = 1.15; weight = 1;
  } else if (t < 1.65) {
    const u = 1 - ease((t - 1.12) / .53);
    shoulder = -1.15 * u; waist = 1.15 * u; weight = u;
  }
  // The preceding rendered pose supplies the contact point. Allow the hand
  // to make contact during the impact window and award at most one hit.
  if (t >= .72 && t <= 1.25 && !attack.checked) {
    const fist = ctx.getModelPoint(id, "R_StrikeSocket");
    const gap = fist && ctx.getColliderPointDistance(attack.targetId, fist);
    if (gap !== null && gap !== undefined && gap <= .20) {
      attack.checked = true;
      if (forward) ctx.applyImpact(attack.targetId,
        [forward[0] * 3000, driving ? -1800 : 2800, forward[2] * 3000], fist);
      if (!driving) ctx.setDamage(Math.min(100, ctx.getDamage() + 15));
    } else if (fist && forward) {
      // Loose dynamic props can intercept the swing.
      let nearest = null, nearestGap = .20;
      for (const entity of ctx.entities || []) {
        if (entity.id === id || entity.id === attack.targetId || entity.bodyType !== "dynamic") continue;
        const distance = ctx.getColliderPointDistance(entity.id, fist);
        if (distance !== null && distance <= nearestGap) { nearest = entity.id; nearestGap = distance; }
      }
      if (nearest) {
        attack.checked = true;
        ctx.applyImpact(nearest, [forward[0] * 3000, -1800, forward[2] * 3000], fist);
      }
    }
  }
  if (t >= 1.95) { reset(); shoulder = 0; waist = 0; weight = 0; }
}
ctx.setTransformerParam(id, "custom", "attackPose", {
  shoulder, elbow, waist, weight,
  // Aim at the explorer's foot plane for a ground-level punch.
  target: attack.targetId && target ? (driving ? target : [target[0], target[1] - 1, target[2]]) : null
});
