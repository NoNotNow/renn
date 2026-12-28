/**
 * MCP logic verification: in-process client ↔ server, car moves + timeline rows.
 */

import { describe, it, expect, afterEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createLogicVerificationMcpServer } from '@/agent/logicVerificationMcpServer'
import { LogicVerificationMcpSession } from '@/agent/logicVerificationMcpSession'
import {
  AGENT_VERIFICATION_CAR_WARMUP_STEPS,
  loadAgentVerificationCarWorld,
} from '@/agent/fixtures/agentVerificationCarWorld'
import { resetTransformerWatchBridgeForTests } from '@/runtime/transformerWatchBridge'
import { resetTransformerTraceBridgeForTests } from '@/runtime/transformerTraceBridge'
import type { RennWorld } from '@/types/world'
import { gameTesterWorldHash, type GameTesterSnapshot } from '@/gameTester/snapshot'

const DEV_TOKEN = 'vitest-mcp-token'

function toolText(result: unknown): string {
  const r = result as { content?: Array<{ type: string; text?: string }> }
  const block = r.content?.find((c) => c.type === 'text')
  if (!block || typeof block.text !== 'string') {
    throw new Error('Expected text tool result')
  }
  return block.text
}

describe('Logic verification MCP (integration)', () => {
  afterEach(() => {
    resetTransformerWatchBridgeForTests()
    resetTransformerTraceBridgeForTests()
  })

  it('authenticates, restores a Game Tester checkpoint and retains the host after a rejected load', async () => {
    const session = new LogicVerificationMcpSession()
    const mcp = createLogicVerificationMcpServer({ devToken: DEV_TOKEN, session })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await mcp.connect(serverTransport)
    const client = new Client({ name: 'vitest-checkpoint', version: '1.0.0' })
    await client.connect(clientTransport)
    const world: RennWorld = {
      version: '1.0', world: { gravity: [0, 0, 0] },
      entities: [{ id: 'mover', bodyType: 'dynamic', mass: 1, shape: { type: 'box', width: 1, height: 1, depth: 1 }, position: [0, 0, 0] }],
    }
    const snapshot: GameTesterSnapshot = {
      version: 1, worldId: 'fixture', worldHash: gameTesterWorldHash(world), buildId: null,
      capturedAt: new Date().toISOString(), camera: null, diagnostics: { unsupported: [] },
      simulation: {
        tick: 20, time: .4, dt: .02, activeAvatarId: null, scripts: null,
        entities: [{ id: 'mover', position: [2, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1], linearVelocity: [3, 0, 0], angularVelocity: [0, 0, 0] }],
      },
    }
    try {
      expect((await client.listTools()).tools.map(tool => tool.name)).toContain('load_game_tester_snapshot')
      const denied = await client.callTool({ name: 'load_game_tester_snapshot', arguments: { devToken: 'invalid-token', world, snapshot } })
      expect(denied.isError).toBe(true)
      expect(session.hasHost).toBe(false)
      const invalidAsset = await client.callTool({ name: 'load_game_tester_snapshot', arguments: { devToken: DEV_TOKEN, world, snapshot, assets: { asset: { base64: 'invalid!' } } } })
      expect(invalidAsset.isError).toBe(true)
      const loaded = await client.callTool({ name: 'load_game_tester_snapshot', arguments: {
        devToken: DEV_TOKEN, world, snapshot, assets: { asset: { base64: 'AA==', mimeType: 'application/octet-stream' } },
      } })
      expect(JSON.parse(toolText(loaded))).toMatchObject({ loaded: true, ok: true, dt: .02, assetCount: 1 })
      const firstStep = JSON.parse(toolText(await client.callTool({ name: 'step', arguments: { devToken: DEV_TOKEN, count: 1 } })))
      expect(firstStep.stepCount).toBe(21)
      expect(firstStep.simTime).toBeCloseTo(.42, 8)
      expect(firstStep.poses.mover.position[0]).toBeCloseTo(2.06, 3)
      const rejected = await client.callTool({ name: 'load_game_tester_snapshot', arguments: { devToken: DEV_TOKEN, world, snapshot: { ...snapshot, worldHash: 'invalid' } } })
      expect(JSON.parse(toolText(rejected))).toMatchObject({ loaded: false, ok: false })
      const secondStep = JSON.parse(toolText(await client.callTool({ name: 'step', arguments: { devToken: DEV_TOKEN, count: 1 } })))
      expect(secondStep.stepCount).toBe(22)
      expect(secondStep.poses.mover.position[0]).toBeCloseTo(2.12, 3)
      const replaced = await client.callTool({ name: 'load_game_tester_snapshot', arguments: { devToken: DEV_TOKEN, world, snapshot } })
      expect(JSON.parse(toolText(replaced))).toMatchObject({ loaded: true, ok: true })
      const replacementStep = JSON.parse(toolText(await client.callTool({ name: 'step', arguments: { devToken: DEV_TOKEN, count: 1 } })))
      expect(replacementStep.stepCount).toBe(21)
      expect(replacementStep.poses.mover.position[0]).toBeCloseTo(2.06, 3)
    } finally {
      await client.close()
      await mcp.close()
      await session.dispose()
    }
  })

  it('lists tools and drives car via MCP tool calls', async () => {
    const session = new LogicVerificationMcpSession()
    const mcp = createLogicVerificationMcpServer({ devToken: DEV_TOKEN, session })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await mcp.connect(serverTransport)

    const client = new Client({ name: 'vitest', version: '1.0.0' })
    await client.connect(clientTransport)

    const listed = await client.listTools()
    const names = listed.tools.map((t) => t.name).sort()
    expect(names).toContain('load_world_json')
    expect(names).toContain('run_for_sim_time')
    expect(names).toContain('run_timed_macro')
    expect(names).toContain('get_observation')

    await client.callTool({
      name: 'load_world_json',
      arguments: {
        devToken: DEV_TOKEN,
        world: loadAgentVerificationCarWorld(),
        warmupSteps: AGENT_VERIFICATION_CAR_WARMUP_STEPS,
      },
    })

    const macroResult = await client.callTool({
      name: 'run_timed_macro',
      arguments: {
        devToken: DEV_TOKEN,
        macro: {
          durationSimSec: 2,
          steps: [
            { atSimTime: 0, inputKeys: { w: true, d: true } },
            { atSimTime: 1, inputKeys: { w: true } },
          ],
          samples: [{ id: 'carPose', kind: 'entityPose', entityId: 'car', intervalMs: 50 }],
        },
      },
    })
    const macro = JSON.parse(toolText(macroResult)) as {
      snapshot: { poses: { car: { position: [number, number, number] } } }
      timeline: unknown[]
      events: Array<{ kind: string }>
    }
    expect(macro.snapshot.poses.car.position[2]).not.toBe(0)
    expect(macro.timeline.length).toBeGreaterThan(0)
    expect(macro.events.some((e) => e.kind === 'inputChange')).toBe(true)

    await client.callTool({
      name: 'stop_run',
      arguments: { devToken: DEV_TOKEN },
    })

    await client.close()
    await mcp.close()
  })
})
