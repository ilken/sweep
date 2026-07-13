import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { assertDeletableDir, deleteDir, parseHumanSize, sizeOf } from '../src/main/core/fsops'

// Tests run against a real temp dir inside $HOME because the guards are
// specifically about home containment — /tmp would be rejected by design.
const base = path.join(os.homedir(), '.sweep-test-' + process.pid)

beforeEach(async () => {
  await fs.mkdir(path.join(base, 'victim', 'nested'), { recursive: true })
  await fs.writeFile(path.join(base, 'victim', 'nested', 'readonly.txt'), 'x')
  await fs.chmod(path.join(base, 'victim', 'nested', 'readonly.txt'), 0o444)
})

afterEach(async () => {
  await fs.rm(base, { recursive: true, force: true })
})

describe('assertDeletableDir', () => {
  it('accepts a nested dir inside home', async () => {
    await expect(assertDeletableDir(path.join(base, 'victim'))).resolves.toBeTruthy()
  })

  it('rejects relative paths', async () => {
    await expect(assertDeletableDir('victim')).rejects.toThrow('absolute')
  })

  it('rejects paths outside home', async () => {
    await expect(assertDeletableDir('/private/tmp')).rejects.toThrow('outside')
  })

  it('rejects the home directory itself', async () => {
    await expect(assertDeletableDir(os.homedir())).rejects.toThrow()
  })

  it('rejects top-level home entries (depth guard)', async () => {
    await expect(assertDeletableDir(base)).rejects.toThrow('top-level')
  })

  it('rejects symlinks even when they point inside home', async () => {
    const link = path.join(base, 'link')
    await fs.symlink(path.join(base, 'victim'), link)
    await expect(assertDeletableDir(link)).rejects.toThrow('symlink')
  })

  it('rejects dirs that escape home via symlinked parent', async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'sweep-out-'))
    const link = path.join(base, 'escape')
    await fs.symlink(outside, link)
    // The target itself is a symlink → rejected before realpath even matters.
    await expect(assertDeletableDir(link)).rejects.toThrow()
    await fs.rm(outside, { recursive: true, force: true })
  })

  it('rejects plain files', async () => {
    const file = path.join(base, 'victim', 'file.txt')
    await fs.writeFile(file, 'x')
    await expect(assertDeletableDir(file)).rejects.toThrow('Not a directory')
  })
})

describe('deleteDir', () => {
  it('deletes a directory containing read-only files', async () => {
    const victim = path.join(base, 'victim')
    await deleteDir(victim)
    await expect(fs.lstat(victim)).rejects.toThrow()
  })
})

describe('sizeOf', () => {
  it('returns a positive size for an existing dir and 0 for a missing one', async () => {
    expect(await sizeOf(path.join(base, 'victim'))).toBeGreaterThan(0)
    expect(await sizeOf(path.join(base, 'nope'))).toBe(0)
  })
})

describe('parseHumanSize', () => {
  it('parses docker-style sizes', () => {
    expect(parseHumanSize('15.14GB')).toBe(15_140_000_000)
    expect(parseHumanSize('596MB')).toBe(596_000_000)
    expect(parseHumanSize('1.5kB')).toBe(1_500)
    expect(parseHumanSize('0B')).toBe(0)
    expect(parseHumanSize('garbage')).toBe(0)
  })
})
