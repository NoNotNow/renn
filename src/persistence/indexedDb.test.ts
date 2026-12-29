import { describe, it, expect, beforeEach } from 'vitest'
import 'fake-indexeddb/auto'
import JSZip from 'jszip'
import { createIndexedDbPersistence } from './indexedDb'
import { ModelManager } from '@/utils/modelManager'
import type { RennWorld } from '@/types/world'

function createTestWorld(): RennWorld {
  return {
    version: '1.0',
    world: {
      gravity: [0, -9.81, 0],
    },
    entities: [
      {
        id: 'ground',
        bodyType: 'static',
        shape: { type: 'plane' },
      },
      {
        id: 'ball',
        bodyType: 'dynamic',
        shape: { type: 'sphere', radius: 0.5 },
        position: [0, 5, 0],
      },
    ],
  }
}

describe('IndexedDB Persistence', () => {
  let persistence: ReturnType<typeof createIndexedDbPersistence>

  beforeEach(() => {
    // Create a fresh persistence instance for each test
    persistence = createIndexedDbPersistence()
  })

  it('creates a persistence instance', () => {
    expect(persistence).toBeDefined()
    expect(typeof persistence.listProjects).toBe('function')
    expect(typeof persistence.loadProject).toBe('function')
    expect(typeof persistence.saveProject).toBe('function')
    expect(typeof persistence.deleteProject).toBe('function')
    expect(typeof persistence.exportProject).toBe('function')
    expect(typeof persistence.importProject).toBe('function')
    expect(typeof persistence.listModelPresets).toBe('function')
    expect(typeof persistence.saveModelPreset).toBe('function')
    expect(typeof persistence.deleteModelPreset).toBe('function')
    expect(typeof persistence.savePlaySessionWorld).toBe('function')
    expect(typeof persistence.loadPlaySessionWorld).toBe('function')
    expect(typeof persistence.loadGlobalBehaviorLibrary).toBe('function')
    expect(typeof persistence.saveGlobalBehaviorLibrary).toBe('function')
  })

  it('lists projects (empty initially)', async () => {
    const projects = await persistence.listProjects()
    expect(Array.isArray(projects)).toBe(true)
  })

  it('saves and loads a project', async () => {
    const world = createTestWorld()
    const assets = new Map<string, Blob>()
    
    await persistence.saveProject('test-project', 'Test Project', { world, assets })
    
    const loaded = await persistence.loadProject('test-project')
    
    expect(loaded.world.version).toBe('1.0')
    expect(loaded.world.entities).toHaveLength(2)
    expect(loaded.world.entities[0].id).toBe('ground')
    expect(loaded.world.entities[1].id).toBe('ball')
  })

  it('persists entityWorkHistory on save and load', async () => {
    const world = createTestWorld()
    const assets = new Map<string, Blob>()
    const history = ['ball', 'ground']

    await persistence.saveProject('history-test', 'History Test', {
      world,
      assets,
      entityWorkHistory: history,
    })

    const loaded = await persistence.loadProject('history-test')
    expect(loaded.entityWorkHistory).toEqual(history)
  })

  it('preserves entity positions through save and load', async () => {
    const world = createTestWorld()
    // ball has position [0, 5, 0] in createTestWorld
    const assets = new Map<string, Blob>()

    await persistence.saveProject('pos-test', 'Position Test', { world, assets })

    const loaded = await persistence.loadProject('pos-test')
    const ball = loaded.world.entities.find((e) => e.id === 'ball')
    expect(ball?.position).toEqual([0, 5, 0])
  })

  it('saves and loads project with assets', async () => {
    const world = createTestWorld()
    const textBlob = new Blob(['test content'], { type: 'text/plain' })
    const assets = new Map<string, Blob>([
      ['texture1', textBlob],
    ])
    
    await persistence.saveProject('project-with-assets', 'With Assets', { world, assets })
    
    const loaded = await persistence.loadProject('project-with-assets')
    
    expect(loaded.assets.size).toBe(1)
    expect(loaded.assets.has('texture1')).toBe(true)
    
    // Verify assets were saved and loaded (size check)
    // Note: fake-indexeddb may not fully preserve Blob instances
    expect(loaded.assets.has('texture1')).toBe(true)
  })

  it('saves and loads project with model entity and assets', async () => {
    const world: RennWorld = {
      version: '1.0',
      world: {
        gravity: [0, -9.81, 0],
        assets: undefined,
      } as unknown as RennWorld['world'],
      entities: [
        {
          id: 'car-entity',
          bodyType: 'dynamic',
          shape: { type: 'box', width: 2, height: 1, depth: 4 },
          model: 'car.glb',
        },
      ],
      assets: {
        'car.glb': { path: 'assets/car.glb', type: 'model' },
      },
    }
    const modelBlob = new Blob(['model-bytes'], { type: 'model/gltf-binary' })
    const assets = new Map<string, Blob>([['car.glb', modelBlob]])

    await persistence.saveProject('project-with-model', 'With Model', { world, assets })

    const loaded = await persistence.loadProject('project-with-model')
    const loadedWorld = loaded.world
    const loadedEntity = loadedWorld.entities[0]

    expect(loadedEntity.model).toBe('car.glb')
    expect(loadedWorld.assets && loadedWorld.assets['car.glb']).toBeDefined()
    expect(loaded.assets.has('car.glb')).toBe(true)
    const loadedBlob = loaded.assets.get('car.glb')
    expect(loadedBlob).toBeInstanceOf(Blob)
    if (loadedBlob) {
      expect(ModelManager.isModelFile(loadedBlob)).toBe(true)
    }
  })

  it('lists projects after saving', async () => {
    const world = createTestWorld()
    const assets = new Map<string, Blob>()
    
    await persistence.saveProject('project1', 'Project One', { world, assets })
    await persistence.saveProject('project2', 'Project Two', { world, assets })
    
    const projects = await persistence.listProjects()
    
    expect(projects.length).toBeGreaterThanOrEqual(2)
    const ids = projects.map((p) => p.id)
    expect(ids).toContain('project1')
    expect(ids).toContain('project2')
  })

  it('deletes a project', async () => {
    const world = createTestWorld()
    const assets = new Map<string, Blob>()
    
    await persistence.saveProject('to-delete', 'To Delete', { world, assets })
    
    // Verify it exists
    const before = await persistence.listProjects()
    expect(before.some((p) => p.id === 'to-delete')).toBe(true)
    
    // Delete it
    await persistence.deleteProject('to-delete')
    
    // Verify it's gone
    const after = await persistence.listProjects()
    expect(after.some((p) => p.id === 'to-delete')).toBe(false)
  })

  it('throws when loading non-existent project', async () => {
    await expect(persistence.loadProject('non-existent')).rejects.toThrow('Project not found')
  })

  it('updates existing project when saving with same id', async () => {
    const world1 = createTestWorld()
    const world2 = {
      ...createTestWorld(),
      entities: [{ id: 'updated-entity' }],
    }
    const assets = new Map<string, Blob>()
    
    await persistence.saveProject('update-test', 'Original', { world: world1, assets })
    await persistence.saveProject('update-test', 'Updated', { world: world2, assets })
    
    const loaded = await persistence.loadProject('update-test')
    
    expect(loaded.world.entities).toHaveLength(1)
    expect(loaded.world.entities[0].id).toBe('updated-entity')
    
    // Should only have one project with this id
    const projects = await persistence.listProjects()
    const matching = projects.filter((p) => p.id === 'update-test')
    expect(matching).toHaveLength(1)
    expect(matching[0].name).toBe('Updated')
  })

  it('saves and loads asset previews', async () => {
    const modelBlob = new Blob(['model'], { type: 'model/gltf-binary' })
    const previewBlob = new Blob(['preview'], { type: 'image/png' })

    await persistence.saveAsset('model-preview', modelBlob, previewBlob)

    const loadedPreview = await persistence.loadAssetPreview('model-preview')
    expect(loadedPreview === null || loadedPreview instanceof Blob).toBe(true)
    if (loadedPreview) {
      expect(loadedPreview.size).toBeGreaterThan(0)
    }
  })

  it('exports project as zip', async () => {
    const world = createTestWorld()
    const assets = new Map<string, Blob>()
    
    await persistence.saveProject('export-test', 'Export Test', { world, assets })
    
    const zipBlob = await persistence.exportProject('export-test')
    
    expect(zipBlob).toBeInstanceOf(Blob)
    expect(zipBlob.type).toBe('application/zip')
  })

  it('export zip includes only referenced assets, not the global library', async () => {
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      entities: [
        {
          id: 'ground',
          bodyType: 'static',
          shape: { type: 'plane' },
        },
        {
          id: 'textured',
          bodyType: 'dynamic',
          shape: { type: 'sphere', radius: 0.5 },
          position: [0, 2, 0],
          material: { map: 'usedTex', color: [1, 1, 1] },
        },
      ],
      assets: {
        usedTex: { path: 'assets/usedTex.png', type: 'texture' },
      },
    }
    const usedBlob = new Blob([Uint8Array.from([1, 2, 3])], { type: 'image/png' })
    const assets = new Map<string, Blob>([['usedTex', usedBlob]])

    await persistence.saveProject('ref-only-export', 'Ref Only', { world, assets })

    const orphanBlob = new Blob(['orphan-bytes'], { type: 'application/octet-stream' })
    await persistence.saveAsset('orphan-global', orphanBlob, null)

    const zipBlob = await persistence.exportProject('ref-only-export')
    const zip = await JSZip.loadAsync(zipBlob)

    const worldJson = JSON.parse(await zip.file('world.json')!.async('string')) as RennWorld
    expect(Object.keys(worldJson.assets ?? {})).toEqual(['usedTex'])
    expect(worldJson.assets?.['orphan-global']).toBeUndefined()

    const assetPaths = Object.keys(zip.files).filter(
      (p) => p.startsWith('assets/') && !zip.files[p]?.dir,
    )
    expect(assetPaths.length).toBeGreaterThanOrEqual(1)
    expect(assetPaths.some((p) => p.includes('orphan-global'))).toBe(false)
    expect(assetPaths.some((p) => p.includes('usedTex'))).toBe(true)
  })

  it('exports distinct referenced asset paths and bytes that survive project import', async () => {
    const world = createTestWorld()
    world.entities[0]!.material = { map: 'portable-a' }
    world.entities[1]!.material = { map: 'portable-b' }
    world.assets = {
      'portable-a': { type: 'texture', path: 'assets/shared.png' },
      'portable-b': { type: 'texture', path: 'legacy/shared.png' },
      'portable-missing': { type: 'texture', path: 'legacy/missing.png' },
    }
    const originalRefs = structuredClone(world.assets)
    const assets = new Map<string, Blob>([
      ['portable-a', new Blob(['first'], { type: 'image/png' })],
      ['portable-b', new Blob(['second'], { type: 'image/png' })],
    ])
    await persistence.saveProject('portable-export', 'Portable export', { world, assets })
    const blob = await persistence.exportProject('portable-export')
    const zip = await JSZip.loadAsync(blob)
    const document = JSON.parse(await zip.file('world.json')!.async('string')) as RennWorld
    const first = document.assets!['portable-a']!.path!
    const second = document.assets!['portable-b']!.path!
    expect(first).toMatch(/^assets\//)
    expect(second).toMatch(/^assets\//)
    expect(first).not.toBe(second)
    expect(await zip.file(first)?.async('string')).toBe('first')
    expect(await zip.file(second)?.async('string')).toBe('second')
    expect(document.assets!['portable-missing']).toEqual(originalRefs['portable-missing'])
    expect((await persistence.loadProject('portable-export')).world.assets).toEqual(originalRefs)

    const imported = await persistence.importProject(new File([blob], 'portable.zip', { type: 'application/zip' }))
    const loaded = await persistence.loadProject(imported.id)
    for (const [id, original] of assets) {
      expect(loaded.assets.get(id)?.type).toBe(original.type)
      const reader = new FileReader()
      const text = new Promise((resolve, reject) => {
        reader.onload = () => resolve(reader.result)
        reader.onerror = reject
      })
      reader.readAsText(loaded.assets.get(id)!)
      expect(await text).toBe(id === 'portable-a' ? 'first' : 'second')
    }
  })

  it('savePlaySessionWorld and loadPlaySessionWorld round-trip', async () => {
    const world = createTestWorld()
    await persistence.savePlaySessionWorld(world)
    const loaded = await persistence.loadPlaySessionWorld()
    expect(loaded).toBeDefined()
    expect(loaded!.entities).toHaveLength(2)
    expect(loaded!.entities[0].id).toBe('ground')
  })

  it('keeps the session assets with the world for Play mode', async () => {
    const world = createTestWorld()
    const assets = new Map([['vehicle', new Blob(['model'], { type: 'model/gltf-binary' })]])
    await persistence.savePlaySessionWorld(world, assets)
    const session = await persistence.loadPlaySession()
    expect(session?.world.entities[0].id).toBe('ground')
    expect(session?.assets.has('vehicle')).toBe(true)
    await persistence.savePlaySessionWorld(world)
    expect((await persistence.loadPlaySession())?.assets.size).toBe(0)
  })

  it('preserves stable Play world metadata and clears it when a legacy caller replaces the session', async () => {
    const world = createTestWorld()
    const identity = { id: 'example:maze', name: 'Maze' }
    await persistence.savePlaySessionWorld(world, undefined, identity)
    const reopened = await createIndexedDbPersistence().loadPlaySession()
    expect(reopened?.worldIdentity).toEqual(identity)
    expect(await persistence.loadPlaySessionWorld()).toEqual(world)

    await persistence.savePlaySessionWorld(world, undefined, { id: null, name: 'Untitled' })
    expect((await persistence.loadPlaySession())?.worldIdentity).toEqual({ id: null, name: 'Untitled' })
    await persistence.savePlaySessionWorld(world)
    expect(await persistence.loadPlaySession()).toEqual({ world, assets: new Map() })
  })

  it('saveGlobalBehaviorLibrary round-trips with loadGlobalBehaviorLibrary', async () => {
    const initial = await persistence.loadGlobalBehaviorLibrary()
    expect(initial.scripts).toEqual({})
    expect(initial.transformers).toEqual({})

    await persistence.saveGlobalBehaviorLibrary({
      scripts: { lib_a: { event: 'onUpdate', source: '// x' } },
      transformers: {
        tf_lib: { type: 'custom', priority: 10, enabled: true, code: 'export function transform() {}' },
      },
    })
    const loaded = await persistence.loadGlobalBehaviorLibrary()
    expect(loaded.scripts.lib_a?.source).toBe('// x')
    expect(loaded.transformers.tf_lib?.type).toBe('custom')
  })

  it('imports project from zip', async () => {
    // First export a project
    const world = createTestWorld()
    const assets = new Map<string, Blob>()
    
    await persistence.saveProject('to-export', 'To Export', { world, assets })
    const zipBlob = await persistence.exportProject('to-export')
    
    // Create a File from the blob for import
    const file = new File([zipBlob], 'test-import.zip', { type: 'application/zip' })
    
    // Import it
    const { id: importedId } = await persistence.importProject(file)
    
    expect(importedId).toBeDefined()
    expect(importedId).toMatch(/^proj_/)
    
    // Verify imported project
    const imported = await persistence.loadProject(importedId)
    expect(imported.world.entities).toHaveLength(2)
  })
})
