import { useState } from 'react'
import {
  type RennWorld,
  type AvatarFocusSnapshot,
} from '@/types/world'
import type { AddableShapeType, BulkEntityParams } from '@/data/entityDefaults'
import { useLocalStorageState } from '@/hooks/useLocalStorageState'
import { useProjectContext } from '@/hooks/useProjectContext'
import { uiLogger } from '@/utils/uiLogger'
import Sidebar from './layout/Sidebar'
import { TabIcons } from './TabIcons'
import WorldPanel from './WorldPanel'
import SoundPanel from './SoundPanel'
import BulkSpawnForm from './BulkSpawnForm'
import EntityListPanel from './entitySidebar/EntityListPanel'
import EntityCameraPanel from './entitySidebar/EntityCameraPanel'
import type { EntityExplorerSelectEntityOptions } from './EntityExplorerTree'

export interface EntitySidebarProps {
  selectedEntityIds: string[]
  /** Group IDs explicitly selected (in addition to entity selection). */
  selectedGroupIds: string[]
  onSelectEntity: (id: string | null, options?: EntityExplorerSelectEntityOptions) => void
  onSelectGroup: (groupId: string, options?: { additive?: boolean }) => void
  onCreateGroupFromSelection: () => void
  onUngroup: (groupId: string) => void
  onAddSelectedToGroup: (groupId: string) => void
  onRemoveSelectedFromGroup: () => void
  onToggleGroupCollapsed: (groupId: string, collapsed: boolean) => void
  onRenameGroup: (groupId: string, name: string) => void
  onAddEntity: (shapeType: AddableShapeType) => void
  onAddCharacter?: (ref: string) => void
  onBulkAddEntities: (params: BulkEntityParams) => void
  onWorldChange: (world: RennWorld) => void
  onSoundPlaybackCommand?: (action: 'play' | 'stop') => void
  /** Builder: read live follow/orbit state for "save as default" in Avatar dialog. */
  getAvatarFocusSnapshot?: () => AvatarFocusSnapshot | null
  isOpen: boolean
  onToggle: () => void
}

type LeftTab = 'entities' | 'camera' | 'actions' | 'world' | 'sound'

export default function EntitySidebar({
  selectedEntityIds,
  selectedGroupIds,
  onSelectEntity,
  onSelectGroup,
  onCreateGroupFromSelection,
  onUngroup,
  onAddSelectedToGroup,
  onRemoveSelectedFromGroup,
  onToggleGroupCollapsed,
  onRenameGroup,
  onAddEntity,
  onAddCharacter,
  onBulkAddEntities,
  onWorldChange,
  onSoundPlaybackCommand,
  getAvatarFocusSnapshot,
  isOpen,
  onToggle,
}: EntitySidebarProps) {
  const {
    world,
    entityWorkHistory,
    cameraControl,
    cameraTarget,
    cameraMode,
    cameraTargetVerticalAngle,
    fluidOrbitSpeed,
    fluidOrbitDirection,
    fluidOrbitHeight,
    fluidOrbitDistance,
    cameraTargetLag,
    cameraPositionLag,
    setCameraControl,
    setCameraTarget,
    setCameraMode,
    setCameraTargetVerticalAngle,
    setFluidOrbitSpeed,
    setFluidOrbitDirection,
    setFluidOrbitHeight,
    setFluidOrbitDistance,
    setCameraTargetLag,
    setCameraPositionLag,
  } = useProjectContext()
  const entities = world.entities
  const [leftTab, setLeftTab] = useState<LeftTab>('camera')
  const [leftSidebarWidth, setLeftSidebarWidth] = useLocalStorageState('leftSidebarWidth', 240)

  const handleTabChange = (tab: string) => {
    uiLogger.click('Builder', 'Switch left panel tab', { tab })
    setLeftTab(tab as LeftTab)
  }

  return (
    <Sidebar
      side="left"
      isOpen={isOpen}
      onToggle={onToggle}
      tabConfig={[
        { id: 'entities', icon: TabIcons.entities, label: 'Entities' },
        { id: 'camera', icon: TabIcons.camera, label: 'Camera' },
        { id: 'actions', icon: TabIcons.actions, label: 'Actions' },
        { id: 'world', icon: TabIcons.world, label: 'World' },
        { id: 'sound', icon: TabIcons.sound, label: 'Sound' },
      ]}
      activeTab={leftTab}
      onTabChange={handleTabChange}
      width={leftSidebarWidth}
      onWidthChange={setLeftSidebarWidth}
      toggleLogContext="Toggle left drawer"
    >
      <div
        style={{
          padding: 10,
          boxSizing: 'border-box',
          ...(leftTab === 'entities'
            ? {
                flex: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
              }
            : {}),
        }}
      >
        {leftTab === 'entities' && (
          <EntityListPanel
            entities={entities}
            world={world}
            onWorldChange={onWorldChange}
            entityWorkHistory={entityWorkHistory}
            selectedEntityIds={selectedEntityIds}
            selectedGroupIds={selectedGroupIds}
            onSelectEntity={onSelectEntity}
            onSelectGroup={onSelectGroup}
            onCreateGroupFromSelection={onCreateGroupFromSelection}
            onUngroup={onUngroup}
            onAddSelectedToGroup={onAddSelectedToGroup}
            onRemoveSelectedFromGroup={onRemoveSelectedFromGroup}
            onToggleGroupCollapsed={onToggleGroupCollapsed}
            onRenameGroup={onRenameGroup}
            onAddEntity={onAddEntity}
            onAddCharacter={onAddCharacter}
          />
        )}
        {leftTab === 'camera' && (
          <EntityCameraPanel
            entities={entities}
            entityWorkHistory={entityWorkHistory}
            world={world}
            cameraControl={cameraControl}
            cameraTarget={cameraTarget}
            cameraMode={cameraMode}
            cameraTargetVerticalAngle={cameraTargetVerticalAngle}
            fluidOrbitSpeed={fluidOrbitSpeed}
            fluidOrbitDirection={fluidOrbitDirection}
            fluidOrbitHeight={fluidOrbitHeight}
            fluidOrbitDistance={fluidOrbitDistance}
            cameraTargetLag={cameraTargetLag}
            cameraPositionLag={cameraPositionLag}
            onCameraControlChange={setCameraControl}
            onCameraTargetChange={setCameraTarget}
            onCameraModeChange={setCameraMode}
            onCameraTargetVerticalAngleChange={setCameraTargetVerticalAngle}
            onFluidOrbitSpeedChange={setFluidOrbitSpeed}
            onFluidOrbitDirectionChange={setFluidOrbitDirection}
            onFluidOrbitHeightChange={setFluidOrbitHeight}
            onFluidOrbitDistanceChange={setFluidOrbitDistance}
            onCameraTargetLagChange={setCameraTargetLag}
            onCameraPositionLagChange={setCameraPositionLag}
            onWorldChange={onWorldChange}
            getAvatarFocusSnapshot={getAvatarFocusSnapshot}
            onSelectEntity={onSelectEntity}
          />
        )}
        {leftTab === 'actions' && <BulkSpawnForm onBulkAddEntities={onBulkAddEntities} />}
        {leftTab === 'world' && (
          <WorldPanel world={world} onWorldChange={onWorldChange} />
        )}
        {leftTab === 'sound' && (
          <SoundPanel
            world={world}
            onWorldChange={onWorldChange}
            onPlaybackCommand={onSoundPlaybackCommand}
          />
        )}
      </div>
    </Sidebar>
  )
}
