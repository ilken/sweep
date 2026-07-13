import { CATEGORY_LABELS, CATEGORY_ORDER } from '../../../common/types'
import type { Filter } from '../App'
import type { Row } from '../hooks/useScan'
import { formatBytes } from '../format'

interface Props {
  rows: Row[]
  filter: Filter
  onFilter(f: Filter): void
  freedBytes: number
}

export function Sidebar({ rows, filter, onFilter, freedBytes }: Props): React.JSX.Element {
  const totalFor = (f: Filter): number =>
    rows
      .filter((r) => (f === 'all' || r.category === f) && r.kind !== 'report')
      .reduce((s, r) => s + r.sizeBytes, 0)

  const countFor = (f: Filter): number =>
    rows.filter((r) => f === 'all' || r.category === f).length

  const items: Array<{ key: Filter; label: string }> = [
    { key: 'all', label: 'Everything' },
    ...CATEGORY_ORDER.map((c) => ({ key: c as Filter, label: CATEGORY_LABELS[c] }))
  ]

  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark" aria-hidden>
          ⌁
        </span>
        <span className="brand-name">Sweep</span>
      </div>
      <nav className="nav">
        {items.map(({ key, label }) => (
          <button
            key={key}
            className={`nav-item ${filter === key ? 'is-active' : ''}`}
            onClick={() => onFilter(key)}
          >
            <span className="nav-label">{label}</span>
            <span className="nav-meta">
              {countFor(key) > 0 ? formatBytes(totalFor(key)) : '—'}
            </span>
          </button>
        ))}
      </nav>
      <footer className="sidebar-foot">
        {freedBytes > 0 && (
          <div className="freed-chip">↓ {formatBytes(freedBytes)} reclaimed</div>
        )}
        <div className="offline-badge">
          <span className="dot" /> 100% offline
        </div>
      </footer>
    </aside>
  )
}
