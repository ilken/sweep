import { useEffect, useRef } from 'react'
import type { Row } from '../hooks/useScan'
import { formatBytes } from '../format'

interface Props {
  row: Row
  onConfirm(): void
  onCancel(): void
}

export function ConfirmDialog({ row, onConfirm, onCancel }: Props): React.JSX.Element {
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    cancelRef.current?.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const isCommand = row.kind === 'command'

  return (
    <div className="overlay" onClick={onCancel}>
      <div className="dialog" role="alertdialog" onClick={(e) => e.stopPropagation()}>
        <h3 className="dialog-title">
          {isCommand ? 'Run cleanup command?' : 'Delete permanently?'}
        </h3>
        <div className="dialog-item">
          <div className="dialog-name">{row.name}</div>
          <div className="dialog-size">{formatBytes(row.sizeBytes)}</div>
        </div>
        <code className="dialog-path">
          {isCommand ? row.commandPreview : (row.pathsPreview ?? row.path)}
        </code>
        <p className="dialog-note">{row.regenNote}</p>
        {row.safety === 'caution' && (
          <p className="dialog-caution">⚠ Marked as caution — read the note above before confirming.</p>
        )}
        <div className="dialog-actions">
          <button ref={cancelRef} className="btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn-danger" onClick={onConfirm}>
            {isCommand ? 'Run command' : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  )
}
