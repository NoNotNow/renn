/**
 * Default transformer configurations for the Builder "Add transformer" dropdown.
 * Each preset provides a sensible starting config that users can edit.
 */

import type { PresetTransformerType, TransformerConfig } from '@/types/transformer'
import { CAR_PRESET } from '@/input/inputPresets'
import { defaultCustomTransformerCode } from './customCodeTransformer'

export const TRANSFORMER_PRESET_OPTIONS: { value: string; label: string }[] = [
  { value: 'input', label: 'input' },
  { value: 'car2', label: 'car2' },
  { value: 'person', label: 'person' },
  { value: 'targetPoseInput', label: 'targetPoseInput' },
  { value: 'kinematicMovement', label: 'kinematicMovement' },
  { value: 'wanderer', label: 'wanderer' },
  { value: 'follow', label: 'follow' },
  { value: 'custom', label: 'custom (code)' },
]

/** Preset transformer `type` values (single source for UI + JSON preset folders). */
export const TRANSFORMER_PRESET_TYPES: PresetTransformerType[] = TRANSFORMER_PRESET_OPTIONS.map(
  (o) => o.value as PresetTransformerType,
)

export function isPresetTransformerType(type: string): type is PresetTransformerType {
  return TRANSFORMER_PRESET_TYPES.includes(type as PresetTransformerType)
}

/**
 * Returns the default TransformerConfig for the given type.
 * Used when adding a transformer via the Builder dropdown.
 */
export function getDefaultTransformerConfig(type: string): TransformerConfig {
  switch (type) {
    case 'input':
      return {
        type: 'input',
        priority: 0,
        enabled: true,
        inputMapping: CAR_PRESET,
      }
    case 'car2':
      return {
        type: 'car2',
        priority: 10,
        enabled: true,
        params: {
          power: 400,
          brakeForce: 800,
          steeringIntensity: 0.1,
          steeringSpeed: 0.01,
          lateralGrip: 100,
          tireGripSlipSpeedThreshold: 2,
          lateralGripSlipScale: 0.3,
          jumpImpulse: 200,
        },
      }
    case 'person':
      return {
        type: 'person',
        priority: 10,
        enabled: true,
        params: {
          walkForce: 200,
          runForce: 350,
          maxWalkSpeed: 4,
          maxRunSpeed: 8,
          turnSpeed: 2,
        },
      }
    case 'targetPoseInput':
      return {
        type: 'targetPoseInput',
        priority: 5,
        enabled: true,
        params: {
          speed: 2,
          mode: 'cycle',
          positionEpsilon: 0.05,
          rotationEpsilon: 0.08,
          poses: [
            { position: [0, 0, 0], rotation: [0, 0, 0] },
            { position: [3, 0, 0], rotation: [0, 0, 0] },
          ],
        },
      }
    case 'kinematicMovement':
      return {
        type: 'kinematicMovement',
        priority: 6,
        enabled: true,
        params: {
          maxRotationRate: 6.283185307179586,
        },
      }
    case 'wanderer':
      return {
        type: 'wanderer',
        priority: 5,
        enabled: true,
        params: {
          speed: 2,
          jumpDistance: 3,
          linear: true,
          angular: true,
          perimeter: {
            center: [0, 0, 0],
            halfExtents: [5, 5, 5],
          },
          positionEpsilon: 0.05,
          rotationEpsilon: 0.08,
        },
      }
    case 'follow':
      return {
        type: 'follow',
        priority: 5,
        enabled: true,
        params: {
          targetEntityId: '',
          speed: 2,
          linear: true,
          angular: true,
        },
      }
    case 'custom':
      return {
        type: 'custom',
        priority: 10,
        enabled: true,
        params: {},
        code: defaultCustomTransformerCode(),
      }
    default:
      return {
        type: type as TransformerConfig['type'],
        priority: 10,
        enabled: true,
      }
  }
}
