import type { VehicleSuspensionSettings } from '@/types/world'

export type SuspensionSetting = keyof VehicleSuspensionSettings

export const SUSPENSION_FIELDS: Record<SuspensionSetting, {
  label: string; description: string; defaultValue: number; min: number; max: number; step: number
}> = {
  scale: { label: 'Suspension scale', description: 'Scales wheel radius and suspension length relative to the chassis.', defaultValue: 1, min: 0.25, max: 4, step: 0.05 },
  stiffness: { label: 'Spring stiffness', description: 'Multiplier on the gravity-adjusted spring stiffness.', defaultValue: 1, min: 0.1, max: 5, step: 0.05 },
  compression: { label: 'Compression damping', description: 'Resistance as the suspension compresses.', defaultValue: 4.4, min: 0, max: 20, step: 0.1 },
  rebound: { label: 'Rebound damping', description: 'Resistance as the suspension extends.', defaultValue: 5.2, min: 0, max: 20, step: 0.1 },
  travel: { label: 'Suspension travel', description: 'Maximum suspension travel as a fraction of wheel radius.', defaultValue: 0.6, min: 0.1, max: 2, step: 0.05 },
  grip: { label: 'Tire grip', description: 'Wheel traction multiplier applied with car and surface friction.', defaultValue: 1.2, min: 0.1, max: 5, step: 0.1 },
  rollingResistance: { label: 'Rolling resistance', description: 'Coasting resistance as a fraction of vehicle weight. Higher values slow the car sooner after releasing throttle.', defaultValue: 0.04, min: 0, max: 1, step: 0.01 },
}

export const SUSPENSION_KEYS = Object.keys(SUSPENSION_FIELDS) as SuspensionSetting[]

export function suspensionValue(settings: VehicleSuspensionSettings | undefined, key: SuspensionSetting): number {
  const field = SUSPENSION_FIELDS[key]
  const value = settings?.[key]
  return value == null || !Number.isFinite(value)
    ? field.defaultValue : Math.max(field.min, Math.min(field.max, value))
}
