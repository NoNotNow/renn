import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { applyLadderContacts } from './explorerLadderContacts'

describe('explorer ladder contacts', () => {
  it('plants the exported explorer on rungs through a climb with nested model scales', async () => {
    const bytes = readFileSync('public/global/characters/explorer-source.glb')
    const buffer = new ArrayBuffer(bytes.length)
    new Uint8Array(buffer).set(bytes)
    const gltf = await new GLTFLoader().parseAsync(buffer, '')
    const root = new THREE.Group()
    root.add(gltf.scene)
    root.rotation.y = Math.PI
    root.scale.setScalar(1.85)
    gltf.scene.scale.multiplyScalar(1 / 1.85)
    root.position.z = 0.4
    const ladder = { x: 0, y: 2, z: 0, height: 4, spacing: 0.3, firstRung: 0.2 }
    const rotations = new Map<THREE.Object3D, THREE.Quaternion>()
    gltf.scene.traverse(node => rotations.set(node, node.quaternion.clone()))
    const rungError = (y: number, offset: number) => {
      const index = (y - offset - ladder.firstRung) / ladder.spacing
      return Math.abs(index - Math.round(index)) * ladder.spacing
    }
    let swingingFeet = 0
    for (let frame = 0; frame < 120; frame++) {
      for (const [node, rotation] of rotations) node.quaternion.copy(rotation)
      root.position.y = 0.5 + frame * 0.005
      root.updateMatrixWorld(true)
      applyLadderContacts(root, ladder)
      let feet = 0, hands = 0
      for (const side of ['L', 'R']) {
        const foot = root.getObjectByName(`Explorer_${side}_Foot`)!
        const hand = root.getObjectByName(`Explorer_${side}_Hand`)!
        const ball = new THREE.Vector3(0, -0.13, 0.042).applyMatrix4(foot.matrixWorld)
        const wrist = hand.getWorldPosition(new THREE.Vector3())
        const footOnBar = Math.abs(ball.z - 0.03) < 1e-4 && rungError(ball.y, 0.04) < 1e-4
        const handOnBar = Math.abs(wrist.z - 0.07) < 1e-4 && rungError(wrist.y, 0.075) < 1e-4
        if (footOnBar) feet++
        if (handOnBar) hands++
        if (ball.z > 0.20) swingingFeet++
      }
      expect(feet, `feet at frame ${frame}`).toBeGreaterThanOrEqual(1)
      expect(hands, `hands at frame ${frame}`).toBeGreaterThanOrEqual(1)
    }
    expect(swingingFeet).toBeGreaterThan(10)
  })
})
