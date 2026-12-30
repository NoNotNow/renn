import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { CameraController } from '@/camera/cameraController'
import { getRawInputSnapshot, useRawWheelInput } from './rawInput'
import { useTouchCameraGestures } from './touchCameraGestures'
import { setWheelBehavior } from './wheelGesture'
import { wheelZoomLog } from './wheelZoom'

function makeCamera() {
  const scene = new THREE.Scene()
  scene.userData.camera = { control: 'follow', mode: 'follow', target: 'player', distance: 10, height: 2 }
  return new CameraController({
    camera: new THREE.PerspectiveCamera(50, 1, 0.1, 1000),
    scene,
    getEntityPosition: () => new THREE.Vector3(),
  })
}

function touch(target: EventTarget, type: string, id: number, x: number, y: number) {
  target.dispatchEvent(new PointerEvent(type, {
    bubbles: true, pointerType: 'touch', pointerId: id, clientX: x, clientY: y,
  }))
}

describe('touch and trackpad camera parity', () => {
  it('applies equivalent orbit and pinch input to the same camera controls', () => {
    setWheelBehavior('auto')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const container = { current: host }
    const { result, unmount } = renderHook(() => {
      const wheel = useRawWheelInput(container)
      useTouchCameraGestures(container, { wheelRef: wheel })
      return wheel
    })
    const snapshot = () => getRawInputSnapshot({ current: null }, result.current).wheel
    const apply = (camera: CameraController, input: ReturnType<typeof snapshot>) => {
      camera.setOrbitDelta(input.deltaX, input.deltaY)
      camera.zoomByLog(wheelZoomLog(input.mouseWheelDelta ?? 0, input.pinchDelta ?? 0))
      return camera.captureAvatarFocusState()
    }
    const touchCamera = makeCamera()
    const trackpadCamera = makeCamera()

    act(() => {
      touch(host, 'pointerdown', 1, 100, 100)
      touch(host, 'pointerdown', 2, 200, 100)
      touch(window, 'pointermove', 1, 120, 110)
      touch(window, 'pointermove', 2, 220, 110)
    })
    const touchOrbit = snapshot()
    act(() => host.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: -20, deltaY: -10 })))
    const trackpadOrbit = snapshot()
    expect(touchOrbit).toEqual(trackpadOrbit)
    expect(apply(touchCamera, touchOrbit)).toEqual(apply(trackpadCamera, trackpadOrbit))

    act(() => {
      touch(window, 'pointerup', 1, 120, 110)
      touch(window, 'pointerup', 2, 220, 110)
      touch(host, 'pointerdown', 3, 100, 100)
      touch(host, 'pointerdown', 4, 200, 100)
      touch(window, 'pointermove', 3, 90, 100)
      touch(window, 'pointermove', 4, 210, 100)
    })
    const touchPinch = snapshot()
    act(() => host.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -20 })))
    const trackpadPinch = snapshot()
    expect(touchPinch).toEqual(trackpadPinch)
    expect(apply(touchCamera, touchPinch)).toEqual(apply(trackpadCamera, trackpadPinch))
    unmount()
    host.remove()
  })
})
