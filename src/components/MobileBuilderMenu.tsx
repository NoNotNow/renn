import { useCallback, useEffect, useState, type RefObject } from 'react'
import Modal from '@/components/Modal'
import type { MenuItemConfig } from '@/components/DropdownMenu'
import { theme } from '@/config/theme'

export type BuilderMenuGroup = { label: string; items: MenuItemConfig[] }

/** Touch navigation for the same commands used by the desktop menus. */
export function MobileBuilderMenu({ groups, buttonRef }: {
  groups: BuilderMenuGroup[]
  buttonRef: RefObject<HTMLButtonElement>
}) {
  const [open, setOpen] = useState(false)
  const [path, setPath] = useState<number[]>([])
  const close = useCallback(() => { setOpen(false); setPath([]) }, [])

  useEffect(() => {
    if (!open || typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(max-width: 900px), (pointer: coarse) and (max-width: 1100px)')
    const update = () => { if (!query.matches) close() }
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [open, close])

  let title = 'Menu'
  let items: MenuItemConfig[] = groups.map(group => ({ type: 'submenu', ...group }))
  for (const index of path) {
    const item = items[index]
    if (!item || item.type !== 'submenu') break
    title = item.label ?? title
    items = item.items ?? []
  }

  return (
    <>
      <button ref={buttonRef} type="button" className="builder-mobile-menu-button"
        aria-label="Open builder menu" aria-expanded={open} onClick={() => setOpen(true)}>
        <span aria-hidden="true">☰</span>
      </button>
      {open && <Modal isOpen title={title} onClose={close} width={420} minWidth={240}>
        <nav aria-label="Builder menu" style={{ display: 'grid', gap: 6 }}>
          {path.length > 0 && <button type="button" onClick={() => setPath(p => p.slice(0, -1))}
            style={{ minHeight: 44, textAlign: 'left' }}>‹ Back</button>}
          {items.map((item, index) => item.type === 'separator'
            ? <hr key={index} style={{ width: '100%', border: 0, borderTop: `1px solid ${theme.border.default}` }} />
            : <button key={index} type="button" disabled={item.disabled}
                onClick={() => {
                  if (item.type === 'submenu') setPath(p => [...p, index])
                  else { if (!item.keepOpen) close(); item.onClick?.() }
                }}
                style={{
                  minHeight: 44, padding: '8px 12px', textAlign: 'left', borderRadius: 6,
                  border: `1px solid ${theme.border.default}`, background: theme.bg.panel,
                  color: theme.text.primary, opacity: item.disabled ? 0.45 : 1,
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8,
                }}>
                <span>{item.checked ? '✓ ' : ''}{item.label}</span>
                {item.type === 'submenu' && <span aria-hidden="true">›</span>}
              </button>)}
        </nav>
      </Modal>}
    </>
  )
}
