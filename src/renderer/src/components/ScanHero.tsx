import type { ScanProgress, ScanSummary } from '../../../common/types'
import { useCountUp } from '../hooks/useCountUp'
import { formatBytesParts } from '../format'

interface Props {
  totalBytes: number
  itemCount: number
  scanning: boolean
  progress: ScanProgress | null
  summary: ScanSummary | null
  freedBytes: number
  onScan(): void
}

export function ScanHero({
  totalBytes,
  itemCount,
  scanning,
  progress,
  summary,
  freedBytes,
  onScan
}: Props): React.JSX.Element {
  const animated = useCountUp(totalBytes)
  const [num, unit] = formatBytesParts(animated)

  return (
    <header className="hero">
      <div className="hero-left">
        <div className="eyebrow">Reclaimable</div>
        <div className="hero-total">
          <span className="hero-num">{num}</span>
          <span className="hero-unit">{unit}</span>
        </div>
        <div className="hero-sub">
          {scanning && progress ? (
            <span className="scanning-label">
              Scanning {progress.label}… {progress.index + 1}/{progress.total}
            </span>
          ) : (
            <>
              {itemCount} items
              {summary && <> · scanned in {(summary.durationMs / 1000).toFixed(1)}s</>}
              {freedBytes > 0 && (
                <>
                  {' '}
                  · <span className="freed-inline">{formatBytesParts(freedBytes).join(' ')} freed this session</span>
                </>
              )}
            </>
          )}
        </div>
      </div>
      <button className="scan-btn" onClick={onScan} disabled={scanning}>
        {scanning ? 'Scanning…' : summary ? 'Rescan' : 'Scan'}
      </button>
      {scanning && <div className="scan-shimmer" />}
    </header>
  )
}
