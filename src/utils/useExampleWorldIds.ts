import { useEffect, useState } from 'react'
import { agentDevExampleWorldsListApiPath } from '@/agent/agentDevBootstrapParams'
import { TRAINING_SET_EXAMPLE_WORLD_IDS } from '@/components/trainingSets'
import { isWfCandidateWorldId } from '@/policyEvolution/wfCandidates'
import { discoverExampleWorldIdsFromBuild } from '@/utils/discoverExampleWorldIds'

/** Training worlds belong in the Training dialog, not the general example list. */
export function filterGeneralExampleWorldIds(ids: string[]): string[] {
  return ids.filter(
    (id) => !id.startsWith('policy_') && !isWfCandidateWorldId(id) && !TRAINING_SET_EXAMPLE_WORLD_IDS.has(id),
  )
}

/** Discover the same general examples for the File menu and the start page. */
export function useExampleWorldIds(): string[] {
  const [ids, setIds] = useState<string[]>(() =>
    import.meta.env.DEV ? [] : discoverExampleWorldIdsFromBuild(),
  )

  useEffect(() => {
    if (!import.meta.env.DEV) return
    let cancelled = false
    void fetch(agentDevExampleWorldsListApiPath())
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status))
        const body = (await res.json()) as { ids?: string[] }
        return body.ids ?? []
      })
      .then((devIds) => {
        if (!cancelled) setIds([...new Set([...devIds, ...discoverExampleWorldIdsFromBuild()])].sort())
      })
      .catch(() => {
        if (!cancelled) setIds(discoverExampleWorldIdsFromBuild())
      })
    return () => { cancelled = true }
  }, [])

  return filterGeneralExampleWorldIds(ids)
}
