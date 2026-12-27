import { describe, it, expect, vi } from 'vitest'
import * as THREE from 'three'
import {
  REAR_VIEW_ASPECT,
  REAR_VIEW_BACK_CLEARANCE_M,
  REAR_VIEW_BACK_FALLBACK_M,
  REAR_VIEW_BEZEL_PX,
  REAR_VIEW_FOV_DEG,
  REAR_VIEW_LIFT_M,
  REAR_VIEW_MAX_DISTANCE_M,
  REAR_VIEW_TOP_FRAC,
  REAR_VIEW_WIDTH_FRAC,
  aimRearViewCamera,
  ensureRearViewCamera,
  renderRearViewMirror,
  resolveRearViewEyeInto,
  resolveRearViewPaneRect,
} from '@/runtime/rearViewMirror'

const W = 1000
const H = 600

describe('resolveRearViewPaneRect', () => {
  it('centres the pane horizontally with the configured width fraction', () => {
    const pane = resolveRearViewPaneRect(W, H)
    expect(pane.width).toBe(Math.round(W * REAR_VIEW_WIDTH_FRAC))
    expect(pane.x).toBe(Math.round((W - pane.width) / 2))
    expect(pane.x + pane.width).toBe(W - pane.x)
  })

  it('keeps the configured aspect ratio and sits near the top', () => {
    const pane = resolveRearViewPaneRect(W, H)
    expect(pane.width / pane.height).toBeCloseTo(REAR_VIEW_ASPECT, 1)
    expect(pane.y).toBe(Math.round(H * REAR_VIEW_TOP_FRAC))
  })

  it('has no pane when the scene box is too small', () => {
    expect(resolveRearViewPaneRect(0, 0)).toEqual({ x: 0, y: 0, width: 0, height: 0 })
    expect(resolveRearViewPaneRect(20, 20).width).toBe(0)
  })

  it('never leaves the scene box on very short viewports', () => {
    const pane = resolveRearViewPaneRect(900, 60)
    expect(pane.x).toBeGreaterThanOrEqual(0)
    expect(pane.y).toBeGreaterThanOrEqual(0)
    expect(pane.y + pane.height).toBeLessThanOrEqual(60)
  })

  it('scales with the scene width but keeps a legible frame', () => {
    const narrow = resolveRearViewPaneRect(220, 400)
    const wide = resolveRearViewPaneRect(1920, 1080)
    expect(narrow.width).toBeGreaterThanOrEqual(32)
    expect(wide.width).toBeGreaterThan(narrow.width)
    expect(wide.height).toBeGreaterThan(narrow.height)
  })
})

describe('ensureRearViewCamera', () => {
  it('creates one camera per slot and reuses it', () => {
    const drive = new THREE.PerspectiveCamera(55, 2, 0.25, 900)
    const ref = { current: null as THREE.PerspectiveCamera | null }
    const first = ensureRearViewCamera(ref, drive)
    const second = ensureRearViewCamera(ref, drive)
    expect(first).toBe(second)
    expect(ref.current).toBe(first)
    expect(first?.near).toBe(0.25)
    expect(first?.far).toBe(REAR_VIEW_MAX_DISTANCE_M)
    expect(drive.far).toBe(900)
    expect(first?.fov).toBe(REAR_VIEW_FOV_DEG)
  })

  it('returns null without a slot', () => {
    expect(ensureRearViewCamera(undefined, new THREE.PerspectiveCamera())).toBeNull()
  })
})

describe('resolveRearViewEyeInto', () => {
  const forward: [number, number, number] = [0, 0, -1]

  it('sits behind the body, clear of its rear face', () => {
    const out: [number, number, number] = [0, 0, 0]
    const ok = resolveRearViewEyeInto({ bodyCentre: [5, 1, -3], forward, bodySize: 4 }, out)
    expect(ok).toBe(true)
    // Car faces −Z, so "behind" is +Z: half of the 4 m body plus the clearance gap.
    expect(out).toEqual([5, 1 + REAR_VIEW_LIFT_M, -3 + 2 + REAR_VIEW_BACK_CLEARANCE_M])
  })

  it('falls back to a fixed offset when the body size is unknown', () => {
    const out: [number, number, number] = [0, 0, 0]
    resolveRearViewEyeInto({ bodyCentre: [0, 0, 0], forward, bodySize: 0 }, out)
    expect(out[2]).toBeCloseTo(REAR_VIEW_BACK_FALLBACK_M)
    resolveRearViewEyeInto({ bodyCentre: [0, 0, 0], forward }, out)
    expect(out[2]).toBeCloseTo(REAR_VIEW_BACK_FALLBACK_M)
  })

  it('scales the distance with long vehicles but stays bounded', () => {
    const out: [number, number, number] = [0, 0, 0]
    resolveRearViewEyeInto({ bodyCentre: [0, 0, 0], forward, bodySize: 12 }, out)
    expect(out[2]).toBeCloseTo(6 + REAR_VIEW_BACK_CLEARANCE_M)
    resolveRearViewEyeInto({ bodyCentre: [0, 0, 0], forward, bodySize: 400 }, out)
    expect(out[2]).toBeLessThanOrEqual(12)
  })

  it('ignores the body pitch when stepping back', () => {
    const out: [number, number, number] = [0, 0, 0]
    resolveRearViewEyeInto({ bodyCentre: [0, 2, 0], forward: [0, 0.7, -0.7], bodySize: 4 }, out)
    expect(out[0]).toBeCloseTo(0)
    expect(out[1]).toBeCloseTo(2 + REAR_VIEW_LIFT_M)
    expect(out[2]).toBeCloseTo(2 + REAR_VIEW_BACK_CLEARANCE_M)
  })

  it('refuses a degenerate forward', () => {
    const out: [number, number, number] = [1, 2, 3]
    expect(resolveRearViewEyeInto({ bodyCentre: [0, 0, 0], forward: [0, 1, 0], bodySize: 4 }, out)).toBe(
      false,
    )
    expect(out).toEqual([1, 2, 3])
  })
})

describe('aimRearViewCamera', () => {
  const forward = (x: number, y: number, z: number): [number, number, number] => [x, y, z]

  it('puts the camera on the body and looks backwards along its forward', () => {
    const cam = new THREE.PerspectiveCamera()
    const ok = aimRearViewCamera({
      camera: cam,
      eye: [5, 2, -3],
      forward: forward(0, 0, -1),
      aspect: 2.5,
    })
    expect(ok).toBe(true)
    expect(cam.position.toArray()).toEqual([5, 2, -3])
    const dir = cam.getWorldDirection(new THREE.Vector3())
    // Body faces -Z, so the mirror looks +Z and slightly down.
    expect(dir.z).toBeGreaterThan(0.9)
    expect(dir.y).toBeLessThan(0)
    expect(cam.aspect).toBe(2.5)
    expect(cam.fov).toBe(REAR_VIEW_FOV_DEG)
  })

  it('ignores pitch and roll of the source forward (Y is dropped)', () => {
    const cam = new THREE.PerspectiveCamera()
    aimRearViewCamera({
      camera: cam,
      eye: [0, 1, 0],
      forward: forward(0, 0.9, -1),
      aspect: 2,
      pitchDownDeg: 0,
    })
    const dir = cam.getWorldDirection(new THREE.Vector3())
    expect(dir.y).toBeCloseTo(0, 5)
    expect(dir.x).toBeCloseTo(0, 5)
    expect(dir.z).toBeCloseTo(1, 5)
  })

  it('refuses a degenerate forward and leaves the camera alone', () => {
    const cam = new THREE.PerspectiveCamera()
    cam.position.set(1, 2, 3)
    const ok = aimRearViewCamera({ camera: cam, eye: [9, 9, 9], forward: forward(0, 1, 0), aspect: 2 })
    expect(ok).toBe(false)
    expect(cam.position.toArray()).toEqual([1, 2, 3])
  })
})

function makeRenderer(width: number, height: number) {
  const render = vi.fn()
  const calls: string[] = []
  const renderer = {
    domElement: { clientWidth: width, clientHeight: height },
    shadowMap: { enabled: true, autoUpdate: true },
    render,
    setScissorTest: vi.fn((on: boolean) => calls.push(`scissorTest:${on}`)),
    setViewport: vi.fn((x: number, y: number, w: number, h: number) =>
      calls.push(`viewport:${x},${y},${w},${h}`),
    ),
    setScissor: vi.fn((x: number, y: number, w: number, h: number) =>
      calls.push(`scissor:${x},${y},${w},${h}`),
    ),
  } as unknown as THREE.WebGLRenderer
  return { renderer, render, calls, raw: renderer as unknown as { shadowMap: { autoUpdate: boolean } } }
}

describe('renderRearViewMirror', () => {
  it('renders through a small reusable surface and restores the target and shadows', () => {
    const { renderer, raw, render } = makeRenderer(W, H)
    Object.assign(renderer, { autoClear: true })
    let target: THREE.WebGLRenderTarget | null = null
    const targets: (THREE.WebGLRenderTarget | null)[] = []
    Object.assign(renderer, {
      getRenderTarget: () => target,
      setRenderTarget: (next: THREE.WebGLRenderTarget | null) => {
        target = next
        targets.push(next)
      },
    })
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    const pane = resolveRearViewPaneRect(W, H)
    render.mockImplementation(() => {
      expect(raw.shadowMap.autoUpdate).toBe(false)
      expect(renderer.shadowMap.enabled).toBe(true)
    })
    renderRearViewMirror({ renderer, scene, camera, pane })
    expect(targets[0]?.width).toBeLessThanOrEqual(160)
    expect(targets[0]?.texture.magFilter).toBe(THREE.NearestFilter)
    expect(targets[1]).toBeNull()
    expect(render).toHaveBeenNthCalledWith(1, scene, camera)
    expect(render).toHaveBeenCalledTimes(2)
    expect(renderer.shadowMap.enabled).toBe(true)
    expect(renderer.autoClear).toBe(true)
    renderRearViewMirror({ renderer, scene, camera, pane })
    expect(targets[2]).toBe(targets[0])
  })

  it('restores the target and shadows if the offscreen pass fails', () => {
    const { renderer } = makeRenderer(W, H)
    const setRenderTarget = vi.fn()
    Object.assign(renderer, { getRenderTarget: () => null, setRenderTarget })
    renderer.render = () => { throw new Error('boom') }
    expect(() => renderRearViewMirror({
      renderer, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(),
      pane: resolveRearViewPaneRect(W, H),
    })).toThrow('boom')
    expect(setRenderTarget).toHaveBeenLastCalledWith(null)
    expect(renderer.shadowMap.enabled).toBe(true)
  })

  it('renders the mirror camera into the pane and restores the full viewport', () => {
    const { renderer, render, calls } = makeRenderer(W, H)
    const scene = new THREE.Scene()
    const cam = new THREE.PerspectiveCamera()
    const pane = resolveRearViewPaneRect(W, H)

    const drew = renderRearViewMirror({ renderer, scene, camera: cam, pane })

    expect(drew).toBe(true)
    expect(render).toHaveBeenCalledWith(scene, cam)
    const glY = H - pane.y - pane.height
    expect(calls).toEqual([
      'scissorTest:true',
      `viewport:${pane.x},${glY},${pane.width},${pane.height}`,
      `scissor:${pane.x},${glY},${pane.width},${pane.height}`,
      'scissorTest:false',
      `viewport:0,0,${W},${H}`,
      `scissor:0,0,${W},${H}`,
    ])
  })

  it('reuses the shadow maps of the main pass', () => {
    const { renderer, raw } = makeRenderer(W, H)
    let autoUpdateDuringPass: boolean | null = null
    ;(renderer.render as unknown as (s: THREE.Scene, c: THREE.Camera) => void) = () => {
      autoUpdateDuringPass = raw.shadowMap.autoUpdate
    }
    renderRearViewMirror({
      renderer,
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      pane: resolveRearViewPaneRect(W, H),
    })
    expect(autoUpdateDuringPass).toBe(false)
    expect(raw.shadowMap.autoUpdate).toBe(true)
  })

  it('restores renderer state even when the pass throws', () => {
    const { renderer, calls } = makeRenderer(W, H)
    renderer.render = () => {
      throw new Error('boom')
    }
    expect(() =>
      renderRearViewMirror({
        renderer,
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(),
        pane: resolveRearViewPaneRect(W, H),
      }),
    ).toThrow('boom')
    expect(calls[calls.length - 1]).toBe(`scissor:0,0,${W},${H}`)
  })

  it('skips the pass without a pane or a canvas', () => {
    const { renderer, render } = makeRenderer(W, H)
    expect(
      renderRearViewMirror({
        renderer,
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(),
        pane: { x: 0, y: 0, width: 0, height: 0 },
      }),
    ).toBe(false)
    ;(renderer as unknown as { domElement: null }).domElement = null
    expect(
      renderRearViewMirror({
        renderer,
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(),
        pane: resolveRearViewPaneRect(W, H),
      }),
    ).toBe(false)
    expect(render).not.toHaveBeenCalled()
  })
})

describe('frame chrome math', () => {
  it('exposes the bezel thickness used by GameHud', () => {
    expect(REAR_VIEW_BEZEL_PX).toBeGreaterThan(0)
  })
})
