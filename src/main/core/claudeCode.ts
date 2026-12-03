import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import type { CatalogEntry, Finding } from './catalog'
import { exists, isRealDir, sizeOf, sizeOfAll } from './fsops'
import { GIT, git } from './repos'

const HOME = os.homedir()
const CLAUDE_DIR = path.join(HOME, '.claude')
const JOB_IDLE_DAYS = 14
const DEFAULT_TRANSCRIPT_DAYS = 30
const DAY_MS = 86_400_000
const BUILD_OUTPUT_NAMES = new Set(['node_modules', '.next', '.DS_Store'])

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

export interface WorktreeRecord {
  path: string
  head?: string
  branch?: string
  prunable: boolean
}

export type WorktreeState =
  | { kind: 'landed' }
  | { kind: 'remote-gone' }
  | { kind: 'dirty'; changes: number }
  | { kind: 'unmerged'; ahead: number; unpushed: number }

export function parseWorktreeList(porcelain: string): WorktreeRecord[] {
  return porcelain
    .split('\n\n')
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const record: WorktreeRecord = { path: '', prunable: false }
      for (const line of block.split('\n')) {
        const space = line.indexOf(' ')
        const key = space === -1 ? line : line.slice(0, space)
        const value = space === -1 ? '' : line.slice(space + 1)
        if (key === 'worktree') record.path = value
        else if (key === 'HEAD') record.head = value
        else if (key === 'branch') record.branch = value.replace(/^refs\/heads\//, '')
        else if (key === 'prunable') record.prunable = true
      }
      return record
    })
}

export async function baseRefOf(repo: string): Promise<string | undefined> {
  const originHead = await git(repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).catch(
    () => ''
  )
  const candidates = [originHead.trim(), 'origin/main', 'origin/master', 'main', 'master']
  for (const ref of candidates.filter(Boolean)) {
    const found = await git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).then(
      () => true,
      () => false
    )
    if (found) return ref
  }
  return undefined
}

/** True when merging `head` into `base` changes nothing: squash merges and rebases count. */
async function changesAlreadyIn(repo: string, base: string, head: string): Promise<boolean> {
  try {
    // merge-tree stores the merged tree as loose objects; git gc drops them.
    const merged = (await git(repo, ['merge-tree', '--write-tree', base, head])).split('\n')[0]
    const baseTree = await git(repo, ['rev-parse', `${base}^{tree}`])
    return merged.trim() === baseTree.trim()
  } catch {
    return false
  }
}

/** True when every commit has an equal patch on `base`, e.g. a single-commit squash merge. */
async function patchesAlreadyIn(repo: string, base: string, head: string): Promise<boolean> {
  try {
    const out = await git(repo, ['cherry', base, head])
    return !out.split('\n').some((line) => line.startsWith('+'))
  } catch {
    return false
  }
}

export async function classifyWorktree(
  repo: string,
  wt: WorktreeRecord,
  baseRef: string
): Promise<WorktreeState> {
  const changes = (await git(wt.path, ['status', '--porcelain'])).split('\n').filter(Boolean).length
  if (changes > 0) return { kind: 'dirty', changes }

  const head = wt.head ?? (await git(wt.path, ['rev-parse', 'HEAD'])).trim()
  const ahead = Number((await git(repo, ['rev-list', '--count', `${baseRef}..${head}`])).trim())
  if (
    ahead === 0 ||
    (await changesAlreadyIn(repo, baseRef, head)) ||
    (await patchesAlreadyIn(repo, baseRef, head))
  ) {
    return { kind: 'landed' }
  }
  if (!wt.branch) return { kind: 'unmerged', ahead, unpushed: ahead }

  const track = await git(repo, [
    'for-each-ref',
    '--format=%(upstream:track)',
    `refs/heads/${wt.branch}`
  ])
  if (track.trim() === '[gone]') return { kind: 'remote-gone' }
  try {
    const unpushed = await git(repo, ['rev-list', '--count', `${wt.branch}@{upstream}..${head}`])
    return { kind: 'unmerged', ahead, unpushed: Number(unpushed.trim()) }
  } catch {
    return { kind: 'unmerged', ahead, unpushed: ahead }
  }
}

async function worktreeFindings(
  repo: string,
  wt: WorktreeRecord,
  baseRef: string
): Promise<Finding[]> {
  const state = await classifyWorktree(repo, wt, baseRef)
  const name = `${path.basename(repo)} worktree: ${path.basename(wt.path)}`
  const shared = {
    id: `worktree:${wt.path}`,
    category: 'claude-code' as const,
    name,
    displayPath: wt.path,
    sizeBytes: await sizeOf(wt.path),
    meta: wt.branch ?? 'detached HEAD'
  }

  if (state.kind === 'landed' || state.kind === 'remote-gone') {
    const landed = state.kind === 'landed'
    return [
      {
        ...shared,
        description: landed
          ? `A worktree whose changes are already on ${baseRef}, as of your last fetch.`
          : 'A worktree whose remote branch was deleted, usually because its pull request was merged or closed.',
        regenNote: landed
          ? 'Removes the folder, including ignored files such as node_modules. The branch stays.'
          : `Some commits are not on ${baseRef}; the branch keeps them. Only the folder goes, including ignored files.`,
        safety: landed ? 'safe' : 'caution',
        kind: 'command',
        command: { cmd: GIT, args: ['-C', repo, 'worktree', 'remove', wt.path] },
        commandPreview: `git -C ${repo} worktree remove ${wt.path}`
      }
    ]
  }

  const findings: Finding[] = [
    {
      ...shared,
      description:
        state.kind === 'dirty'
          ? `A worktree with ${plural(state.changes, 'uncommitted change')}.`
          : `A worktree with ${plural(state.ahead, 'commit')} not on ${baseRef}, ${
              state.unpushed === 0 ? 'all pushed' : `${state.unpushed} not pushed`
            }.`,
      regenNote:
        state.kind === 'dirty'
          ? 'Commit or discard them first. Sweep never removes a worktree with uncommitted work.'
          : 'Still in progress: merge or push it first.',
      safety: 'report-only',
      kind: 'report'
    }
  ]

  const nodeModules = path.join(wt.path, 'node_modules')
  if (await isRealDir(nodeModules)) {
    findings.push({
      id: `worktree-node-modules:${wt.path}`,
      category: 'claude-code',
      name: `${name}/node_modules`,
      description: 'A full dependency install inside a worktree.',
      regenNote: "Before the next build there, reinstall or symlink the main checkout's node_modules.",
      displayPath: nodeModules,
      sizeBytes: await sizeOf(nodeModules),
      safety: 'caution',
      kind: 'dir',
      deletePath: nodeModules
    })
  }
  return findings
}

async function linkedGitdirExists(dir: string): Promise<boolean> {
  const text = await fs.readFile(path.join(dir, '.git'), 'utf8').catch(() => '')
  const match = /^gitdir: (.+)$/m.exec(text)
  return !!match && (await exists(path.resolve(dir, match[1].trim())))
}

/** Folders in .claude/worktrees that git no longer lists, e.g. left by a failed remove. */
async function orphanFindings(repo: string, records: WorktreeRecord[]): Promise<Finding[]> {
  const dir = path.join(repo, '.claude', 'worktrees')
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  const registered = new Set(
    await Promise.all(records.map((r) => fs.realpath(r.path).catch(() => path.resolve(r.path))))
  )
  const findings: Finding[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const folder = path.join(dir, entry.name)
    if (registered.has(await fs.realpath(folder).catch(() => folder))) continue
    const gitEntry = await fs.lstat(path.join(folder, '.git')).catch(() => null)
    if (gitEntry?.isDirectory()) continue
    if (gitEntry && (await linkedGitdirExists(folder))) continue
    const contents = await fs.readdir(folder).catch(() => [] as string[])
    const onlyBuildOutput =
      !gitEntry &&
      (entry.name === 'node_modules' || contents.every((name) => BUILD_OUTPUT_NAMES.has(name)))
    findings.push({
      id: `orphan-worktree:${folder}`,
      category: 'claude-code',
      name: `${path.basename(repo)}: leftover worktree folder ${entry.name}`,
      description: gitEntry
        ? 'A worktree folder git no longer tracks.'
        : onlyBuildOutput
          ? 'A leftover folder in .claude/worktrees holding only build output.'
          : 'A folder in .claude/worktrees that is not a worktree.',
      regenNote: gitEntry
        ? 'Edits left in it are not in git and are lost.'
        : onlyBuildOutput
          ? 'Nothing in it is tracked by git.'
          : 'Check what is inside first: nothing in it is tracked by git.',
      displayPath: folder,
      sizeBytes: await sizeOf(folder),
      safety: onlyBuildOutput ? 'safe' : 'caution',
      kind: 'dir',
      deletePath: folder
    })
  }
  return findings
}

export function worktreesEntry(roots: () => Promise<string[]>): CatalogEntry {
  return {
    label: 'Git worktrees',
    async discover() {
      const findings: Finding[] = []
      for (const repo of await roots()) {
        let records: WorktreeRecord[]
        try {
          records = parseWorktreeList(await git(repo, ['worktree', 'list', '--porcelain']))
        } catch {
          continue
        }
        const baseRef = await baseRefOf(repo)
        for (const wt of records.slice(1)) {
          if (wt.prunable || !baseRef || !wt.path.startsWith(HOME + path.sep)) continue
          try {
            findings.push(...(await worktreeFindings(repo, wt, baseRef)))
          } catch (err) {
            console.error(`[scan] worktree ${wt.path} failed:`, err)
          }
        }
        findings.push(...(await orphanFindings(repo, records)))
      }
      return findings.sort((a, b) => b.sizeBytes - a.sizeBytes)
    }
  }
}

export const jobScratchEntry: CatalogEntry = {
  label: 'Claude Code background jobs',
  async discover() {
    const jobsDir = path.join(CLAUDE_DIR, 'jobs')
    const jobs = await fs.readdir(jobsDir, { withFileTypes: true }).catch(() => [])
    const cutoff = Date.now() - JOB_IDLE_DAYS * DAY_MS
    const tmpDirs: string[] = []
    for (const job of jobs) {
      if (!job.isDirectory()) continue
      const jobDir = path.join(jobsDir, job.name)
      const tmp = path.join(jobDir, 'tmp')
      if (!(await isRealDir(tmp))) continue
      // Older jobs have no state.json; their folder date stands in for last activity.
      const stamp =
        (await fs.stat(path.join(jobDir, 'state.json')).catch(() => null)) ?? (await fs.stat(jobDir))
      if (stamp.mtimeMs < cutoff) tmpDirs.push(tmp)
    }
    const sizeBytes = await sizeOfAll(tmpDirs)
    if (sizeBytes === 0) return []
    return [
      {
        id: 'claude-job-scratch',
        category: 'claude-code',
        name: `Background job scratch files (${plural(tmpDirs.length, 'job')})`,
        description: 'Temporary files Claude Code background jobs wrote to their tmp folder.',
        regenNote: `Only the tmp folders of jobs idle for ${JOB_IDLE_DAYS}+ days go; the job records stay.`,
        displayPath: jobsDir,
        sizeBytes,
        safety: 'safe',
        kind: 'dir',
        deletePaths: tmpDirs
      }
    ]
  }
}

async function transcriptRetentionDays(): Promise<number> {
  try {
    const settings = JSON.parse(await fs.readFile(path.join(CLAUDE_DIR, 'settings.json'), 'utf8'))
    return typeof settings.cleanupPeriodDays === 'number'
      ? settings.cleanupPeriodDays
      : DEFAULT_TRANSCRIPT_DAYS
  } catch {
    return DEFAULT_TRANSCRIPT_DAYS
  }
}

export const transcriptsEntry: CatalogEntry = {
  label: 'Claude Code transcripts',
  async discover() {
    const dir = path.join(CLAUDE_DIR, 'projects')
    const sizeBytes = await sizeOf(dir)
    if (sizeBytes === 0) return []
    return [
      {
        id: 'claude-transcripts',
        category: 'claude-code',
        name: 'Claude Code session transcripts',
        description: 'Conversation history that /resume reads.',
        regenNote:
          'Report only: Claude Code removes transcripts older than cleanupPeriodDays in ~/.claude/settings.json. Lower it instead of deleting by hand.',
        displayPath: dir,
        sizeBytes,
        safety: 'report-only',
        kind: 'report',
        meta: `kept ${await transcriptRetentionDays()} days`
      }
    ]
  }
}
