import type { Entity } from '@/types/world'
import SelectInput from './form/SelectInput'
import NumberInput from './form/NumberInput'
import { useEditorUndo } from '@/contexts/useEditorUndo'
import { SUSPENSION_FIELDS, SUSPENSION_KEYS, type SuspensionSetting } from '@/physics/vehicleSuspensionSettings'
import { ALL_COLLISION_GROUPS, COLLISION_GROUPS } from '@/physics/collisionGroups'
import CharacterVerticalMotionEditor, { type VerticalMotionUpdate } from './CharacterVerticalMotionEditor'

export interface PhysicsEditorProps {
  entityId: string
  bodyType: Entity['bodyType'] | null
  mass: number | null
  restitution: number | null
  friction: number | null
  linearDamping: number | null
  angularDamping: number | null
  vehicleSuspension: boolean | null
  characterController?: Entity['characterController']
  onCharacterControllerChange?: (settings: Entity['characterController']) => void
  onVerticalMotionChange?: (update: VerticalMotionUpdate) => void
  kinematicVehicleController?: Entity['kinematicVehicleController']
  onMovementModeChange?: (mode: 'direct' | 'character' | 'vehicle') => void
  onVehicleControllerChange?: (settings: Entity['kinematicVehicleController']) => void
  collisionGroups?: Entity['collisionGroups']
  colliderSensor?: boolean
  onCollisionGroupsChange?: (groups: Entity['collisionGroups']) => void
  onColliderSensorChange?: (sensor: boolean) => void
  onVehicleSuspensionChange: (enabled: boolean) => void
  suspensionValues: Record<SuspensionSetting, number | null>
  onSuspensionSettingChange: (key: SuspensionSetting, value: number) => void
  onResetSuspensionSettings: () => void
  onBodyTypeChange: (bodyType: Entity['bodyType']) => void
  onMassChange: (mass: number) => void
  onRestitutionChange: (restitution: number) => void
  onFrictionChange: (friction: number) => void
  onLinearDampingChange: (linearDamping: number) => void
  onAngularDampingChange: (angularDamping: number) => void
  disabled?: boolean
}

export default function PhysicsEditor({
  entityId,
  bodyType,
  mass,
  restitution,
  friction,
  linearDamping,
  angularDamping,
  vehicleSuspension,
  characterController,
  onCharacterControllerChange,
  onVerticalMotionChange,
  kinematicVehicleController,
  onMovementModeChange,
  onVehicleControllerChange,
  collisionGroups,
  colliderSensor,
  onCollisionGroupsChange,
  onColliderSensorChange,
  onVehicleSuspensionChange,
  suspensionValues,
  onSuspensionSettingChange,
  onResetSuspensionSettings,
  onBodyTypeChange,
  onMassChange,
  onRestitutionChange,
  onFrictionChange,
  onLinearDampingChange,
  onAngularDampingChange,
  disabled = false,
}: PhysicsEditorProps) {
  const undo = useEditorUndo()
  const pushUndo = () => undo?.pushBeforeEdit()

  return (
    <>
      <SelectInput
        id={`${entityId}-body-type`}
        label="Body type"
        labelTitle="Static: fixed in the world (immovable). Dynamic: simulated mass and forces. Kinematic: moved by scripts/transformers without full rigid-body dynamics."
        value={bodyType ?? ''}
        emptyLabel={bodyType == null ? '—' : undefined}
        onBeforeCommit={pushUndo}
        onChange={(value) => onBodyTypeChange(value as Entity['bodyType'])}
        options={[
          { value: 'static', label: 'Static' },
          { value: 'dynamic', label: 'Dynamic' },
          { value: 'kinematic', label: 'Kinematic' },
        ]}
        disabled={disabled}
        entityId={entityId}
        propertyName="body type"
      />
      {bodyType === 'kinematic' && onCharacterControllerChange && (
        <>
          <SelectInput
            id={`${entityId}-character-controller`}
            label="Movement"
            labelTitle="Character controller resolves kinematic movement against colliders."
            value={kinematicVehicleController ? 'vehicle' : characterController ? 'character' : 'direct'}
            options={[{ value: 'direct', label: 'Direct kinematic' }, { value: 'character', label: 'Character controller' }, { value: 'vehicle', label: 'Kinematic vehicle' }]}
            onBeforeCommit={pushUndo}
            onChange={(value) => onMovementModeChange?.(value as 'direct' | 'character' | 'vehicle')}
            disabled={disabled}
          />
          {characterController && !kinematicVehicleController && (
            <div style={{ paddingLeft: 8 }}>
              {([
                ['maxStepHeight', 'Maximum step height', 0.3, 0, 0.05],
                ['maxSlopeAngle', 'Maximum slope (degrees)', Math.PI / 4, 0, Math.PI / 180],
                ['snapToGroundDistance', 'Ground snap distance', 0.2, 0, 0.05],
                ['gravityScale', 'Gravity scale', 1, 0, 0.1],
              ] as const).map(([key, label, fallback, min, step]) => {
                const degrees = key === 'maxSlopeAngle'
                const value = characterController[key] ?? fallback
                return (
                  <NumberInput key={key} id={`${entityId}-character-${key}`}
                    label={label} value={degrees ? value * 180 / Math.PI : value}
                    defaultValue={degrees ? 45 : fallback} min={min} max={degrees ? 90 : undefined}
                    step={degrees ? 1 : step} disabled={disabled} onBeforeCommit={pushUndo}
                    onChange={(next) => onCharacterControllerChange({
                      ...characterController, [key]: degrees ? next * Math.PI / 180 : next,
                    })}
                    entityId={entityId} propertyName={label}
                  />
                )
              })}
              {([
                ['slide', 'Slide along walls'],
                ['collideWithDynamicBodies', 'Collide with dynamic bodies'],
              ] as const).map(([key, label]) => (
                <SelectInput key={key} id={`${entityId}-character-${key}`} label={label}
                  value={characterController[key] === false ? 'off' : 'on'}
                  options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]}
                  onBeforeCommit={pushUndo} disabled={disabled}
                  onChange={(value) => onCharacterControllerChange({ ...characterController, [key]: value === 'on' })}
                />
              ))}
              <CharacterVerticalMotionEditor
                id={entityId}
                value={characterController.verticalMotion}
                disabled={disabled}
                onBeforeCommit={pushUndo}
                onChange={(update) => onVerticalMotionChange
                  ? onVerticalMotionChange(update)
                  : onCharacterControllerChange({ ...characterController, verticalMotion: update(characterController.verticalMotion) })}
              />
            </div>
          )}
          {kinematicVehicleController && onVehicleControllerChange && (
            <NumberInput id={`${entityId}-vehicle-turn-rate`} label="Maximum turn rate (degrees/s)"
              value={(kinematicVehicleController.maxTurnRate ?? Math.PI / 2) * 180 / Math.PI}
              defaultValue={90} min={0} step={5} disabled={disabled} onBeforeCommit={pushUndo}
              onChange={(rate) => onVehicleControllerChange({ ...kinematicVehicleController, maxTurnRate: rate * Math.PI / 180 })}
              entityId={entityId} propertyName="maximum turn rate"
            />
          )}
        </>
      )}
      {onCollisionGroupsChange && (
        <>
          <SelectInput id={`${entityId}-collision-group`} label="Collision group"
            value={collisionGroups?.membership === undefined ? 'auto' : String(collisionGroups.membership)}
            options={[
              { value: 'auto', label: 'Automatic' },
              ...Object.entries(COLLISION_GROUPS).map(([label, value]) => ({ value: String(value), label })),
              ...(collisionGroups?.membership !== undefined && !Object.values(COLLISION_GROUPS).some(v => v === collisionGroups.membership)
                ? [{ value: String(collisionGroups.membership), label: 'Custom mask' }] : []),
            ]}
            onBeforeCommit={pushUndo} disabled={disabled}
            onChange={(value) => onCollisionGroupsChange({
              ...collisionGroups, membership: value === 'auto' ? undefined : Number(value),
            })}
          />
          <NumberInput id={`${entityId}-collision-filter`} label="Collision filter mask"
            labelTitle="16-bit mask of groups this collider can interact with. Environment 1, character 2, vehicle 4, dynamic 8, kinematic 16, trigger 32."
            value={collisionGroups?.filter ?? ALL_COLLISION_GROUPS}
            defaultValue={ALL_COLLISION_GROUPS} min={0} max={ALL_COLLISION_GROUPS} step={1}
            onBeforeCommit={pushUndo} disabled={disabled}
            onChange={(filter) => onCollisionGroupsChange({ ...collisionGroups, filter: Math.floor(filter) })}
          />
        </>
      )}
      {onColliderSensorChange && (
        <SelectInput id={`${entityId}-collider-sensor`} label="Trigger sensor"
          value={colliderSensor ? 'on' : 'off'}
          options={[{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }]}
          onBeforeCommit={pushUndo} disabled={disabled}
          onChange={(value) => onColliderSensorChange(value === 'on')}
        />
      )}
      {(bodyType ?? 'static') === 'dynamic' && (
        <>
          <SelectInput
            id={`${entityId}-vehicle-suspension`}
            label="Vehicle suspension"
            labelTitle="Use four ray-cast wheels for suspension and car2 driving. The chassis remains a rigid body."
            value={vehicleSuspension == null ? '' : vehicleSuspension ? 'on' : 'off'}
            emptyLabel={vehicleSuspension == null ? '—' : undefined}
            options={[{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }]}
            onBeforeCommit={pushUndo}
            onChange={(value) => onVehicleSuspensionChange(value === 'on')}
            disabled={disabled}
          />
          {vehicleSuspension === true && (
            <div style={{ paddingLeft: 8 }}>
              <strong>Suspension tuning</strong>
              {SUSPENSION_KEYS.map((key) => {
                const field = SUSPENSION_FIELDS[key]
                return (
                  <NumberInput
                    key={key}
                    id={`${entityId}-suspension-${key}`}
                    label={field.label}
                    labelTitle={field.description}
                    value={suspensionValues[key]}
                    onChange={(value) => onSuspensionSettingChange(key, value)}
                    onBeforeCommit={pushUndo}
                    onScrubStart={() => undo?.notifyScrubStart()}
                    onScrubEnd={(hadScrub) => undo?.notifyScrubEnd(hadScrub)}
                    min={field.min}
                    max={field.max}
                    step={field.step}
                    defaultValue={field.defaultValue}
                    disabled={disabled}
                    entityId={entityId}
                    propertyName={field.label}
                  />
                )
              })}
              <button type="button" disabled={disabled} onClick={() => {
                pushUndo()
                onResetSuspensionSettings()
              }}>Reset suspension defaults</button>
            </div>
          )}
          <NumberInput onBeforeCommit={pushUndo}
            id={`${entityId}-mass`}
            label="Mass"
            labelTitle="Rigid-body mass for dynamics. Higher mass resists forces and collisions more."
            value={mass}
            onChange={onMassChange}
            min={0}
            step={0.1}
            defaultValue={0}
            disabled={disabled}
            entityId={entityId}
            propertyName="mass"
          />
          <NumberInput onBeforeCommit={pushUndo}
            id={`${entityId}-linear-damping`}
            label="Linear damping"
            labelTitle="Extra drag on linear velocity each frame. Higher values slow sliding and linear motion faster (air resistance style)."
            value={linearDamping}
            onChange={onLinearDampingChange}
            min={0}
            step={0.05}
            defaultValue={0.3}
            disabled={disabled}
            entityId={entityId}
            propertyName="linear damping"
          />
          <NumberInput onBeforeCommit={pushUndo}
            id={`${entityId}-angular-damping`}
            label="Angular damping"
            labelTitle="Extra drag on spin each frame. Higher values stop rotation faster."
            value={angularDamping}
            onChange={onAngularDampingChange}
            min={0}
            step={0.05}
            defaultValue={0.3}
            disabled={disabled}
            entityId={entityId}
            propertyName="angular damping"
          />
          <NumberInput onBeforeCommit={pushUndo}
            id={`${entityId}-restitution`}
            label="Restitution"
            labelTitle="Bounciness on collision: 0 = no bounce, 1 = fully elastic along the contact normal (clamped by the solver)."
            value={restitution}
            onChange={onRestitutionChange}
            min={0}
            max={1}
            step={0.1}
            defaultValue={0}
            disabled={disabled}
            entityId={entityId}
            propertyName="restitution"
          />
        </>
      )}
      <NumberInput onBeforeCommit={pushUndo}
        id={`${entityId}-friction`}
        label="Friction"
        labelTitle="Contact friction coefficient. Ray-cast vehicle traction also uses the car and surface friction values."
        value={friction}
        onChange={onFrictionChange}
        min={0}
        step={0.1}
        defaultValue={0}
        disabled={disabled}
        entityId={entityId}
        propertyName="friction"
      />
    </>
  )
}
