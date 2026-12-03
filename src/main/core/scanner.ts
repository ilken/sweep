import type { DeleteResult, ScanItem, ScanProgress, ScanSummary } from '../../common/types'
import { buildCatalog, type Finding } from './catalog'
import { deleteDir, exists, run, sizeOf, sizeOfAll } from './fsops'

export interface ScanEvents {
  onProgress(p: ScanProgress): void
  onItem(item: ScanItem): void
}

/** Only binaries the catalog itself names may ever be executed. */
const COMMAND_ALLOWLIST = new Set([
  'docker',
  '/usr/local/bin/docker',
  '/usr/bin/xcrun',
  '/usr/bin/git'
])

const PREVIEW_PATHS = 6

function previewPaths(paths: string[]): string {
  const more = paths.length - PREVIEW_PATHS
  return [...paths.slice(0, PREVIEW_PATHS), ...(more > 0 ? [`and ${more} more`] : [])].join('\n')
}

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
    pathsPreview: f.deletePaths && previewPaths(f.deletePaths),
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
      let freedBytes = finding.sizeBytes
      if (finding.kind === 'dir' && finding.deletePaths) {
        // A folder may already be gone with a parent row, e.g. node_modules deleted first.
        const present: string[] = []
        for (const p of finding.deletePaths) if (await exists(p)) present.push(p)
        freedBytes = await sizeOfAll(present)
        for (const p of present) await deleteDirChecked(p)
      } else if (finding.kind === 'dir') {
        if (!finding.deletePath) throw new Error('Item has no path')
        await deleteDirChecked(finding.deletePath)
      } else {
        const command = finding.command
        if (!command || !COMMAND_ALLOWLIST.has(command.cmd)) {
          throw new Error('Command not allowed')
        }
        await run(command.cmd, command.args, 120_000)
      }
      this.registry.delete(id)
      return { id, ok: true, freedBytes }
    } catch (err) {
      return { id, ok: false, freedBytes: 0, error: err instanceof Error ? err.message : String(err) }
    }
  }

  pathFor(id: string): string | undefined {
    const finding = this.registry.get(id)
    return finding?.kind === 'dir' ? (finding.deletePath ?? finding.displayPath) : finding?.displayPath
  }
}

async function deleteDirChecked(target: string): Promise<void> {
  await deleteDir(target)
  if ((await sizeOf(target)) > 0) throw new Error('Directory still present after delete')
}
