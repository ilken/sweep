import type { DeleteResult, ScanItem, ScanProgress, ScanSummary } from '../../common/types'
import { buildCatalog, type Finding } from './catalog'
import { deleteDir, run, sizeOf } from './fsops'

export interface ScanEvents {
  onProgress(p: ScanProgress): void
  onItem(item: ScanItem): void
}

/** Only binaries the catalog itself names may ever be executed. */
const COMMAND_ALLOWLIST = new Set(['docker', '/usr/local/bin/docker', '/usr/bin/xcrun'])

function toScanItem(f: Finding): ScanItem {
  return {
    id: f.id,
    category: f.category,
    name: f.name,
    description: f.description,
    regenNote: f.regenNote,
    path: f.displayPath,
    sizeBytes: f.sizeBytes,
    safety: f.safety,
    kind: f.kind,
    commandPreview: f.commandPreview,
    meta: f.meta
  }
}

/**
 * Holds the results of the latest scan. Deletion is only possible for ids
 * this registry produced — the renderer never supplies paths or commands.
 */
export class Scanner {
  private registry = new Map<string, Finding>()
  private scanning: Promise<ScanSummary> | null = null

  constructor(private readonly allowTestDir = false) {}

  scan(events: ScanEvents): Promise<ScanSummary> {
    this.scanning ??= this.runScan(events).finally(() => {
      this.scanning = null
    })
    return this.scanning
  }

  private async runScan(events: ScanEvents): Promise<ScanSummary> {
    const started = Date.now()
    this.registry.clear()
    const catalog = buildCatalog(this.allowTestDir)
    let totalBytes = 0
    let itemCount = 0

    for (const [index, entry] of catalog.entries()) {
      events.onProgress({ label: entry.label, index, total: catalog.length })
      try {
        const findings = await entry.discover()
        for (const f of findings) {
          this.registry.set(f.id, f)
          totalBytes += f.kind === 'report' ? 0 : f.sizeBytes
          itemCount += 1
          events.onItem(toScanItem(f))
        }
      } catch (err) {
        // One broken discoverer must not kill the whole scan.
        console.error(`[scan] ${entry.label} failed:`, err)
      }
    }

    return { totalBytes, itemCount, durationMs: Date.now() - started }
  }

  async deleteItem(id: string): Promise<DeleteResult> {
    const finding = this.registry.get(id)
    if (!finding) return { id, ok: false, freedBytes: 0, error: 'Unknown item — rescan first' }
    if (finding.kind === 'report') {
      return { id, ok: false, freedBytes: 0, error: 'This item is informational only' }
    }

    try {
      if (finding.kind === 'dir') {
        if (!finding.deletePath) throw new Error('Item has no path')
        await deleteDir(finding.deletePath)
        const remaining = await sizeOf(finding.deletePath)
        if (remaining > 0) throw new Error('Directory still present after delete')
      } else {
        const command = finding.command
        if (!command || !COMMAND_ALLOWLIST.has(command.cmd)) {
          throw new Error('Command not allowed')
        }
        await run(command.cmd, command.args, 120_000)
      }
      this.registry.delete(id)
      return { id, ok: true, freedBytes: finding.sizeBytes }
    } catch (err) {
      return { id, ok: false, freedBytes: 0, error: err instanceof Error ? err.message : String(err) }
    }
  }

  pathFor(id: string): string | undefined {
    const finding = this.registry.get(id)
    return finding?.kind === 'dir' ? finding.deletePath : finding?.displayPath
  }
}
