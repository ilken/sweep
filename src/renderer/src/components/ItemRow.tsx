import type { Row } from '../hooks/useScan'
import { formatBytes } from '../format'

interface Props {
  row: Row
  index: number
  maxBytes: number
  onDelete(): void
  onReveal(): void
}

const SAFETY_LABEL = { safe: 'safe', caution: 'caution', 'report-only': 'info' } as const

export function ItemRow({ row, index, maxBytes, onDelete, onReveal }: Props): React.JSX.Element {
  if (row.status === 'deleted') {
    return (
      <div className="row is-deleted">
        <span className="row-check">✓</span>
        <span className="row-deleted-name">{row.name}</span>
        <span className="row-deleted-size">{formatBytes(row.sizeBytes)} reclaimed</span>
      </div>
    )
  }

  const barWidth = Math.max(2, (row.sizeBytes / maxBytes) * 100)

  return (
    <div
      className={`row safety-${row.safety}`}
      style={{ '--stagger': `${Math.min(index * 35, 500)}ms` } as React.CSSProperties}
    >
      <div className="row-main">
        <div className="row-title">
          <span className="row-name">{row.name}</span>
          <span className={`badge badge-${row.safety}`}>{SAFETY_LABEL[row.safety]}</span>
          {row.meta && <span className="row-meta">{row.meta}</span>}
        </div>
        <div className="row-sub">
          {row.description} <span className="row-regen">{row.regenNote}</span>
        </div>
        {row.status === 'error' && <div className="row-error">⚠ {row.error}</div>}
      </div>
      <div className="row-size">
        <span className="size-text">{formatBytes(row.sizeBytes)}</span>
        <span className="size-bar" style={{ width: `${barWidth}%` }} />
      </div>
      <div className="row-actions">
        {row.kind === 'dir' && (
          <button className="btn-ghost" title={row.path} onClick={onReveal}>
            Reveal
          </button>
        )}
        {row.kind !== 'report' && (
          <button
            className="btn-delete"
            disabled={row.status === 'deleting'}
            onClick={onDelete}
          >
            {row.status === 'deleting' ? <span className="spinner" /> : 'Delete'}
          </button>
        )}
      </div>
    </div>
  )
}
