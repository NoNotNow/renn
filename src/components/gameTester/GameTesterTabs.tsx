import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react'

const tabs = [
  { id: 'recording', label: 'Aufnahme' },
  { id: 'saves', label: 'Spielstände' },
  { id: 'reports', label: 'Berichte' },
] as const

export type GameTesterTab = typeof tabs[number]['id']

/** Keeps visited panels mounted so filters and unfinished edits survive a tab change. */
export default function GameTesterTabs({ active, visited, onChange, panels }: {
  active: GameTesterTab
  visited: ReadonlySet<GameTesterTab>
  onChange: (tab: GameTesterTab) => void
  panels: Record<GameTesterTab, ReactNode>
}) {
  const id = useId()
  const buttons = useRef<Partial<Record<GameTesterTab, HTMLButtonElement | null>>>({})
  const navigate = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
    else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = tabs.length - 1
    else return
    event.preventDefault()
    const tab = tabs[next].id
    onChange(tab)
    buttons.current[tab]?.focus()
  }

  return <>
    <div role="tablist" aria-label="Spieltester-Bereiche" className="game-tester-tabs">
      {tabs.map((tab, index) => <button key={tab.id} type="button" role="tab"
        id={`${id}-tab-${tab.id}`} aria-controls={`${id}-panel-${tab.id}`}
        aria-selected={active === tab.id} tabIndex={active === tab.id ? 0 : -1}
        ref={(element) => { buttons.current[tab.id] = element }}
        onKeyDown={(event) => navigate(event, index)} onClick={() => onChange(tab.id)}>{tab.label}</button>)}
    </div>
    {tabs.map((tab) => <div key={tab.id} role="tabpanel" id={`${id}-panel-${tab.id}`}
      aria-labelledby={`${id}-tab-${tab.id}`} hidden={active !== tab.id} className="game-tester-tab-panel">
      {visited.has(tab.id) && panels[tab.id]}
    </div>)}
  </>
}
