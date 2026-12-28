import { createContext, useContext, type ReactNode } from 'react'
import Modal from '@/components/Modal'
import { theme } from '@/config/theme'

const dialogButtonStyle = {
  border: `1px solid ${theme.border.default}`, borderRadius: 6, padding: '7px 12px',
  font: 'inherit', cursor: 'pointer', color: theme.text.primary, background: theme.bg.surface,
}

/** Keep tester dialogs visible when the scene is in fullscreen. */
export const GameTesterDialogHost = createContext<Element | undefined>(undefined)

export function GameTesterProgress({ children }: { children: ReactNode }) {
  return <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 9, color: theme.text.secondary }}>
    <style>{'@keyframes gameTesterSpin { to { transform: rotate(360deg) } } @media (prefers-reduced-motion: reduce) { .game-tester-spinner { animation-duration: 2s !important } }'}</style>
    <span className="game-tester-spinner" aria-hidden="true" style={{
      width: 16, height: 16, flexShrink: 0, borderRadius: '50%',
      border: `2px solid ${theme.border.default}`, borderTopColor: theme.text.accentBlue,
      animation: 'gameTesterSpin 0.8s linear infinite',
    }} />
    {children}
  </div>
}

export function GameTesterProgressDialog({ title, children }: { title: string; children: ReactNode }) {
  const host = useContext(GameTesterDialogHost)
  return <Modal isOpen title={<span style={{ fontFamily: 'system-ui, sans-serif' }}>{title}</span>} width={420} portalTarget={host} dismissible={false} onClose={() => {}}>
    <GameTesterProgress>{children}</GameTesterProgress>
  </Modal>
}

export function GameTesterConfirmDialog({ title, children, confirmLabel, onConfirm, onCancel, busy = false, busyLabel = 'Bitte warten …', destructive = false }: {
  title: string; children: ReactNode; confirmLabel: string; onConfirm: () => void; onCancel: () => void
  busy?: boolean; busyLabel?: string; destructive?: boolean
}) {
  const host = useContext(GameTesterDialogHost)
  return <Modal isOpen title={<span style={{ fontFamily: 'system-ui, sans-serif' }}>{title}</span>} width={420} portalTarget={host} onClose={() => { if (!busy) onCancel() }}
    footer={<div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap', fontFamily: 'system-ui, sans-serif' }}>
      <button type="button" disabled={busy} onClick={onCancel} style={dialogButtonStyle}>Abbrechen</button>
      <button type="button" disabled={busy} onClick={onConfirm} style={{
        ...dialogButtonStyle, background: destructive ? theme.bg.destructive : theme.button.apply,
        borderColor: destructive ? theme.border.destructive : theme.button.applyBorder,
        color: destructive ? theme.feedback.destructiveSelectedText : theme.text.primary,
      }}>{confirmLabel}</button>
    </div>}>
    <div style={{ display: 'grid', gap: 12, color: theme.text.primary, overflowWrap: 'anywhere', fontFamily: 'system-ui, sans-serif' }}>
      <div>{children}</div>
      {busy && <GameTesterProgress>{busyLabel}</GameTesterProgress>}
    </div>
  </Modal>
}
