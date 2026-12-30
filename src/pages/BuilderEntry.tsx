import { useEffect, useState } from 'react'
import { parseAgentDevBootstrapTarget } from '@/agent/agentDevBootstrapParams'
import { readExampleWorldUrlParam } from '@/utils/exampleWorldUrlParam'
import { useProjectContext } from '@/hooks/useProjectContext'
import Builder from '@/pages/Builder'
import BuilderStartPage from '@/pages/BuilderStartPage'
import SplashScreen from '@/components/SplashScreen'

/** Explicit world links and dev bootstrap URLs still open directly in the Builder. */
function hasDirectWorldLink(): boolean {
  if (readExampleWorldUrlParam(window.location.search)) return true
  if (!import.meta.env.DEV) return false
  try {
    return parseAgentDevBootstrapTarget(new URLSearchParams(window.location.search)) !== null
  } catch {
    return false
  }
}

export default function BuilderEntry() {
  const { documentEpoch, resumePlaySession } = useProjectContext()
  const [opened, setOpened] = useState(hasDirectWorldLink)
  const [initialExampleLoaded, setInitialExampleLoaded] = useState(false)
  const [resuming, setResuming] = useState(() => new URLSearchParams(window.location.search).get('resumePlay') === '1')
  const [resumeFailed, setResumeFailed] = useState(false)

  useEffect(() => {
    if (!resuming) return
    let cancelled = false
    void resumePlaySession().then((restored) => {
      if (cancelled) return
      const url = new URL(window.location.href)
      url.searchParams.delete('resumePlay')
      window.history.replaceState(window.history.state, '', url)
      setOpened(restored)
      setResumeFailed(!restored)
      setResuming(false)
    })
    return () => { cancelled = true }
  }, [resuming, resumePlaySession])

  // Agent authoring can also open a document while the start page is visible.
  if (resuming) return <SplashScreen />
  if (opened || documentEpoch > 0) return <Builder initialExampleLoaded={initialExampleLoaded} />
  return (
    <BuilderStartPage
      initialError={resumeFailed ? 'The play session could not be restored. Choose a project or example to continue.' : null}
      onOpened={(exampleLoaded = false) => {
        setInitialExampleLoaded(exampleLoaded)
        setOpened(true)
      }}
    />
  )
}
