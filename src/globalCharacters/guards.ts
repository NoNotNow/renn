import type { Entity, Vec3 } from '@/types/world'
import type { TransformerDef, TransformerPipe } from '@/types/transformer'
import {
  GUARD_ARM, GUARD_DRIVE, GUARD_HOVER, GUARD_INPUT, GUARD_STRIKE, GUARD_TRANSFORMERS, GUARD_WALK,
  HAULER_INPUT, NOX_GRIP, NOX_WALK,
} from './guardControls'

export type GlobalCharacterDefinition = {
  entity: Omit<Entity, 'id'>
  transformers: Record<string, TransformerDef>
  transformerPipes?: Record<string, TransformerPipe>
}

const camera = (distance: number, height: number) => ({
  enabled: true, preferredCamera: { control: 'follow' as const, mode: 'thirdPerson' as const, distance, height },
})
const stages = (...ids: string[]): Record<string, TransformerDef> =>
  Object.fromEntries(ids.map(id => [id, GUARD_TRANSFORMERS[id]!]))
const modelRotation: Vec3 = [0, Math.PI, 0]
const groundController = { maxStepHeight: 0.5, maxSlopeAngle: Math.PI / 4, snapToGroundDistance: 0.3 }

export const GUARD_CHARACTERS: Record<string, GlobalCharacterDefinition> = {
  'foundry-sentinel': {
    entity: {
      bodyType: 'kinematic', characterController: groundController,
      shape: { type: 'box', width: 3.5, height: 13.8, depth: 3 },
      model: 'global-foundry-sentinel', modelScale: [14.3, 14.3, 14.3], modelRotation: [...modelRotation],
      modelColliders: [
        { nodeName: 'R_Elbow', shape: { type: 'box', width: .95, height: 3, depth: 1.05 }, offset: [0, -1.7, .15] },
        { nodeName: 'R_StrikeSocket', shape: { type: 'sphere', radius: .55 } },
      ],
      transformers: [GUARD_INPUT, GUARD_WALK, GUARD_STRIKE], avatar: camera(24, 9),
    },
    transformers: stages(GUARD_INPUT, GUARD_WALK, GUARD_STRIKE),
  },
  'nox-vine': {
    entity: {
      bodyType: 'kinematic', characterController: groundController,
      shape: { type: 'box', width: 5.46, height: 12.48, depth: 3.9 },
      model: 'global-nox-vine', modelScale: [19.5, 19.5, 19.5], modelRotation: [...modelRotation],
      modelPosition: [0, 3.386839966174476, 0],
      transformers: [GUARD_INPUT, NOX_WALK, NOX_GRIP], avatar: camera(30, 12),
    },
    transformers: stages(GUARD_INPUT, NOX_WALK, NOX_GRIP),
  },
  'tracked-hauler': {
    entity: {
      bodyType: 'dynamic', mass: 2500, friction: 0.35, linearDamping: 0.2, angularDamping: 3,
      vehicleSuspension: true, vehicleSuspensionSettings: { scale: 0.25 },
      shape: { type: 'box', width: 7.2, height: 7.5, depth: 7.2 },
      model: 'global-tracked-hauler', modelScale: [11.207571585457849, 11.207571585457849, 11.207571585457849],
      modelRotation: [...modelRotation],
      modelPosition: [0.03669895517919147, -0.07286978682390094, -2.173361981547577],
      modelColliders: [{ nodeName: 'Arm', shape: { type: 'box', width: 4.2, height: 6, depth: 8.6 }, offset: [1.2, -0.6, 3.9] }],
      transformers: [HAULER_INPUT, GUARD_ARM, GUARD_DRIVE], avatar: camera(18, 7),
    },
    transformers: stages(HAULER_INPUT, GUARD_ARM, GUARD_DRIVE),
  },
  surveyor: {
    entity: {
      bodyType: 'kinematic', characterController: groundController,
      shape: { type: 'box', width: 6.8, height: 5.6, depth: 7.5 },
      model: 'global-surveyor', modelScale: [8, 8, 8], modelRotation: [0, Math.PI, 0],
      transformers: [GUARD_INPUT, GUARD_WALK], avatar: camera(16, 7),
    },
    transformers: stages(GUARD_INPUT, GUARD_WALK),
  },
  'maintenance-drone': {
    entity: {
      bodyType: 'kinematic',
      shape: { type: 'box', width: 7.6, height: 4.2, depth: 4.9 },
      model: 'global-maintenance-drone', modelScale: [8, 8, 8], modelRotation: [...modelRotation],
      transformers: [GUARD_INPUT, GUARD_HOVER], avatar: camera(16, 7),
    },
    transformers: stages(GUARD_INPUT, GUARD_HOVER),
  },
}

export const GLOBAL_GUARD_ASSETS: Record<string, string> = {
  'global-foundry-sentinel': 'global/characters/foundry-sentinel.glb',
  'global-nox-vine': 'global/characters/nox-vine.glb',
  'global-tracked-hauler': 'global/characters/tracked-hauler.glb',
  'global-surveyor': 'global/characters/surveyor.glb',
  'global-maintenance-drone': 'global/characters/maintenance-drone.glb',
}

export const GUARD_CHARACTER_NAMES: Record<string, string> = {
  'foundry-sentinel': 'Foundry sentinel',
  'nox-vine': 'Nox vine guard',
  'tracked-hauler': 'Tracked hauler',
  surveyor: 'Surveyor',
  'maintenance-drone': 'Maintenance drone',
}
