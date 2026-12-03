import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { exists, run } from './fsops'

export const GIT = '/usr/bin/git'

const HOME = os.homedir()
const CLAUDE_DIR = path.join(HOME, '.claude')
const GITHUB_DIR = path.join(HOME, 'Documents', 'GitHub')
const TRANSCRIPT_HEAD_BYTES = 64 * 1024

export function git(cwd: string, args: string[], timeoutMs = 15_000): Promise<string> {
  return run(GIT, ['-C', cwd, ...args], timeoutMs)
}

export function projectPathsFromClaudeJson(text: string): string[] {
  try {
    const projects: unknown = JSON.parse(text)?.projects
    return projects && typeof projects === 'object' ? Object.keys(projects) : []
  } catch {
    return []
  }
}

export function cwdFromTranscriptHead(text: string): string | undefined {
  const match = /"cwd":("(?:[^"\\]|\\.)*")/.exec(text)
  if (!match) return undefined
  try {
    return JSON.parse(match[1]) as string
  } catch {
    return undefined
  }
}

/** Main checkout of the repo `dir` belongs to, so linked worktrees map to one root. */
export async function mainRepoOf(dir: string): Promise<string | undefined> {
  try {
    const common = (
      await git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'], 5000)
    ).trim()
    return path.basename(common) === '.git' ? path.dirname(common) : undefined
  } catch {
    return undefined
  }
}

async function readHead(file: string): Promise<string> {
  const handle = await fs.open(file, 'r')
  try {
    const buffer = Buffer.alloc(TRANSCRIPT_HEAD_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    return buffer.toString('utf8', 0, bytesRead)
  } finally {
    await handle.close()
  }
}

async function transcriptCwds(): Promise<string[]> {
  const projectsDir = path.join(CLAUDE_DIR, 'projects')
  const dirs = await fs.readdir(projectsDir).catch(() => [] as string[])
  const cwds: string[] = []
  for (const dir of dirs) {
    const files = await fs.readdir(path.join(projectsDir, dir)).catch(() => [] as string[])
    for (const file of files.filter((f) => f.endsWith('.jsonl')).slice(0, 3)) {
      const cwd = cwdFromTranscriptHead(
        await readHead(path.join(projectsDir, dir, file)).catch(() => '')
      )
      if (cwd) {
        cwds.push(cwd)
        break
      }
    }
  }
  return cwds
}

async function childDirs(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  return entries.filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name))
}

/** ~/Documents/GitHub plus every folder Claude Code has worked in, as main checkouts. */
export async function discoverProjectRoots(): Promise<string[]> {
  const claudeJson = await fs.readFile(path.join(HOME, '.claude.json'), 'utf8').catch(() => '')
  const candidates = [
    ...(await childDirs(GITHUB_DIR)),
    ...projectPathsFromClaudeJson(claudeJson),
    ...(await transcriptCwds())
  ]
  const insideHome = (p: string): boolean =>
    p.startsWith(HOME + path.sep) && !p.startsWith(CLAUDE_DIR + path.sep)
  const roots = new Set<string>()
  for (const dir of new Set(candidates.map((c) => path.resolve(c)))) {
    if (!insideHome(dir) || !(await exists(dir))) continue
    const root = (await mainRepoOf(dir)) ?? dir
    if (insideHome(root)) roots.add(root)
  }
  return [...roots].sort()
}
