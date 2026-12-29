import { describe, expect, it } from 'vitest'
import { PerspectiveCamera, Scene, Vector3 } from 'three'
import { CameraController } from './cameraController'
import { AvatarSession } from '@/runtime/avatarSession'
import type { CameraConfig } from '@/types/world'

const documentCamera: CameraConfig = {
  control: 'follow', mode: 'thirdPerson', target: 'document-player', distance: 18, height: 3,
}

function setup(cameraConfig?: CameraConfig, sceneCamera: CameraConfig | null = documentCamera) {
  const scene = new Scene()
  if (sceneCamera) scene.userData.camera = { ...sceneCamera }
  const camera = new PerspectiveCamera()
  const controller = new CameraController({
    camera, scene, cameraConfig,
    getEntityPosition: () => new Vector3(),
  })
  return { scene, camera, controller }
}

describe('initial camera configuration', () => {
  it('starts the orbit at the supplied distance even when the scene has the same control and mode', () => {
    const supplied: CameraConfig = { ...documentCamera, target: 'editor-player', distance: 4.5, height: 2 }
    const { controller, scene } = setup(supplied)
    expect(controller.getConfig()).toEqual(supplied)
    expect(controller.captureAvatarFocusState()).toMatchObject({
      target: 'editor-player', distance: 4.5, orbitDistance: 4.5,
    })
    expect(scene.userData.camera).toEqual(documentCamera)
    expect(controller.getConfig()).not.toBe(supplied)
  })

  it('falls back to the scene configuration and then the default', () => {
    expect(setup().controller.captureAvatarFocusState()).toMatchObject({
      target: 'document-player', orbitDistance: 18,
    })
    expect(setup(undefined, null).controller.captureAvatarFocusState()).toMatchObject({
      control: 'free', mode: 'follow', target: '', orbitDistance: 10,
    })
  })

  it('initializes first-person and fluid orbit distances from the supplied mode', () => {
    const first = setup({ ...documentCamera, mode: 'firstPerson', distance: 8 }).controller
    expect(first.captureAvatarFocusState()).toMatchObject({ mode: 'firstPerson', orbitDistance: 0 })
    const fluid = setup({ ...documentCamera, mode: 'fluid', distance: 8, fluidOrbitDistance: 23 }).controller
    expect(fluid.captureAvatarFocusState()).toMatchObject({ mode: 'fluid', orbitDistance: 23 })
  })

  it('uses the supplied target for initial avatar focus without mutating either source configuration', () => {
    const supplied: CameraConfig = { ...documentCamera, target: 'second', distance: 4.5 }
    const { controller, scene } = setup(supplied)
    const controlledEntityIdRef = { current: null as string | null }
    const session = new AvatarSession({
      entities: [{ id: 'first', avatar: {} }, { id: 'second', avatar: {} }],
      worldCamera: supplied, getCameraController: () => controller, controlledEntityIdRef,
    })
    expect(controlledEntityIdRef.current).toBe('second')
    expect(controller.captureAvatarFocusState()).toMatchObject({ target: 'second', orbitDistance: 4.5 })
    session.setCurrentAvatar('first')
    expect(controller.getConfig().target).toBe('first')
    session.setCurrentAvatar('second')
    expect(controller.captureAvatarFocusState()).toMatchObject({ target: 'second', orbitDistance: 4.5 })
    expect(supplied.target).toBe('second')
    expect(scene.userData.camera).toEqual(documentCamera)
  })
})
