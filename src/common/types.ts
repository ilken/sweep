export type Category =
  | 'claude-code'
  | 'package-caches'
  | 'xcode'
  | 'vms'
  | 'app-caches'
  | 'projects'

export type Safety = 'safe' | 'caution' | 'report-only'

/** How an item is reclaimed. `dir` = delete a directory, `command` = run a
 *  predefined command, `report` = informational only, nothing to execute. */
export type ItemKind = 'dir' | 'command' | 'report'

export interface ScanItem {
  id: string
  category: Category
  name: string
  /** What this data is, in plain English. */
  description: string
  /** What it costs to get it back (or why we won't touch it). */
  regenNote: string
  /** Display path (also used for Reveal in Finder via the main process). */
  path: string
  sizeBytes: number
  safety: Safety
  kind: ItemKind
  /** For `command` items: the exact command shown in the confirm dialog. */
  commandPreview?: string
  /** For items that delete several folders: the folders shown in the confirm dialog. */
  pathsPreview?: string
  /** Extra context, e.g. "last commit 4 months ago". */
  meta?: string
}

export interface ScanProgress {
  label: string
  index: number
  total: number
}

export interface ScanSummary {
  totalBytes: number
  itemCount: number
  durationMs: number
}

export interface DeleteResult {
  id: string
  ok: boolean
  freedBytes: number
  error?: string
}

export const CATEGORY_LABELS: Record<Category, string> = {
  'claude-code': 'Claude Code',
  'package-caches': 'Package caches',
  xcode: 'Xcode & simulators',
  vms: 'VMs & containers',
  'app-caches': 'App caches',
  projects: 'Project artifacts'
}

export const CATEGORY_ORDER: Category[] = [
  'claude-code',
  'package-caches',
  'xcode',
  'vms',
  'app-caches',
  'projects'
]

export interface SweepApi {
  scan(): Promise<ScanSummary>
  deleteItem(id: string): Promise<DeleteResult>
  reveal(id: string): Promise<void>
  onScanProgress(cb: (p: ScanProgress) => void): () => void
  onScanItem(cb: (item: ScanItem) => void): () => void
  getVersion(): Promise<string>
}
