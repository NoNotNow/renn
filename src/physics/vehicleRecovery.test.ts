import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import type { Entity } from '@/types/world'

beforeAll(initRapier)
function add(world: PhysicsWorld, entity: Entity) {
  world.addEntity(entity, new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
}
function setup(y: number, upsideDown = true) {
  const world = new PhysicsWorld([0, -9.81, 0])
  add(world, { id: 'ground', bodyType: 'static', shape: { type: 'box', width: 100, height: 1, depth: 100 }, position: [0, -0.5, 0] })
  add(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12, shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, y, 0], rotation: upsideDown ? [0, 0, Math.PI] : [0, 0, 0] })
  return world
}
function upright(world: PhysicsWorld) {
  const q = world.getBody('car')!.rotation()
  return 1 - 2 * (q.x * q.x + q.z * q.z)
}
describe('vehicle automatic recovery', () => {
  it('rights a resting overturned car', () => {
    const world = setup(0.55)
    try { for (let i=0;i<240;i++) world.step(1/60); expect(upright(world)).toBeGreaterThan(0.9) } finally { world.dispose() }
  })
  it('preserves the horizontal heading while recovering', () => {
    const world = setup(0.55)
    try {
      const body = world.getBody('car')!
      const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.7, Math.PI, 'YXZ'))
      body.setRotation(rotation, true)
      for (let i=0;i<240;i++) world.step(1/60)
      const q = body.rotation()
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w))
      expect(upright(world)).toBeGreaterThan(0.9)
      expect(forward.x).toBeCloseTo(-Math.sin(0.7), 1)
      expect(forward.z).toBeCloseTo(-Math.cos(0.7), 1)
    } finally { world.dispose() }
  })
  it('does not teleport into a low ceiling', () => {
    const world = setup(0.55)
    try {
      add(world, { id: 'ceiling', bodyType: 'static', shape: { type: 'box', width: 10, height: 0.4, depth: 10 }, position: [0, 2, 0] })
      for (let i=0;i<240;i++) world.step(1/60)
      expect(upright(world)).toBeLessThan(0.1)
    } finally { world.dispose() }
  })
  it('recovers even if the overturned body is asleep', () => {
    const world = setup(0.55)
    try {
      for (let i=0;i<60;i++) world.step(1/60)
      world.getBody('car')!.sleep()
      for (let i=0;i<180;i++) world.step(1/60)
      expect(upright(world)).toBeGreaterThan(0.9)
    } finally { world.dispose() }
  })
  it('helps a high-centered car only while throttle is held', () => {
    function heightAfter(pressed: boolean) {
      const world = new PhysicsWorld([0, -9.81, 0])
      try {
        add(world, { id: 'block', bodyType: 'static', shape: { type: 'box', width: 0.8, height: 1, depth: 1 }, position: [0, 0.5, 0] })
        add(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12, shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 1.5, 0] })
        const body = world.getBody('car')!
        body.lockRotations(true, true)
        for (let i=0;i<60;i++) world.step(1/60)
        if (pressed) world.setVehicleControl('car', { throttle: 1, steering: 0, power: 300 })
        let maxY = body.translation().y
        for (let i=0;i<160;i++) { world.step(1/60); maxY = Math.max(maxY, body.translation().y) }
        return maxY
      } finally { world.dispose() }
    }
    expect(heightAfter(true)).toBeGreaterThan(heightAfter(false) + 0.04)
  })
  it('does not right an airborne overturned car', () => {
    const world = setup(100)
    try { for (let i=0;i<120;i++) world.step(1/60); expect(upright(world)).toBeLessThan(-0.9) } finally { world.dispose() }
  })
})
