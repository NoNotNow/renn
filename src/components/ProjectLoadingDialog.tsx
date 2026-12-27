import Modal from '@/components/Modal'
import IndeterminateLoadingBar from '@/components/IndeterminateLoadingBar'
import { theme } from '@/config/theme'
import type { ExampleWorldLoadProgress } from '@/utils/loadExampleWorldFromPublicBase'

export function ProjectLoadingDialog({ name, progress, onCancel }: {
  name: string
  progress: ExampleWorldLoadProgress
  onCancel: () => void
}) {
  const { phase, loaded, total } = progress
  const fraction = total ? Math.min(1, loaded / total) : undefined
  const status = phase === 'download'
    ? `Downloading world${loaded ? ` · ${(loaded / 1024 / 1024).toFixed(1)} MB` : ''}`
    : phase === 'prepare' ? 'Preparing world…' : `Loading assets · ${loaded} of ${total}`
  return (
    <Modal isOpen title={`Loading ${name}`} onClose={onCancel} width={420} minWidth={280}>
      <div style={{ display: 'grid', gap: 12, color: theme.text.primary }}>
        <div role="status">{status}</div>
        <IndeterminateLoadingBar label="Project loading progress" width="100%" height={12} value={fraction} />
        {fraction !== undefined && <span>{Math.floor(fraction * 100)}%</span>}
        <button type="button" onClick={onCancel} style={{ justifySelf: 'end' }}>Cancel</button>
      </div>
    </Modal>
  )
}
