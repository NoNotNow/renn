import { describe, it, expect } from 'vitest'
import { validateWorldDocument, getValidationErrors } from '@/schema/validate'
import { sampleWorld } from '@/data/sampleWorld'
import { createDefaultEntity, type AddableShapeType } from '@/data/entityDefaults'
import type { RennWorld } from '@/types/world'

type MutableValidationWorld = Record<string, unknown> & {
  entities: Array<Record<string, unknown> & { material?: Record<string, unknown> }>
  transformers?: Record<string, Record<string, unknown>>
}

function worldWithOneEntityPerShape(): RennWorld {
  const types: AddableShapeType[] = ['box', 'sphere', 'cylinder', 'capsule', 'cone', 'pyramid', 'plane']
  const entities = types.map((t) => createDefaultEntity(t))
  return {
    version: '1.0',
    world: {
      gravity: [0, -9.81, 0],
      camera: { control: 'free', mode: 'follow', target: entities[0].id, distance: 10, height: 2 },
    },
    entities,
  }
}

describe('validateWorldDocument', () => {
  it('retains the configured horizontal field of view during tolerant validation', () => {
    const world = structuredClone(sampleWorld)
    world.world.fovDegrees = 142
    const warnings: string[] = []
    validateWorldDocument(world, { tolerateAdditionalProperties: true, warningsOut: warnings, logAdditionalProperties: false })
    expect(world.world.fovDegrees).toBe(142)
    expect(warnings).toEqual([])
  })

  it('preserves explicit collider and visibility flags during strict validation', () => {
    const world = structuredClone(sampleWorld)
    world.entities[0]!.colliderEnabled = false
    world.entities[0]!.visible = false
    expect(() => validateWorldDocument(world)).not.toThrow()
    expect(world.entities[0]).toMatchObject({ colliderEnabled: false, visible: false })
  })

  it('does not throw for sampleWorld', () => {
    expect(() => validateWorldDocument(sampleWorld)).not.toThrow()
  })

  it('accepts world.debugTargetLineEntityId for builder target line overlay', () => {
    const world = structuredClone(sampleWorld) as RennWorld
    world.world.debugTargetLineEntityId = 'car'
    expect(() => validateWorldDocument(world)).not.toThrow()
  })

  it('accepts the optional GPU backend settings in a world document', () => {
    const world = structuredClone(sampleWorld) as RennWorld
    world.world.renderBackend = 'webgpu'
    world.world.meshletPipeline = false
    expect(() => validateWorldDocument(world)).not.toThrow()
  })

  it('rejects an unknown renderBackend value', () => {
    const world = structuredClone(sampleWorld) as unknown as { world: Record<string, unknown> }
    world.world.renderBackend = 'vulkan'
    expect(() => validateWorldDocument(world as unknown as RennWorld)).toThrow()
  })

  it('does not throw for world with one entity per addable shape type', () => {
    const world = worldWithOneEntityPerShape()
    expect(() => validateWorldDocument(world)).not.toThrow()
  })

  it('throws for payload missing required "id" on entity', () => {
    const invalid = {
      version: '1.0',
      world: { camera: { control: 'free', mode: 'follow', target: '' } },
      entities: [{ bodyType: 'static' }],
    }
    expect(() => validateWorldDocument(invalid)).toThrow(/Invalid world/)
  })

  it('throws for invalid entity shape structure', () => {
    const invalid: unknown = {
      version: '1.0',
      world: { camera: { control: 'free', mode: 'follow', target: '' } },
      entities: [
        {
          id: 'bad',
          shape: { type: 'box', width: 1 },
          // missing height, depth for box
        },
      ],
    }
    expect(() => validateWorldDocument(invalid)).toThrow(/Invalid world/)
  })

  it('embeds failing instancePath and offending value for additionalProperties', () => {
    const invalid = structuredClone(sampleWorld) as unknown as MutableValidationWorld
    invalid.entities[0].material = { ...(invalid.entities[0].material ?? {}), bogus: 123 }

    expect(() => validateWorldDocument(invalid)).toThrow(/Invalid world/)
    expect(() => validateWorldDocument(invalid)).toThrow(/\/entities\/0\/material/)
    expect(() => validateWorldDocument(invalid)).toThrow(/value:/)
    expect(() => validateWorldDocument(invalid)).toThrow(/bogus/)
  })

  it('can tolerate additionalProperties by stripping unknown keys', () => {
    const invalid = structuredClone(sampleWorld) as unknown as MutableValidationWorld
    invalid.entities[0].material = { ...(invalid.entities[0].material ?? {}), bogus: 123 }

    expect(() =>
      validateWorldDocument(invalid, {
        tolerateAdditionalProperties: true,
        logAdditionalProperties: false,
      })
    ).not.toThrow()

    expect(invalid.entities[0].material).not.toHaveProperty('bogus')
  })

  it('keeps arrow-key bindings and strips unknown inputMapping.keyboard keys', () => {
    const w = structuredClone(sampleWorld) as unknown as MutableValidationWorld
    if (!w.transformers) w.transformers = {}
    w.transformers['test_tf_input'] = {
      type: 'input',
      priority: 0,
      enabled: true,
      inputMapping: {
        keyboard: {
          w: 'pitch_forward',
          s: 'pitch_back',
          a: 'roll_left',
          d: 'roll_right',
          arrowUp: 'pitch_forward',
          arrowDown: 'pitch_back',
          arrowLeft: 'roll_left',
          arrowRight: 'roll_right',
          tab: 'cycle',
        },
      },
    }
    w.entities[0].transformers = ['test_tf_input']
    expect(() =>
      validateWorldDocument(w, { tolerateAdditionalProperties: true, logAdditionalProperties: false })
    ).not.toThrow()
    const keyboard = (w.transformers!['test_tf_input'].inputMapping as {
      keyboard: Record<string, unknown>
    }).keyboard
    expect(keyboard).toHaveProperty('arrowUp')
    expect(keyboard).toHaveProperty('arrowLeft')
    expect(keyboard).not.toHaveProperty('tab')
  })

  it('appends warningsOut when stripping unknown fields', () => {
    const invalid = structuredClone(sampleWorld) as unknown as MutableValidationWorld
    invalid.entities[0].material = { ...(invalid.entities[0].material ?? {}), bogus: 123 }
    const warnings: string[] = []
    validateWorldDocument(invalid, {
      tolerateAdditionalProperties: true,
      logAdditionalProperties: false,
      warningsOut: warnings,
    })
    expect(warnings.length).toBe(1)
    expect(warnings[0]).toMatch(/Unknown or deprecated fields/)
    expect(warnings[0]).toMatch(/bogus/)
  })

  it('accepts trimesh simplification maxError above 1', () => {
    const w = {
      version: '1.0' as const,
      world: { camera: { control: 'free' as const, mode: 'follow' as const, target: '', distance: 10, height: 2 } },
      entities: [
        {
          id: 'plane_trimesh',
          shape: {
            type: 'trimesh' as const,
            model: 'Neat_Model',
            simplification: {
              enabled: true,
              maxTriangles: 1057,
              algorithm: 'meshoptimizer' as const,
              maxError: 5,
            },
          },
        },
      ],
    }
    expect(() => validateWorldDocument(w)).not.toThrow()
    const shape = w.entities[0].shape as Extract<RennWorld['entities'][0]['shape'], { type: 'trimesh' }>
    expect(shape.simplification?.maxError).toBe(5)
  })

  it('tolerates extra keyboard keys even when parent objects are frozen (deep clone strip)', () => {
    const w = structuredClone(sampleWorld) as unknown as MutableValidationWorld
    const keyboard = { w: 'pitch_forward', arrowUp: 'pitch_forward' }
    Object.freeze(keyboard)
    if (!w.transformers) w.transformers = {}
    w.transformers['test_tf_frozen'] = {
      type: 'input',
      priority: 0,
      enabled: true,
      inputMapping: { keyboard },
    }
    Object.freeze(w.transformers['test_tf_frozen'].inputMapping)
    w.entities[0].transformers = ['test_tf_frozen']
    expect(() =>
      validateWorldDocument(w, { tolerateAdditionalProperties: true, logAdditionalProperties: false })
    ).not.toThrow()
  })
})

describe('getValidationErrors', () => {
  it('returns empty array for valid world', () => {
    const errors = getValidationErrors(sampleWorld)
    expect(errors).toEqual([])
  })

  it('returns error messages for invalid world', () => {
    const invalid = { version: '1.0', world: {}, entities: [{}] }
    const errors = getValidationErrors(invalid)
    expect(errors.length).toBeGreaterThan(0)
    expect(errors.some((e) => e.includes('id') || e.includes('required'))).toBe(true)
  })
})

it('validates adaptive camera tuning within its supported bounds', () => {
  const world = structuredClone(sampleWorld)
  world.world.camera = { mode: 'thirdPerson', control: 'follow', target: 'ball', safeFollow: true,
    adaptiveFollow: { smoothing: 9, lookAhead: 0.12, recoveryDelay: 0.25, overviewHeight: 16 } }
  expect(() => validateWorldDocument(world)).not.toThrow()
  world.world.camera.adaptiveFollow!.smoothing = 100
  expect(() => validateWorldDocument(world)).toThrow()
})

it('accepts a three-axis follow target offset', () => {
  const world = structuredClone(sampleWorld)
  world.world.camera = { mode: 'thirdPerson', control: 'follow', target: 'ball', followTargetOffset: [1, -2, 0.5] }
  expect(() => validateWorldDocument(world)).not.toThrow()
  const invalid = structuredClone(world) as unknown as { world: { camera: { followTargetOffset: number[] } } }
  invalid.world.camera.followTargetOffset = [1, 2]
  expect(() => validateWorldDocument(invalid as unknown as RennWorld)).toThrow()
})
