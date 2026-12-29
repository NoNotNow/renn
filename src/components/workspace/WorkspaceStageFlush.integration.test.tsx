import { useCallback, useMemo, useRef, useState } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { CopyProvider } from '@/contexts/CopyContext'
import { EditorUndoProvider } from '@/contexts/EditorUndoContext'
import { applyWorldEdit, type ApplyWorldWrite } from '@/editor/applyWorldEdit'
import type { WorkspaceMonacoPayload, WorkspaceTarget } from '@/types/workspace'
import type { RennWorld } from '@/types/world'
import WorkspaceTransformersTab from './WorkspaceTransformersTab'

const initialCode = 'return { force: [0, 0, 0] };'
const draftCode = 'return { force: [9, 0, 0] };'
const entry: WorkspaceTarget = {
  entityId: 'car', tab: 'transformers', itemId: 'custom',
  pipeNavPath: [{ kind: 'stack', index: 0 }],
}

function makeWorld(): RennWorld {
  const stages = [
    { type: 'input' as const, priority: 0, enabled: true },
    { type: 'custom' as const, priority: 1, code: initialCode, name: 'Custom' },
  ]
  const ids = ['input', 'custom']
  return {
    version: '1.0', world: {},
    entities: [{ id: 'car', transformers: ids, transformerPipeStack: [{ pipeId: 'pipe' }] }],
    transformers: { input: stages[0]!, custom: stages[1]! },
    transformerPipes: {
      pipe: { id: 'pipe', name: 'Pipe', stageIds: ids, stages, members: ids.map(stageId => ({ kind: 'stage', stageId })) },
    },
  }
}

/** Use the same synchronous document ref and world-edit seam as ProjectContext and Builder. */
function Harness({ publish, observe }: {
  publish: (payload: WorkspaceMonacoPayload) => void
  observe: (world: RennWorld, undo: RennWorld[]) => void
}) {
  const [world, setWorld] = useState(makeWorld)
  const current = useRef(world)
  const getCurrentWorld = useCallback(() => current.current, [])
  const undoSnapshots = useRef<RennWorld[]>([])
  const updateWorld = useCallback((updater: (prev: RennWorld) => RennWorld) => {
    current.current = updater(current.current)
    setWorld(current.current)
    observe(current.current, undoSnapshots.current)
  }, [observe])
  const pushBeforeEdit = useCallback(() => {
    undoSnapshots.current.push(current.current)
  }, [])
  const applyWorldWrite = useCallback<ApplyWorldWrite>((descriptor, produceNext) => {
    applyWorldEdit({
      updateWorld, pushBeforeEdit,
      syncWorldEntities: () => {}, bumpVersion: () => {}, captureScenePosesForNextRebuild: () => {},
    }, descriptor, produceNext)
  }, [updateWorld, pushBeforeEdit])
  const undo = useMemo(() => ({
    pushBeforeEdit, notifyScrubStart: () => {}, notifyScrubEnd: () => {},
  }), [pushBeforeEdit])
  const onWorldChange = useCallback((next: RennWorld) => updateWorld(() => next), [updateWorld])
  return <CopyProvider>
    <EditorUndoProvider value={undo}>
      <WorkspaceTransformersTab world={world} getCurrentWorld={getCurrentWorld} selectedEntityIds={['car']} entry={entry}
        workspaceOpen liveTraceSteps={null} onWorldChange={onWorldChange} applyWorldWrite={applyWorldWrite}
        setMonacoPayload={publish} monacoSlot={null} />
    </EditorUndoProvider>
  </CopyProvider>
}

async function openDraft() {
  const publish = vi.fn<(payload: WorkspaceMonacoPayload) => void>()
  let latest = makeWorld()
  let undo: RennWorld[] = []
  const observe = (world: RennWorld, snapshots: RennWorld[]) => { latest = world; undo = snapshots }
  render(<Harness publish={publish} observe={observe} />)
  await waitFor(() => expect(publish.mock.calls.at(-1)?.[0].kind).toBe('transformer-ts'))
  act(() => publish.mock.calls.at(-1)![0].onChange(draftCode))
  return { latest: () => latest, undo: () => undo }
}

it('preserves a flushed custom draft when another stage is toggled', async () => {
  const state = await openDraft()
  fireEvent.click(screen.getByTestId('transformer-horizontal-enabled-toggle-0'))
  expect(state.latest().transformers?.input?.enabled).toBe(false)
  expect(state.latest().transformers?.custom?.code).toBe(draftCode)
  expect(state.undo().at(-1)?.transformers?.custom?.code).toBe(draftCode)
})

it('preserves a flushed custom draft when the pipe is reordered', async () => {
  const state = await openDraft()
  const custom = screen.getByTestId('transformer-horizontal-item-1')
  const first = screen.getByTestId('transformer-horizontal-item-0')
  fireEvent.dragStart(custom)
  fireEvent.dragOver(first)
  fireEvent.drop(first)
  fireEvent.dragEnd(custom)
  expect(state.latest().entities[0]?.transformers?.[0]).toBe('custom')
  expect(state.latest().transformers?.custom?.code).toBe(draftCode)
  expect(state.undo().at(-1)?.transformers?.custom?.code).toBe(draftCode)
})
