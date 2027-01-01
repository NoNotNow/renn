import { useState, useEffect, useMemo } from 'react'
import type { RennWorld, Entity, Vec3, Rotation, Shape } from '@/types/world'
import type { TransformerConfig } from '@/types/transformer'
import { uiLogger } from '@/utils/uiLogger'
import TransformEditor from './TransformEditor'
import ShapeEditor from './ShapeEditor'
import PhysicsEditor from './PhysicsEditor'
import ModelEditor from './ModelEditor'
import CollapsibleSection from './CollapsibleSection'
import { fieldLabelStyle, sidebarTextInputStyle, entityPanelIconButtonStyle } from './sharedStyles'
import { EntityPanelIcons } from './EntityPanelIcons'
import { useEditorUndo } from '@/contexts/useEditorUndo'
import { theme } from '@/config/theme'
import type { Vec3UndoProps } from './TransformEditor'
import {
  mergeVec3,
  mergeRotation,
  mergeShape,
  mergeMaterial,
  mergeLocked,
  mergeScale,
  mergeNumber,
  mergeBodyType,
  mergeName,
  mergeAvatar,
  allTrimeshOrAllPrimitiveModelLayout,
} from '@/utils/entityInspectorMerge'
import { DEFAULT_POSITION, DEFAULT_ROTATION, DEFAULT_SCALE } from '@/types/world'
import {
  mergeVec3Components,
  applyVecComponentChange,
  type VecComponentChange,
} from '@/utils/mixedInspectorEdit'
import { applyMultiShapeEdit, shapePatchForEntity } from '@/utils/multiSelectShapeChange'
import {
  getMixedDimensionFieldSpecs,
  patchEntityWithMixedDimension,
  type MixedDimensionKind,
} from '@/utils/mixedShapeDimensions'
import PropertyPanelHeader from './propertyPanel/PropertyPanelHeader'
import MaterialSection from './propertyPanel/MaterialSection'
import ModelTransformSection from './propertyPanel/ModelTransformSection'
import AvatarSection from './propertyPanel/AvatarSection'
import { SUSPENSION_KEYS, suspensionValue, type SuspensionSetting } from '@/physics/vehicleSuspensionSettings'

export interface PropertyPanelProps {
  world: RennWorld
  assets: Map<string, Blob>
  selectedEntityIds: string[]
  onWorldChange: (world: RennWorld) => void
  onAssetsChange?: (assets: Map<string, Blob>) => void
  onDeleteEntities?: (entityIds: string[]) => void
  onCloneEntity?: (entityId: string) => void
  onEntityPoseChange?: (ids: string[], pose: { position?: Vec3; rotation?: Rotation; scale?: Vec3 }) => void
  onEntityPhysicsChange?: (ids: string[], patch: Partial<Entity>) => void
  onEntityShapeChange?: (ids: string[], patch: Partial<Entity>) => void
  onEntityMaterialChange?: (ids: string[], patch: Partial<Entity>) => void
  onEntityModelTransformChange?: (ids: string[], patch: { modelPosition?: Vec3; modelRotation?: Rotation; modelScale?: Vec3; doubleSided?: boolean }) => void
  onEntityTransformersChange?: (entityIds: string[], transformers: TransformerConfig[]) => void
  onRefreshFromPhysics?: (entityIds: string[]) => void
  livePoses?: Map<string, { position: Vec3; rotation: Rotation; scale?: Vec3 }> | null
  onOpenTextureStudio?: (entityId: string) => void | Promise<void>
  entityWorkHistory?: readonly string[]
  onSelectEntity?: (id: string) => void
}

export default function PropertyPanel({
  world,
  assets,
  selectedEntityIds,
  onWorldChange,
  onAssetsChange,
  onDeleteEntities,
  onCloneEntity,
  onEntityPoseChange,
  onEntityPhysicsChange,
  onEntityShapeChange,
  onEntityMaterialChange,
  onEntityModelTransformChange,
  onRefreshFromPhysics,
  livePoses,
  onOpenTextureStudio,
  entityWorkHistory = [],
  onSelectEntity,
}: PropertyPanelProps) {
  const undo = useEditorUndo()
  const [transformScrubActive, setTransformScrubActive] = useState(false)
  const vec3Undo: Vec3UndoProps | undefined =
    undo != null
      ? {
          onScrubStart: () => {
            undo.notifyScrubStart()
            setTransformScrubActive(true)
          },
          onScrubEnd: (hadScrub: boolean) => {
            undo.notifyScrubEnd(hadScrub)
            setTransformScrubActive(false)
          },
          onBeforeCommit: () => undo.pushBeforeEdit(),
        }
      : undefined

  const entities = useMemo(() => {
    const list: Entity[] = []
    for (const id of selectedEntityIds) {
      const e = world.entities.find((x) => x.id === id)
      if (e) list.push(e)
    }
    return list
  }, [selectedEntityIds, world.entities])

  const ids = useMemo(() => entities.map((e) => e.id), [entities])
  const idSet = useMemo(() => new Set(ids), [ids])
  const isMulti = entities.length > 1
  const primaryEntity = entities[0]
  const editorIdPrefix = isMulti ? `multi-${ids.join('-').slice(0, 48)}` : (primaryEntity?.id ?? 'none')

  const selectedEntityIdsKey = useMemo(() => selectedEntityIds.join('\0'), [selectedEntityIds])

  const [editingName, setEditingName] = useState<string | null>(null)
  useEffect(() => {
    setEditingName(null)
  }, [selectedEntityIdsKey])

  const mixedDimensionFields = useMemo(() => {
    if (entities.length < 2) return undefined
    if (entities.every((e) => e.shape?.type === entities[0]!.shape?.type)) return undefined
    const specs = getMixedDimensionFieldSpecs(entities)
    return specs.length > 0 ? specs : undefined
  }, [entities])

  const hasSelection = entities.length > 0 && Boolean(primaryEntity)

  const propertyHeaderLabel = useMemo(() => {
    if (!hasSelection || !primaryEntity) return null
    if (isMulti) {
      const merged = mergeName(entities)
      return merged !== null ? `${merged} (${entities.length})` : `Multiple entities (${entities.length})`
    }
    return primaryEntity.name ?? primaryEntity.id
  }, [hasSelection, primaryEntity, isMulti, entities])

  const updateAll = (patch: Partial<Entity>) => {
    const applyMerge = (e: Entity): Entity => {
      const merged = { ...e, ...patch } as Entity
      if (Object.prototype.hasOwnProperty.call(patch, 'doubleSided')) {
        if (patch.doubleSided === true) merged.doubleSided = true
        else delete merged.doubleSided
      }
      return merged
    }
    onWorldChange({
      ...world,
      entities: world.entities.map((e) => (idSet.has(e.id) ? applyMerge(e) : e)),
    })
  }

  /**
   * Apply a PER-ENTITY patch (each entity computes its own next value) in ONE world change, so a
   * mixed-field edit only touches the sub-field the user changed and stays a single undo step.
   */
  const updateEach = (patchFor: (e: Entity) => Partial<Entity>) => {
    onWorldChange({
      ...world,
      entities: world.entities.map((e) => (idSet.has(e.id) ? ({ ...e, ...patchFor(e) } as Entity) : e)),
    })
  }

  const anyLocked = entities.some((e) => e.locked)
  const allLocked = entities.every((e) => e.locked)
  const lockMerged = mergeLocked(entities)

  const mergedName = mergeName(entities)
  const poseSource = (entity: Entity) =>
    transformScrubActive
      ? entity
      : livePoses?.get(entity.id) ?? entity

  const displayPosition =
    mergeVec3(entities, (e) => poseSource(e).position ?? DEFAULT_POSITION) ??
    DEFAULT_POSITION
  const displayRotation =
    mergeRotation(entities, (e) => poseSource(e).rotation ?? DEFAULT_ROTATION) ??
    DEFAULT_ROTATION
  const displayScale =
    mergeScale(entities) ??
    mergeVec3(entities, (e) => poseSource(e).scale ?? e.scale ?? DEFAULT_SCALE) ??
    DEFAULT_SCALE
  const mergedShape = mergeShape(entities)
  const mergedModelPosition = mergeVec3(entities, (e) => e.modelPosition ?? DEFAULT_POSITION)
  const mergedModelRotation = mergeRotation(entities, (e) => e.modelRotation ?? DEFAULT_ROTATION)
  const mergedModelScale = mergeVec3(entities, (e) => e.modelScale ?? DEFAULT_SCALE)
  const mergedMaterial = mergeMaterial(entities)
  const posMix = mergeVec3Components(entities, (e) => poseSource(e).position, DEFAULT_POSITION)
  const rotMix = mergeVec3Components(entities, (e) => poseSource(e).rotation, DEFAULT_ROTATION)
  const scaleMix = mergeVec3Components(entities, (e) => e.scale, DEFAULT_SCALE)
  const mergedAvatar = mergeAvatar(entities)
  const mergedBodyType = mergeBodyType(entities)
  const mergedMass = mergeNumber(entities, (e) => e.mass, 1)
  const mergedRestitution = mergeNumber(entities, (e) => e.restitution, 0)
  const mergedFriction = mergeNumber(entities, (e) => e.friction, 0.5)
  const mergedLinearDamping = mergeNumber(entities, (e) => e.linearDamping, 0.3)
  const mergedAngularDamping = mergeNumber(entities, (e) => e.angularDamping, 0.3)
  const suspension = entities.every((e) => !!e.vehicleSuspension === !!primaryEntity?.vehicleSuspension)
    ? !!primaryEntity?.vehicleSuspension : null
  const suspensionValues = Object.fromEntries(SUSPENSION_KEYS.map((key) => [
    key, mergeNumber(entities, (e) => suspensionValue(e.vehicleSuspensionSettings, key), 0),
  ])) as Record<SuspensionSetting, number | null>

  const shapeLayout = allTrimeshOrAllPrimitiveModelLayout(entities)
  const showShapeMaterialWarning = shapeLayout === 'mixed'
  const shapeTypesDiffer =
    entities.length > 0 &&
    !entities.every((e) => e.shape?.type === entities[0]!.shape?.type)

  /** One-axis edit of a vec3 pose field that is mixed: each entity keeps its own other axes. */
  const handlePoseComponentChange =
    (key: 'position' | 'rotation' | 'scale', fallback: Vec3, min?: number) => (change: VecComponentChange) => {
      uiLogger.change('PropertyPanel', `Change ${key} component`, { entityIds: ids, ...change })
      const nextById = new Map<string, Vec3>()
      for (const e of entities) {
        const base = (key === 'scale' ? e.scale : poseSource(e)[key]) ?? fallback
        nextById.set(e.id, applyVecComponentChange<Vec3>(base as Vec3, change, min))
      }
      for (const [id, v] of nextById) onEntityPoseChange?.([id], { [key]: v })
      updateEach((e) => ({ [key]: nextById.get(e.id)! }))
    }

  const handleMixedDimensionChange = (kind: MixedDimensionKind, value: number) => {
    uiLogger.change('PropertyPanel', 'Mixed shape dimension', { entityIds: ids, kind, value })
    const nextEntities = world.entities.map((e) => {
      if (!idSet.has(e.id)) return e
      return patchEntityWithMixedDimension(e, kind, value)
    })
    onWorldChange({ ...world, entities: nextEntities })
  }

  const isModelOrTrimeshMerged = (): boolean => {
    if (entities.length === 0) return false
    const f = entities[0]!.shape?.type === 'trimesh' || !!entities[0]!.model
    return entities.every((e) => (e.shape?.type === 'trimesh' || !!e.model) === f)
  }
  const isModelOrTrimesh = isModelOrTrimeshMerged()

  const nameDisplayValue =
    editingName !== null ? editingName : mergedName !== null ? mergedName : ''
  const handleNameFocus = () => setEditingName(mergedName ?? '')
  const handleNameBlur = () => {
    const newName = (editingName ?? mergedName ?? '').trim() || undefined
    if (newName !== (mergedName ?? undefined)) {
      undo?.pushBeforeEdit()
      uiLogger.change('PropertyPanel', 'Change entity name', { entityIds: ids, newName: newName ?? '' })
      updateAll({ name: newName })
    }
    setEditingName(null)
  }

  const handleShapeChange = (shape: Shape) => {
    if (isMulti) {
      const nextEntities = world.entities.map((e) => {
        if (!idSet.has(e.id)) return e
        return { ...e, ...applyMultiShapeEdit(e, shape) }
      })
      onWorldChange({ ...world, entities: nextEntities })
      return
    }
    const e = primaryEntity
    const switchingToTrimesh = shape.type === 'trimesh'
    const switchingFromTrimesh = e.shape?.type === 'trimesh'
    const involvesTrimesh = switchingToTrimesh || switchingFromTrimesh
    const patch = shapePatchForEntity(e, shape)
    if (!involvesTrimesh && onEntityShapeChange) {
      onEntityShapeChange(ids, patch)
    } else {
      updateAll(patch)
    }
  }

  return (
    <div style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <PropertyPanelHeader
        allEntities={world.entities}
        entityWorkHistory={entityWorkHistory}
        selectedEntityId={selectedEntityIds[0] ?? null}
        onSelectEntity={onSelectEntity}
        selectedLabel={propertyHeaderLabel}
        hasSelection={hasSelection}
        entities={entities}
        ids={ids}
        primaryEntity={primaryEntity}
        isMulti={isMulti}
        anyLocked={anyLocked}
        onRefreshFromPhysics={onRefreshFromPhysics}
        onCloneEntity={onCloneEntity}
        onDeleteEntities={onDeleteEntities}
      />

      {!hasSelection || !primaryEntity ?
        <p style={{ color: theme.text.muted, margin: '8px 0 0', fontSize: 13 }}>Select an entity</p>
      : (
        <>
      <CollapsibleSection
        title="Entity"
        titleTooltip="Human-readable name, stable id, and lock. Locked entities cannot be deleted and skip property edits."
        defaultCollapsed={false}
        copyPayload={isMulti ? entities : primaryEntity}
        trailing={
          <button
            type="button"
            onClick={() => {
              undo?.pushBeforeEdit()
              const nextLocked = lockMerged === null ? !allLocked : !lockMerged
              uiLogger.change('PropertyPanel', 'Set lock on entities', { entityIds: ids, locked: nextLocked })
              updateAll({ locked: nextLocked })
            }}
            title={
              lockMerged === null
                ? allLocked
                  ? 'Unlock all'
                  : 'Lock all'
                : lockMerged
                  ? 'Unlock entity'
                  : 'Lock entity'
            }
            aria-label="Toggle lock"
            style={entityPanelIconButtonStyle}
            onMouseEnter={(e) => (e.currentTarget.style.opacity = '1')}
            onMouseLeave={(e) => (e.currentTarget.style.opacity = '0.8')}
          >
            {allLocked ? EntityPanelIcons.lock : EntityPanelIcons.unlock}
          </button>
        }
      >
        <label
          style={{ ...fieldLabelStyle, cursor: 'help' }}
          title="Shown in the entity list; does not change the internal id."
        >
          Name
          <input
            type="text"
            value={nameDisplayValue}
            placeholder={isMulti ? '—' : primaryEntity.id}
            onChange={(e) => {
              if (editingName !== null) {
                setEditingName(e.target.value)
              }
            }}
            onFocus={handleNameFocus}
            onBlur={handleNameBlur}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Return') {
                e.currentTarget.blur()
              }
            }}
            style={sidebarTextInputStyle}
            disabled={anyLocked}
          />
        </label>
        <label
          style={{ ...fieldLabelStyle, cursor: 'help' }}
          title="Stable identifier referenced by scripts and links; read-only."
        >
          ID
          <input
            type="text"
            value={isMulti ? '—' : primaryEntity.id}
            readOnly
            style={sidebarTextInputStyle}
          />
        </label>
      </CollapsibleSection>

      <CollapsibleSection
        title="Transform"
        titleTooltip="World-space pose: position, Euler rotation (radians, XYZ order), and per-axis scale."
        copyPayload={{ position: displayPosition, rotation: displayRotation, scale: displayScale }}
      >
        <TransformEditor
          entityId={editorIdPrefix}
          position={posMix?.value ?? null}
          rotation={rotMix?.value ?? null}
          scale={scaleMix?.value ?? null}
          positionMixed={posMix?.mixed}
          rotationMixed={rotMix?.mixed}
          scaleMixed={scaleMix?.mixed}
          onPositionComponentChange={handlePoseComponentChange('position', DEFAULT_POSITION)}
          onRotationComponentChange={handlePoseComponentChange('rotation', DEFAULT_ROTATION)}
          onScaleComponentChange={handlePoseComponentChange('scale', DEFAULT_SCALE, 0.01)}
          vec3Undo={vec3Undo}
          onPositionChange={(v) => {
            onEntityPoseChange?.(ids, { position: v })
            updateAll({ position: v })
          }}
          onRotationChange={(q) => {
            onEntityPoseChange?.(ids, { rotation: q })
            updateAll({ rotation: q })
          }}
          onScaleChange={(v) => {
            updateAll({ scale: v })
            onEntityPoseChange?.(ids, { scale: v })
          }}
          disabled={anyLocked}
        />
      </CollapsibleSection>

      {showShapeMaterialWarning ? (
        <p style={{ margin: '4px 0', fontSize: 12, color: theme.text.warning }}>
          Selected entities mix trimesh, models, and primitives. Edit shape or material for a uniform selection.
        </p>
      ) : (
        <>
          <CollapsibleSection
            title="Shape"
            titleTooltip="Collider primitive or trimesh from a model; dimensions and simplification live here."
            copyPayload={mergedShape ?? primaryEntity.shape ?? {}}
          >
            <ShapeEditor
              entityId={editorIdPrefix}
              shape={mergedShape ?? primaryEntity.shape}
              shapeTypeMixed={shapeTypesDiffer}
              onShapeChange={handleShapeChange}
              mixedDimensionFields={mixedDimensionFields}
              onMixedDimensionChange={isMulti && shapeTypesDiffer ? handleMixedDimensionChange : undefined}
              disabled={anyLocked}
              assets={assets}
              world={world}
              onAssetsChange={onAssetsChange}
              onWorldChange={onWorldChange}
            />
          </CollapsibleSection>

          <CollapsibleSection
            title="Physics"
            titleTooltip="Rapier rigid body: static / dynamic / kinematic, mass, damping, bounce, and friction."
            copyPayload={{
              bodyType: mergedBodyType ?? 'static',
              mass: mergedMass ?? 1,
              restitution: mergedRestitution ?? 0,
              friction: mergedFriction ?? 0.5,
              linearDamping: mergedLinearDamping ?? 0.3,
              angularDamping: mergedAngularDamping ?? 0.3,
              vehicleSuspension: suspension,
              vehicleSuspensionSettings: primaryEntity?.vehicleSuspensionSettings ?? {},
            }}
          >
            <PhysicsEditor
              entityId={editorIdPrefix}
              bodyType={mergedBodyType}
              mass={mergedMass}
              restitution={mergedRestitution}
              friction={mergedFriction}
              linearDamping={mergedLinearDamping}
              angularDamping={mergedAngularDamping}
              vehicleSuspension={suspension}
              characterController={primaryEntity?.characterController}
              kinematicVehicleController={primaryEntity?.kinematicVehicleController}
              onMovementModeChange={(mode) => {
                const patch = {
                  characterController: mode === 'character' ? {} : undefined,
                  kinematicVehicleController: mode === 'vehicle' ? { maxStepHeight: 0, maxSlopeAngle: Math.PI / 6 } : undefined,
                }
                if (onEntityPhysicsChange) onEntityPhysicsChange(ids, patch)
                else updateAll(patch)
              }}
              onVehicleControllerChange={(kinematicVehicleController) =>
                onEntityPhysicsChange ? onEntityPhysicsChange(ids, { kinematicVehicleController }) : updateAll({ kinematicVehicleController })
              }
              collisionGroups={primaryEntity?.collisionGroups}
              colliderSensor={primaryEntity?.colliderSensor}
              onCollisionGroupsChange={(collisionGroups) =>
                onEntityPhysicsChange ? onEntityPhysicsChange(ids, { collisionGroups }) : updateAll({ collisionGroups })
              }
              onColliderSensorChange={(colliderSensor) =>
                onEntityPhysicsChange ? onEntityPhysicsChange(ids, { colliderSensor }) : updateAll({ colliderSensor })
              }
              onCharacterControllerChange={(characterController) =>
                onEntityPhysicsChange ? onEntityPhysicsChange(ids, { characterController }) : updateAll({ characterController })
              }
              onVerticalMotionChange={(update) => updateEach(entity => ({
                characterController: {
                  ...entity.characterController,
                  verticalMotion: update(entity.characterController?.verticalMotion),
                },
              }))}
              suspensionValues={suspensionValues}
              onSuspensionSettingChange={(key, value) => updateEach((entity) => ({
                vehicleSuspensionSettings: { ...entity.vehicleSuspensionSettings, [key]: value },
              }))}
              onResetSuspensionSettings={() => updateEach(() => ({ vehicleSuspensionSettings: {} }))}
              onVehicleSuspensionChange={(vehicleSuspension) =>
                onEntityPhysicsChange ? onEntityPhysicsChange(ids, { vehicleSuspension }) : updateAll({ vehicleSuspension })
              }
              onBodyTypeChange={(bodyType) =>
                onEntityPhysicsChange ? onEntityPhysicsChange(ids, { bodyType }) : updateAll({ bodyType })
              }
              onMassChange={(mass) =>
                onEntityPhysicsChange ? onEntityPhysicsChange(ids, { mass }) : updateAll({ mass })
              }
              onRestitutionChange={(restitution) =>
                onEntityPhysicsChange ? onEntityPhysicsChange(ids, { restitution }) : updateAll({ restitution })
              }
              onFrictionChange={(friction) =>
                onEntityPhysicsChange ? onEntityPhysicsChange(ids, { friction }) : updateAll({ friction })
              }
              onLinearDampingChange={(linearDamping) =>
                onEntityPhysicsChange ? onEntityPhysicsChange(ids, { linearDamping }) : updateAll({ linearDamping })
              }
              onAngularDampingChange={(angularDamping) =>
                onEntityPhysicsChange ? onEntityPhysicsChange(ids, { angularDamping }) : updateAll({ angularDamping })
              }
              disabled={anyLocked}
            />
          </CollapsibleSection>

          <CollapsibleSection
            title="Material"
            titleTooltip="PBR surface: base color, optional texture map with UV tweaks, opacity, roughness, and metalness."
            copyPayload={mergedMaterial ?? {}}
          >
            <MaterialSection
              entities={entities}
              ids={ids}
              primaryEntity={primaryEntity}
              isMulti={isMulti}
              isModelOrTrimesh={isModelOrTrimesh}
              editorIdPrefix={editorIdPrefix}
              assets={assets}
              world={world}
              anyLocked={anyLocked}
              onWorldChange={onWorldChange}
              onAssetsChange={onAssetsChange}
              onEntityMaterialChange={onEntityMaterialChange}
              updateAll={updateAll}
              updateEach={updateEach}
              onOpenTextureStudio={onOpenTextureStudio}
            />
          </CollapsibleSection>

          {entities.every((e) => e.shape?.type !== 'trimesh') && (
            <CollapsibleSection
              title="3D Model"
              titleTooltip="Optional GLB visual layered on primitive shapes (ignored when the shape itself is trimesh)."
              copyPayload={{ model: primaryEntity.model ?? null }}
            >
              <ModelEditor
                entityId={editorIdPrefix}
                model={entities.every((e) => e.model === entities[0]!.model) ? primaryEntity.model : undefined}
                modelMixed={!entities.every((e) => e.model === entities[0]!.model)}
                assets={assets}
                world={world}
                onModelChange={(model) =>
                  updateAll(
                    model ? { model } : { model: undefined, showShapeWireframe: undefined },
                  )
                }
                onWorldChange={onWorldChange}
                onAssetsChange={onAssetsChange}
                disabled={anyLocked}
              />
            </CollapsibleSection>
          )}

          {entities.every((e) => e.shape?.type === 'trimesh' || e.model) && (
            <CollapsibleSection
              title="Model-Transform"
              titleTooltip="Extra position/rotation/scale applied to the visual model mesh (and optional physics wireframe preview)."
              copyPayload={{
                modelPosition: mergedModelPosition ?? DEFAULT_POSITION,
                modelRotation: mergedModelRotation ?? DEFAULT_ROTATION,
                modelScale: mergedModelScale ?? DEFAULT_SCALE,
                showShapeWireframe: primaryEntity.showShapeWireframe,
                doubleSided: primaryEntity.doubleSided,
              }}
            >
              <ModelTransformSection
                entities={entities}
                ids={ids}
                editorIdPrefix={editorIdPrefix}
                anyLocked={anyLocked}
                vec3Undo={vec3Undo}
                onUndoBeforeEdit={undo ? () => undo.pushBeforeEdit() : undefined}
                onEntityModelTransformChange={onEntityModelTransformChange}
                updateAll={updateAll}
                updateEach={updateEach}
              />
            </CollapsibleSection>
          )}

          <CollapsibleSection
            title="Avatar (play)"
            titleTooltip="When enabled, this entity is driven as the player in play mode (camera and input routing)."
            copyPayload={mergedAvatar ?? {}}
          >
            <AvatarSection
              ids={ids}
              primaryEntity={primaryEntity}
              isMulti={isMulti}
              mergedAvatar={mergedAvatar}
              anyLocked={anyLocked}
              world={world}
              onUndoBeforeEdit={undo ? () => undo.pushBeforeEdit() : undefined}
              updateAll={updateAll}
            />
          </CollapsibleSection>

        </>
      )}
        </>
      )}
    </div>
  )
}
