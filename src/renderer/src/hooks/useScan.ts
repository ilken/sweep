import { useCallback, useEffect, useRef, useState } from 'react'
import type { ScanItem, ScanProgress, ScanSummary } from '../../../common/types'

export type RowStatus = 'found' | 'deleting' | 'deleted' | 'error'

export interface Row extends ScanItem {
  status: RowStatus
  error?: string
}

export interface ScanState {
  rows: Row[]
  scanning: boolean
  progress: ScanProgress | null
  summary: ScanSummary | null
  freedBytes: number
  scan(): void
  remove(id: string): Promise<void>
  reveal(id: string): void
}

export function useScan(): ScanState {
  const [rows, setRows] = useState<Row[]>([])
  const [scanning, setScanning] = useState(false)
  const [progress, setProgress] = useState<ScanProgress | null>(null)
  const [summary, setSummary] = useState<ScanSummary | null>(null)
  const [freedBytes, setFreedBytes] = useState(0)
  const startedRef = useRef(false)

  useEffect(() => {
    const offItem = window.sweep.onScanItem((item) => {
      setRows((prev) => [...prev, { ...item, status: 'found' }])
    })
    const offProgress = window.sweep.onScanProgress(setProgress)
    return () => {
      offItem()
      offProgress()
    }
  }, [])

  const scan = useCallback(() => {
    setScanning(true)
    setRows([])
    setSummary(null)
    setProgress(null)
    window.sweep
      .scan()
      .then(setSummary)
      .finally(() => setScanning(false))
  }, [])

  // First scan starts automatically when the app opens.
  useEffect(() => {
    if (!startedRef.current) {
      startedRef.current = true
      scan()
    }
  }, [scan])

  const remove = useCallback(async (id: string) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, status: 'deleting' } : r)))
    const result = await window.sweep.deleteItem(id)
    setRows((prev) =>
      prev.map((r) =>
        r.id === id
          ? result.ok
            ? { ...r, status: 'deleted' }
            : { ...r, status: 'error', error: result.error }
          : r
      )
    )
    if (result.ok) setFreedBytes((f) => f + result.freedBytes)
  }, [])

  const reveal = useCallback((id: string) => {
    void window.sweep.reveal(id)
  }, [])

  return { rows, scanning, progress, summary, freedBytes, scan, remove, reveal }
}
