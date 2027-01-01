import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { expect, it } from 'vitest'
import { initRapier, PhysicsWorld } from '../physics/rapierPhysics'
import { CharacterAnimation, registerCharacterClips } from './characterAnimation'

it('clears the upper deck and releases the explorer into walking', async () => {
  await initRapier()
  const bytes = readFileSync('public/global/characters/explorer-source.glb')
  const buffer = new ArrayBuffer(bytes.length)
  new Uint8Array(buffer).set(bytes)
  const model = await new GLTFLoader().parseAsync(buffer, '')
  const entity = new THREE.Group()
  entity.add(model.scene)
  model.scene.rotation.y = Math.PI
  registerCharacterClips(entity, model.scene, model.animations)
  const animation = CharacterAnimation.create(entity)!
  const meshes: THREE.Mesh[] = []
  model.scene.traverse(node => { if (node instanceof THREE.Mesh) meshes.push(node) })
  const world = new PhysicsWorld([0, -9.81, 0])
  const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  const box = (id: string, position: [number, number, number], size: [number, number, number]) => ({
    id, bodyType: 'static' as const, position,
    shape: { type: 'box' as const, width: size[0], height: size[1], depth: size[2] },
  })
  try {
    world.addEntity(box('floor', [0, -0.5, 0], [20, 1, 20]), mesh())
    world.addEntity(box('deck', [0, 1.2, -1.5], [4, 2.4, 3]), mesh())
    world.addEntity({ ...box('ladder', [0, 1.2, 0.04], [1.15, 2.4, 0.12]), ladder: true,
      colliderSensor: true, ladderGeometry: { spacing: 0.3, firstRungOffset: 0.2, transitions: true } }, mesh())
    world.addEntity({ id: 'actor', bodyType: 'kinematic', position: [0, 0.94, 0.4],
      shape: { type: 'capsule', radius: 0.28, height: 1.85 }, characterController: {
        maxStepHeight: 0.45, verticalMotion: { jumpSpeed: 5, traversal: true },
      } }, mesh())
    for (let i = 0; i < 10; i++) world.step(1 / 60)
    const body = world.getBody('actor')!
    const vertex = new THREE.Vector3()
    const ground = (p: THREE.Vector3) => ({ point: new THREE.Vector3(p.x, 2.4, p.z), normal: new THREE.Vector3(0, 1, 0) })
    let walking = false, previous: THREE.Vector3[] | undefined
    let maxPenetration = 0, maxHandStep = 0, maxFootStep = 0, handoff = 0
    let lastRightGrip = -1, firstLeftBrace = -1
    for (let i = 0; i < 105; i++) {
      const before = body.translation()
      world.setNextKinematicPose('actor', before.x, before.y, before.z - (walking ? 1.8 / 60 : 0), [0, 0, 0])
      world.setCharacterMotion('actor', { jump: false, crouch: false, ladderUp: !walking })
      world.step(1 / 60)
      const state = world.getCharacterMotionState('actor')!
      const p = body.translation(), q = body.rotation()
      const firstWalk = !walking && state.grounded && p.y > 3.2 && !state.ladder
      if (firstWalk) walking = true
      entity.position.set(p.x, p.y - 0.925, p.z)
      entity.quaternion.set(q.x, q.y, q.z, q.w)
      animation.advance(entity.position, 1 / 60, i > 30 ? ground : undefined, state)
      entity.updateMatrixWorld(true)
      const hands = ['L', 'R'].map(side => model.scene.getObjectByName(`Explorer_${side}_Hand`)! 
        .localToWorld(new THREE.Vector3(side === 'L' ? 0.012 : -0.012, -0.035, -0.0136)))
      const feet = ['L', 'R'].map(side => model.scene.getObjectByName(`Explorer_${side}_Foot`)! 
        .localToWorld(new THREE.Vector3(0, -0.13, 0.042)))
      const wrist = model.scene.getObjectByName('Explorer_R_Hand')!.getWorldPosition(new THREE.Vector3())
      const rung = THREE.MathUtils.clamp(Math.round((wrist.y - 0.075 - 0.2) / 0.3), 0, 7)
      if (Math.hypot(wrist.y - (0.2 + rung * 0.3 + 0.075), wrist.z - 0.11) < 0.045 && wrist.z > 0) lastRightGrip = i
      if (firstLeftBrace < 0 && hands[0]!.z < -0.1 && Math.abs(hands[0]!.y - 2.415) < 0.035) firstLeftBrace = i
      const points = [...hands, ...feet]
      if (state.ladder?.transition && previous) {
        for (let j = 0; j < points.length; j++) {
          const step = points[j]!.distanceTo(previous[j]!)
          if (j < 2) maxHandStep = Math.max(maxHandStep, step)
          else maxFootStep = Math.max(maxFootStep, step)
        }
        for (const part of meshes) {
          const positions = part.geometry.getAttribute('position')
          for (let j = 0; j < positions.count; j += 3) {
            part.getVertexPosition(j, vertex).applyMatrix4(part.matrixWorld)
            const depth = Math.min(-vertex.z, 2.4 - vertex.y, 2 - Math.abs(vertex.x), vertex.z + 3, vertex.y)
            maxPenetration = Math.max(maxPenetration, depth)
          }
        }
      }
      if (firstWalk && previous) handoff = Math.max(...points.map((point, index) => point.distanceTo(previous![index]!)))
      previous = points
    }
    expect(walking).toBe(true)
    expect(firstLeftBrace).toBeGreaterThan(0)
    expect(lastRightGrip).toBeGreaterThanOrEqual(firstLeftBrace)
    expect(maxPenetration).toBeLessThan(0.015)
    expect(maxHandStep).toBeLessThan(0.17)
    expect(maxFootStep).toBeLessThan(0.16)
    expect(handoff).toBeLessThan(0.13)
  } finally { animation.dispose(); world.dispose() }
})
