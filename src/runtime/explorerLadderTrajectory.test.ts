import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { expect, it } from 'vitest'
import { initRapier, PhysicsWorld } from '../physics/rapierPhysics'
import { ExplorerVerticalMotion } from './explorerVerticalMotion'

it('braces and steps on the real collision-checked ladder path in both directions', async () => {
  await initRapier()
  const bytes = readFileSync('public/global/characters/explorer-source.glb')
  const buffer = new ArrayBuffer(bytes.length)
  new Uint8Array(buffer).set(bytes)
  const gltf = await new GLTFLoader().parseAsync(buffer, '')
  const root = new THREE.Group()
  root.add(gltf.scene)
  const motion = ExplorerVerticalMotion.create(root)!
  const world = new PhysicsWorld([0, -9.81, 0])
  const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  const box = (id: string, position: [number, number, number], size: [number, number, number]) => ({
    id, bodyType: 'static' as const, position,
    shape: { type: 'box' as const, width: size[0], height: size[1], depth: size[2] },
  })
  try {
    world.addEntity(box('floor', [0, -0.5, 0], [20, 1, 20]), mesh())
    world.addEntity(box('deck', [0, 1.2, -1.5], [4, 2.4, 3]), mesh())
    world.addEntity({ ...box('ladder', [0, 1.2, 0.04], [1.15, 2.4, 0.12]),
      ladder: true, colliderSensor: true,
      ladderGeometry: { spacing: 0.3, firstRungOffset: 0.2, transitions: true } }, mesh())
    world.addEntity({ id: 'actor', bodyType: 'kinematic', position: [0, 0.94, 0.4],
      shape: { type: 'capsule', radius: 0.28, height: 1.85 },
      characterController: { maxStepHeight: 0.45, verticalMotion: { jumpSpeed: 5, traversal: true } } }, mesh())
    for (let i = 0; i < 10; i++) world.step(1 / 60)
    const palms = { enter: 0, exit: 0 }, feet = { enter: 0, exit: 0 }
    for (let i = 0; i < 200; i++) {
      const body = world.getBody('actor')!
      const before = body.translation()
      world.setNextKinematicPose('actor', before.x, before.y, before.z, [0, 0, 0])
      world.setCharacterMotion('actor', { jump: false, crouch: false, ladderUp: i < 105, ladderDown: i >= 105 })
      world.step(1 / 60)
      const state = world.getCharacterMotionState('actor')!
      const p = body.translation(), q = body.rotation()
      motion.restoreBase()
      root.position.set(p.x, p.y - 0.925, p.z)
      root.quaternion.set(q.x, q.y, q.z, q.w)
        .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI))
      motion.captureBase()
      motion.advance({ ...state, verticalSpeed: state.verticalVelocity }, 1 / 60)
      const crossing = state.ladder?.transition
      if (!crossing) continue
      const t = crossing.kind === 'enter' ? 1 - crossing.progress : crossing.progress
      if (t >= 0.55 && t <= 0.65) {
        const hand = root.getObjectByName('Explorer_L_Hand')!
        const palm = hand.localToWorld(new THREE.Vector3(0.012, -0.035, -0.0136))
        expect(palm.distanceTo(new THREE.Vector3(-0.24, crossing.deckY + 0.015, crossing.edgeZ - 0.17)))
          .toBeLessThan(0.07)
        palms[crossing.kind]++
      }
      if (t >= 0.81 && t <= 0.88) {
        const foot = root.getObjectByName('Explorer_L_Foot')!
        const ball = foot.localToWorld(new THREE.Vector3(0, -0.13, 0.042))
        expect(ball.y).toBeCloseTo(crossing.deckY + 0.04, 2)
        expect(ball.z).toBeLessThan(crossing.edgeZ - 0.1)
        feet[crossing.kind]++
      }
    }
    expect(palms.enter).toBeGreaterThan(0)
    expect(palms.exit).toBeGreaterThan(0)
    expect(feet.enter).toBeGreaterThan(0)
    expect(feet.exit).toBeGreaterThan(0)
  } finally { world.dispose() }
})
