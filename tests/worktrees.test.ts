import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {
  baseRefOf,
  classifyWorktree,
  parseWorktreeList,
  worktreesEntry,
  type WorktreeRecord
} from '../src/main/core/claudeCode'
import { mainRepoOf } from '../src/main/core/repos'

// Inside $HOME because Sweep skips worktrees outside it.
const base = path.join(os.homedir(), '.sweep-test-git-' + process.pid)
const repo = path.join(base, 'repo')
const wtDir = path.join(repo, '.claude', 'worktrees')

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' })

async function commit(cwd: string, file: string, content: string): Promise<void> {
  await fs.writeFile(path.join(cwd, file), content)
  git(cwd, 'add', file)
  git(cwd, 'commit', '-q', '-m', `edit ${file}`)
}

function addWorktree(name: string): string {
  const wt = path.join(wtDir, name)
  git(repo, 'worktree', 'add', '-q', '-b', name, wt, 'origin/main')
  return wt
}

async function record(wt: string): Promise<WorktreeRecord> {
  const records = parseWorktreeList(git(repo, 'worktree', 'list', '--porcelain'))
  const real = await fs.realpath(wt)
  const found = records.find((r) => r.path === real)
  if (!found) throw new Error(`no worktree record for ${wt}`)
  return found
}

beforeAll(async () => {
  const globalConfig = path.join(base, 'gitconfig')
  await fs.mkdir(base, { recursive: true })
  await fs.writeFile(globalConfig, '[user]\n\tname = Sweep Test\n\temail = test@example.com\n')
  process.env.GIT_CONFIG_GLOBAL = globalConfig
  process.env.GIT_CONFIG_NOSYSTEM = '1'

  const seed = path.join(base, 'seed')
  const origin = path.join(base, 'origin.git')
  execFileSync('git', ['init', '-q', '-b', 'main', seed])
  await commit(seed, 'a.txt', 'one\ntwo\nthree\n')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  git(seed, 'push', '-q', origin, 'main')
  execFileSync('git', ['clone', '-q', origin, repo])
  await fs.mkdir(wtDir, { recursive: true })

  const squashed = addWorktree('squashed')
  await commit(squashed, 'b.txt', 'b\n')
  await commit(squashed, 'c.txt', 'c\n')
  git(repo, 'merge', '-q', '--squash', 'squashed')
  git(repo, 'commit', '-q', '-m', 'squash')

  const picked = addWorktree('picked')
  await commit(picked, 'a.txt', 'ONE\ntwo\nthree\n')
  git(repo, 'cherry-pick', 'picked')
  await commit(repo, 'a.txt', 'uno\ntwo\nthree\n')
  git(repo, 'push', '-q', 'origin', 'main')

  await commit(addWorktree('wip'), 'd.txt', 'd\n')
  await fs.writeFile(path.join(addWorktree('dirty'), 'notes.txt'), 'x')

  const gone = addWorktree('gone')
  await commit(gone, 'e.txt', 'e\n')
  git(gone, 'push', '-q', '-u', 'origin', 'gone')
  git(repo, 'push', '-q', 'origin', '--delete', 'gone')
  git(repo, 'fetch', '-q', '--prune')

  addWorktree('stale')
  await fs.rm(path.join(repo, '.git', 'worktrees', 'stale'), { recursive: true })
  await fs.mkdir(path.join(wtDir, 'only-build', 'node_modules', 'pkg'), { recursive: true })
  await fs.mkdir(path.join(wtDir, 'notes'))
  await fs.writeFile(path.join(wtDir, 'notes', 'plan.md'), 'x')
  execFileSync('git', ['clone', '-q', origin, path.join(wtDir, 'clone')])
}, 60_000)

afterAll(async () => {
  await fs.rm(base, { recursive: true, force: true })
})

describe('parseWorktreeList', () => {
  it('reads branch, detached and prunable records', () => {
    const records = parseWorktreeList(
      [
        'worktree /r',
        'HEAD aaa',
        'branch refs/heads/main',
        '',
        'worktree /r/.claude/worktrees/my wt',
        'HEAD bbb',
        'branch refs/heads/ilken/feature',
        '',
        'worktree /r/detached',
        'HEAD ccc',
        'detached',
        '',
        'worktree /gone',
        'HEAD ddd',
        'detached',
        'prunable gitdir file points to non-existent location',
        ''
      ].join('\n')
    )
    expect(records).toEqual([
      { path: '/r', head: 'aaa', branch: 'main', prunable: false },
      { path: '/r/.claude/worktrees/my wt', head: 'bbb', branch: 'ilken/feature', prunable: false },
      { path: '/r/detached', head: 'ccc', prunable: false },
      { path: '/gone', head: 'ddd', prunable: true }
    ])
  })
})

describe('classifyWorktree', () => {
  const classify = async (name: string): Promise<unknown> =>
    classifyWorktree(repo, await record(path.join(wtDir, name)), 'origin/main')

  it('uses origin/HEAD as the base', async () => {
    expect(await baseRefOf(repo)).toBe('origin/main')
  })

  it('maps a worktree to its main checkout', async () => {
    expect(await mainRepoOf(path.join(wtDir, 'wip'))).toBe(await fs.realpath(repo))
  })

  it('counts a squash-merged branch as landed', async () => {
    expect(await classify('squashed')).toEqual({ kind: 'landed' })
  })

  it('counts a picked commit as landed after main edits the same line', async () => {
    expect(await classify('picked')).toEqual({ kind: 'landed' })
  })

  it('reports unpushed work', async () => {
    expect(await classify('wip')).toEqual({ kind: 'unmerged', ahead: 1, unpushed: 1 })
  })

  it('reports uncommitted changes before anything else', async () => {
    expect(await classify('dirty')).toEqual({ kind: 'dirty', changes: 1 })
  })

  it('flags a branch whose remote was deleted', async () => {
    expect(await classify('gone')).toEqual({ kind: 'remote-gone' })
  })
})

describe('worktreesEntry', () => {
  it('offers only finished worktrees for removal and flags leftovers by risk', async () => {
    const findings = await worktreesEntry(async () => [repo]).discover()
    const byName = new Map(findings.map((f) => [path.basename(f.displayPath), f]))
    const summary = (name: string): string | undefined => {
      const f = byName.get(name)
      return f && `${f.kind}/${f.safety}`
    }

    expect(summary('squashed')).toBe('command/safe')
    expect(summary('picked')).toBe('command/safe')
    expect(summary('gone')).toBe('command/caution')
    expect(summary('wip')).toBe('report/report-only')
    expect(summary('dirty')).toBe('report/report-only')
    expect(summary('stale')).toBe('dir/caution')
    expect(summary('only-build')).toBe('dir/safe')
    expect(summary('notes')).toBe('dir/caution')
    expect(byName.has('clone')).toBe(false)

    const squashed = byName.get('squashed')
    expect(squashed?.command?.args).toEqual([
      '-C',
      repo,
      'worktree',
      'remove',
      await fs.realpath(path.join(wtDir, 'squashed'))
    ])
  })
})
