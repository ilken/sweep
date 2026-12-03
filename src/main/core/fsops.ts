import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

const execFileP = promisify(execFile)

/** Size of a file or directory in bytes via `du -sk` (fast, follows APFS
 *  semantics). Returns 0 if the path does not exist. */
export async function sizeOf(target: string): Promise<number> {
  try {
    const { stdout } = await execFileP('/usr/bin/du', ['-sk', target], {
      maxBuffer: 1024 * 1024
    })
    const kb = parseInt(stdout.trim().split(/\s+/)[0], 10)
    return Number.isFinite(kb) ? kb * 1024 : 0
  } catch {
    return 0
  }
}

/** Combined size of several paths in one `du` call, so hard links count once. */
export async function sizeOfAll(targets: string[]): Promise<number> {
  if (targets.length === 0) return 0
  try {
    const { stdout } = await execFileP('/usr/bin/du', ['-skc', ...targets], {
      maxBuffer: 8 * 1024 * 1024
    })
    const lines = stdout.trim().split('\n')
    const kb = parseInt(lines[lines.length - 1].split(/\s+/)[0], 10)
    return Number.isFinite(kb) ? kb * 1024 : 0
  } catch {
    return 0
  }
}

export async function isRealDir(target: string): Promise<boolean> {
  try {
    const stat = await fs.lstat(target)
    return stat.isDirectory() && !stat.isSymbolicLink()
  } catch {
    return false
  }
}

export async function exists(target: string): Promise<boolean> {
  try {
    await fs.lstat(target)
    return true
  } catch {
    return false
  }
}

/**
 * Validates that `target` is a real directory that is safe to delete:
 * absolute, resolves inside the user's home (never home itself), not a
 * symlink, and at least `minDepth` levels below home. Throws otherwise.
 * Returns the resolved real path to delete.
 */
export async function assertDeletableDir(target: string, minDepth = 2): Promise<string> {
  if (!path.isAbsolute(target)) throw new Error('Path must be absolute')

  const stat = await fs.lstat(target) // throws if missing
  if (stat.isSymbolicLink()) throw new Error('Refusing to delete a symlink')
  if (!stat.isDirectory()) throw new Error('Not a directory')

  const home = await fs.realpath(os.homedir())
  const real = await fs.realpath(target)
  const rel = path.relative(home, real)
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Path is outside the home directory')
  }
  if (rel.split(path.sep).length < minDepth) {
    throw new Error(`Refusing to delete a top-level home entry (${rel})`)
  }
  return real
}

/** Permanently deletes a directory after safety checks. */
export async function deleteDir(target: string): Promise<void> {
  const real = await assertDeletableDir(target)
  await fs.rm(real, { recursive: true, force: true, maxRetries: 2 })
}

/** Parses docker-style human sizes ("15.14GB", "596MB", "1.5kB") to bytes. */
export function parseHumanSize(text: string): number {
  const m = /^([\d.]+)\s*(B|kB|KB|MB|GB|TB)$/i.exec(text.trim())
  if (!m) return 0
  const units: Record<string, number> = {
    b: 1,
    kb: 1e3,
    mb: 1e6,
    gb: 1e9,
    tb: 1e12
  }
  return Math.round(parseFloat(m[1]) * units[m[2].toLowerCase()])
}

/** Runs a fixed argv (never a shell string) and returns stdout. */
export async function run(
  cmd: string,
  args: string[],
  timeoutMs = 30_000
): Promise<string> {
  const { stdout } = await execFileP(cmd, args, {
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024
  })
  return stdout
}
