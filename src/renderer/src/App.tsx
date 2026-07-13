import { useMemo, useState } from 'react'
import { CATEGORY_LABELS, CATEGORY_ORDER, type Category } from '../../common/types'
import { Sidebar } from './components/Sidebar'
import { ScanHero } from './components/ScanHero'
import { ItemRow } from './components/ItemRow'
import { ConfirmDialog } from './components/ConfirmDialog'
import { useScan, type Row } from './hooks/useScan'
import { formatBytes } from './format'

export type Filter = Category | 'all'

export default function App(): React.JSX.Element {
  const { rows, scanning, progress, summary, freedBytes, scan, remove, reveal } = useScan()
  const [filter, setFilter] = useState<Filter>('all')
  const [pending, setPending] = useState<Row | null>(null)

  const liveRows = useMemo(() => rows.filter((r) => r.status !== 'deleted'), [rows])
  const totalBytes = useMemo(
    () => liveRows.reduce((s, r) => (r.kind === 'report' ? s : s + r.sizeBytes), 0),
    [liveRows]
  )
  const maxRowBytes = useMemo(
    () => Math.max(1, ...liveRows.map((r) => r.sizeBytes)),
    [liveRows]
  )

  const sections = useMemo(
    () =>
      CATEGORY_ORDER.filter((c) => filter === 'all' || filter === c)
        .map((category) => ({
          category,
          rows: rows.filter((r) => r.category === category)
        }))
        .filter((s) => s.rows.length > 0),
    [rows, filter]
  )

  return (
    <div className="app">
      <Sidebar
        rows={liveRows}
        filter={filter}
        onFilter={setFilter}
        freedBytes={freedBytes}
      />
      <main className="main">
        <ScanHero
          totalBytes={totalBytes}
          itemCount={liveRows.length}
          scanning={scanning}
          progress={progress}
          summary={summary}
          freedBytes={freedBytes}
          onScan={scan}
        />
        <div className="sections">
          {sections.map(({ category, rows: sectionRows }) => {
            const subtotal = sectionRows
              .filter((r) => r.status !== 'deleted' && r.kind !== 'report')
              .reduce((s, r) => s + r.sizeBytes, 0)
            return (
              <section className="section" key={category}>
                <header className="section-head">
                  <h2>{CATEGORY_LABELS[category]}</h2>
                  <span className="section-total">{formatBytes(subtotal)}</span>
                </header>
                {sectionRows.map((row, i) => (
                  <ItemRow
                    key={row.id}
                    row={row}
                    index={i}
                    maxBytes={maxRowBytes}
                    onDelete={() => setPending(row)}
                    onReveal={() => reveal(row.id)}
                  />
                ))}
              </section>
            )
          })}
          {!scanning && liveRows.length === 0 && (
            <div className="zen">
              <div className="zen-mark">✦</div>
              <p>Nothing to sweep. Your disk is spotless.</p>
            </div>
          )}
        </div>
      </main>
      {pending && (
        <ConfirmDialog
          row={pending}
          onCancel={() => setPending(null)}
          onConfirm={() => {
            void remove(pending.id)
            setPending(null)
          }}
        />
      )}
    </div>
  )
}
