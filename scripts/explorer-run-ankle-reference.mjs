import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Euler, Quaternion, Vector3 } from 'three';

// Usage: node scripts/explorer-run-ankle-reference.mjs /path/to/09_01.bvh
const path = process.argv[2];
if (!path) throw new Error('Provide CMU 09_01 BVH path');
const raw = readFileSync(path, 'utf8');
const [hierarchy, motion] = raw.split(/\bMOTION\b/);
const tokens = hierarchy.match(/[{}]|[^\s{}]+/g);
let cursor = 1; // Skip HIERARCHY
const joints = [];
function expect(word) {
  const actual = tokens[cursor++];
  if (actual !== word) throw new Error(`Expected ${word}, got ${actual}`);
}
function parseJoint(parent) {
  const kind = tokens[cursor++];
  const name = kind === 'End' ? (expect('Site'), 'EndSite') : tokens[cursor++];
  const joint = { name, parent, offset: new Vector3(), channels: [] };
  const index = joints.push(joint) - 1;
  expect('{'); expect('OFFSET');
  joint.offset.fromArray(tokens.slice(cursor, cursor + 3).map(Number)); cursor += 3;
  if (tokens[cursor] === 'CHANNELS') {
    cursor++;
    const count = Number(tokens[cursor++]);
    joint.channels = tokens.slice(cursor, cursor + count); cursor += count;
  }
  while (tokens[cursor] !== '}') parseJoint(index);
  cursor++;
}
parseJoint(-1);
const lines = motion.trim().split(/\r?\n/);
const dt = Number(lines[1].split(':')[1]);
const frames = lines.slice(2).filter(Boolean).map(line => line.trim().split(/\s+/).map(Number));
const legIndex = joints.findIndex(j => j.name === 'LeftLeg');
const footIndex = joints.findIndex(j => j.name === 'LeftFoot');
const toeIndex = joints.findIndex(j => j.name === 'LeftToeBase');
if ([legIndex, footIndex, toeIndex].some(i => i < 0)) throw new Error('Missing left leg joints');
const upRest = joints[footIndex].offset.clone().negate().normalize();
const toeRest = joints[toeIndex].offset.clone().normalize();
const lateralRest = upRest.clone().cross(toeRest).normalize();
const restAngle = Math.asin(upRest.dot(toeRest));
const samples = frames.map(values => {
  let k = 0;
  const poses = [];
  for (const joint of joints) {
    const translation = joint.offset.clone();
    const angles = { X: 0, Y: 0, Z: 0 };
    let order = '';
    for (const channel of joint.channels) {
      const value = values[k++];
      const axis = channel[0];
      if (channel.endsWith('position')) translation[axis.toLowerCase()] += value;
      else { angles[axis] = value * Math.PI / 180; order += axis; }
    }
    const rotation = new Quaternion();
    if (order) rotation.setFromEuler(new Euler(angles.X, angles.Y, angles.Z, order));
    const parent = poses[joint.parent];
    const position = parent ? translation.applyQuaternion(parent.rotation).add(parent.position) : translation;
    if (parent) rotation.premultiply(parent.rotation);
    poses.push({ position, rotation });
  }
  if (k !== values.length) throw new Error('Unexpected motion channel count');
  const leg = poses[legIndex], foot = poses[footIndex], toe = poses[toeIndex];
  const up = upRest.clone().applyQuaternion(leg.rotation);
  const lateral = lateralRest.clone().applyQuaternion(leg.rotation);
  const direction = toe.position.clone().sub(foot.position).normalize();
  direction.addScaledVector(lateral, -direction.dot(lateral)).normalize();
  const flex = (Math.asin(Math.max(-1, Math.min(1, up.dot(direction)))) - restAngle) * 180 / Math.PI;
  return { height: foot.position.y, flex };
});
// Approximate midstance at local ankle-height minima, separated by >= 0.20 s.
// Only complete adjacent minima are used. This proxy needs visual/contact review.
const candidates = samples.flatMap((s, i) =>
  i > 0 && i < samples.length - 1 && s.height <= samples[i - 1].height && s.height < samples[i + 1].height ? [i] : []);
const minima = [];
for (const i of candidates) {
  if (!minima.length || i - minima.at(-1) >= Math.round(0.20 / dt)) minima.push(i);
  else if (samples[i].height < samples[minima.at(-1)].height) minima[minima.length - 1] = i;
}
if (minima.length < 2) throw new Error('Insufficient complete cycles');
const curve = Array.from({ length: 16 }, (_, n) => {
  const phase = n / 16;
  const flexes = minima.slice(0, -1).map((start, i) => {
    const x = start + phase * (minima[i + 1] - start);
    const lo = Math.floor(x), fraction = x - lo;
    return samples[lo].flex * (1 - fraction) + samples[lo + 1].flex * fraction;
  });
  return { phase, dorsiflexionDegrees: Number((flexes.reduce((a, b) => a + b, 0) / flexes.length).toFixed(2)) };
});
console.log(JSON.stringify({ sha256: createHash('sha256').update(raw).digest('hex'), frameTime: dt, midstanceFrames: minima, curve }, null, 2));
