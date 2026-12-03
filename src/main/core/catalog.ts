import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import type { Category, ItemKind, Safety } from '../../common/types'
import { exists, isRealDir, parseHumanSize, run, sizeOf, sizeOfAll } from './fsops'
import { discoverProjectRoots } from './repos'
import { jobScratchEntry, transcriptsEntry, worktreesEntry } from './claudeCode'

const HOME = os.homedir()
const h = (...segments: string[]): string => path.join(HOME, ...segments)
const DAY_MS = 86_400_000

/** Internal, main-process-only representation of a finding. The renderer
 *  never sees `deletePath`/`command` — it gets an id and display fields. */
export interface Finding {
  id: string
  category: Category
  name: string
  description: string
  regenNote: string
  displayPath: string
  sizeBytes: number
  safety: Safety
  kind: ItemKind
  deletePath?: string
  /** Several folders reclaimed as one row; folders already gone are skipped. */
  deletePaths?: string[]
  command?: { cmd: string; args: string[] }
  commandPreview?: string
  meta?: string
}

export interface CatalogEntry {
  label: string
  discover(): Promise<Finding[]>
}

interface StaticDirTarget {
  id: string
  category: Category
  name: string
  dir: string
  description: string
  regenNote: string
  safety: Safety
}

const STATIC_DIRS: StaticDirTarget[] = [
  {
    id: 'yarn-berry-cache',
    category: 'package-caches',
    name: 'Yarn (berry) global cache',
    dir: h('.yarn', 'berry', 'cache'),
    description: 'Downloaded package archives shared across Yarn projects.',
    regenNote: 'Re-downloads on next yarn install.',
    safety: 'safe'
  },
  {
    id: 'npm-cache',
    category: 'package-caches',
    name: 'npm cache',
    dir: h('.npm'),
    description: 'npm package tarballs and metadata (_cacache).',
    regenNote: 'Re-downloads on next npm install.',
    safety: 'safe'
  },
  {
    id: 'cocoapods-cache',
    category: 'package-caches',
    name: 'CocoaPods cache',
    dir: h('Library', 'Caches', 'CocoaPods'),
    description: 'Downloaded pod archives and specs.',
    regenNote: 'Re-downloads on next pod install.',
    safety: 'safe'
  },
  {
    id: 'gradle-caches',
    category: 'package-caches',
    name: 'Gradle caches',
    dir: h('.gradle', 'caches'),
    description: 'Gradle dependency and build caches (Android builds).',
    regenNote: 'First Android build after deleting is noticeably slower.',
    safety: 'safe'
  },
  {
    id: 'prisma-cache',
    category: 'package-caches',
    name: 'Prisma engines cache',
    dir: h('.cache', 'prisma'),
    description: 'Downloaded Prisma query/migration engine binaries.',
    regenNote: 'Re-downloads on next prisma generate.',
    safety: 'safe'
  },
  {
    id: 'puppeteer-cache',
    category: 'package-caches',
    name: 'Puppeteer browsers',
    dir: h('.cache', 'puppeteer'),
    description: 'Chromium builds downloaded by Puppeteer.',
    regenNote: 'Re-downloads on next puppeteer install.',
    safety: 'safe'
  },
  {
    id: 'pip-cache',
    category: 'package-caches',
    name: 'pip cache',
    dir: h('Library', 'Caches', 'pip'),
    description: 'Python package wheels and HTTP cache.',
    regenNote: 'Re-downloads on next pip install.',
    safety: 'safe'
  },
  {
    id: 'homebrew-cache',
    category: 'package-caches',
    name: 'Homebrew cache',
    dir: h('Library', 'Caches', 'Homebrew'),
    description: 'Downloaded bottle archives from brew installs.',
    regenNote: 'Re-downloads on next brew install/upgrade.',
    safety: 'safe'
  },
  {
    id: 'xcode-derived-data',
    category: 'xcode',
    name: 'Xcode DerivedData',
    dir: h('Library', 'Developer', 'Xcode', 'DerivedData'),
    description: 'Intermediate build products and indexes for Xcode projects.',
    regenNote: 'Next build of each project is a full rebuild.',
    safety: 'safe'
  },
  {
    id: 'claude-vm',
    category: 'vms',
    name: 'Claude VM bundle',
    dir: h('Library', 'Application Support', 'Claude', 'vm_bundles'),
    description: 'Linux VM disk used by the Claude desktop app for sandboxed sessions.',
    regenNote: 'Re-provisions automatically on next use (several minutes of setup).',
    safety: 'safe'
  },
  {
    id: 'claude-desktop-cache',
    category: 'app-caches',
    name: 'Claude desktop app cache',
    dir: h('Library', 'Application Support', 'Claude', 'Cache'),
    description: 'Web cache of the Claude desktop app.',
    regenNote: 'Quit the Claude app first; it rebuilds the cache as you use it.',
    safety: 'caution'
  }
]

function staticDirEntry(t: StaticDirTarget): CatalogEntry {
  return {
    label: t.name,
    async discover() {
      const sizeBytes = await sizeOf(t.dir)
      if (sizeBytes === 0) return []
      return [
        {
          id: t.id,
          category: t.category,
          name: t.name,
          description: t.description,
          regenNote: t.regenNote,
          displayPath: t.dir,
          sizeBytes,
          safety: t.safety,
          kind: 'dir',
          deletePath: t.dir
        }
      ]
    }
  }
}

/** One row per installed iOS version symbol set; every version except the
 *  newest is flagged safe (old versions are only needed for old devices). */
const deviceSupportEntry: CatalogEntry = {
  label: 'iOS DeviceSupport',
  async discover() {
    const root = h('Library', 'Developer', 'Xcode', 'iOS DeviceSupport')
    if (!(await exists(root))) return []
    const dirs = (await fs.readdir(root, { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    const findings: Finding[] = []
    for (const [i, name] of dirs.entries()) {
      const dir = path.join(root, name)
      const sizeBytes = await sizeOf(dir)
      if (sizeBytes === 0) continue
      const isNewest = i === 0
      findings.push({
        id: `device-support:${name}`,
        category: 'xcode',
        name: `iOS DeviceSupport — ${name}`,
        description: 'Debug symbols Xcode copied from a connected iPhone/iPad.',
        regenNote: isNewest
          ? 'Current version — Xcode re-copies it on next device connect (takes a while).'
          : 'Old iOS version — only needed if you still debug a device running it.',
        displayPath: dir,
        sizeBytes,
        safety: isNewest ? 'caution' : 'safe',
        kind: 'dir',
        deletePath: dir,
        meta: isNewest ? 'newest installed version' : 'superseded version'
      })
    }
    return findings
  }
}

interface SimDevice {
  isAvailable: boolean
  state: string
  name: string
  udid: string
  dataPath?: string
  dataPathSize?: number
  lastUsedAt?: string
}

const IDLE_SIMULATOR_DAYS = 60
const MIN_IDLE_SIMULATOR_BYTES = 1e9

/** "com.apple.CoreSimulator.SimRuntime.iOS-26-2" → "iOS 26.2" */
function runtimeLabel(runtime: string): string {
  const [platform, ...version] = runtime.slice(runtime.lastIndexOf('.') + 1).split('-')
  return `${platform} ${version.join('.')}`
}

const simulatorsEntry: CatalogEntry = {
  label: 'iOS simulators',
  async discover() {
    let json: string
    try {
      json = await run('/usr/bin/xcrun', ['simctl', 'list', 'devices', '-j'])
    } catch {
      return []
    }
    const data = JSON.parse(json) as { devices: Record<string, SimDevice[]> }
    const findings: Finding[] = []

    const unavailable = Object.values(data.devices)
      .flat()
      .filter((d) => !d.isAvailable)
    if (unavailable.length > 0) {
      let total = 0
      for (const d of unavailable) {
        if (d.dataPath) total += await sizeOf(path.dirname(d.dataPath))
      }
      findings.push({
        id: 'simulators-unavailable',
        category: 'xcode',
        name: `Unavailable simulators (${unavailable.length})`,
        description: 'Simulator devices whose runtime was removed by an Xcode update.',
        regenNote: 'They can never boot again; deleting loses only their app data.',
        displayPath: h('Library', 'Developer', 'CoreSimulator', 'Devices'),
        sizeBytes: total,
        safety: 'safe',
        kind: 'command',
        command: { cmd: '/usr/bin/xcrun', args: ['simctl', 'delete', 'unavailable'] },
        commandPreview: 'xcrun simctl delete unavailable'
      })
    }

    const cutoff = Date.now() - IDLE_SIMULATOR_DAYS * DAY_MS
    for (const [runtime, devices] of Object.entries(data.devices)) {
      for (const d of devices) {
        const lastUsed = d.lastUsedAt ? Date.parse(d.lastUsedAt) : NaN
        const sizeBytes = d.dataPathSize ?? 0
        if (!d.isAvailable || d.state !== 'Shutdown' || !d.dataPath) continue
        if (Number.isNaN(lastUsed) || lastUsed >= cutoff || sizeBytes < MIN_IDLE_SIMULATOR_BYTES) {
          continue
        }
        findings.push({
          id: `simulator-erase:${d.udid}`,
          category: 'xcode',
          name: `Erase simulator: ${d.name} (${runtimeLabel(runtime)})`,
          description: 'A simulator holding installed apps and their data that you have not opened in a while.',
          regenNote: 'Erasing resets it to a fresh device: its apps and data go, the simulator stays.',
          displayPath: path.dirname(d.dataPath),
          sizeBytes,
          safety: 'caution',
          kind: 'command',
          command: { cmd: '/usr/bin/xcrun', args: ['simctl', 'erase', d.udid] },
          commandPreview: `xcrun simctl erase ${d.udid}`,
          meta: `last used ${Math.floor((Date.now() - lastUsed) / DAY_MS)}d ago`
        })
      }
    }
    return findings
  }
}

const dockerEntry: CatalogEntry = {
  label: 'Docker',
  async discover() {
    const rawPath = h(
      'Library',
      'Containers',
      'com.docker.docker',
      'Data',
      'vms',
      '0',
      'data',
      'Docker.raw'
    )
    let dfOut: string
    try {
      dfOut = await run('/usr/local/bin/docker', ['system', 'df', '--format', '{{json .}}'], 8000)
    } catch {
      try {
        dfOut = await run('docker', ['system', 'df', '--format', '{{json .}}'], 8000)
      } catch {
        if (await exists(rawPath)) {
          const onDisk = await sizeOf(rawPath)
          return [
            {
              id: 'docker-not-running',
              category: 'vms',
              name: 'Docker disk image (Docker not running)',
              description: `Docker.raw occupies ${(onDisk / 1e9).toFixed(0)} GB. Start Docker Desktop and rescan to see reclaimable build cache and images.`,
              regenNote: 'Informational — start Docker Desktop to act on this.',
              displayPath: rawPath,
              sizeBytes: onDisk,
              safety: 'report-only',
              kind: 'report'
            }
          ]
        }
        return []
      }
    }
    const findings: Finding[] = []
    for (const line of dfOut.trim().split('\n')) {
      let row: { Type: string; Reclaimable: string }
      try {
        row = JSON.parse(line)
      } catch {
        continue
      }
      const reclaimable = parseHumanSize(row.Reclaimable.split(' ')[0])
      if (row.Type === 'Build Cache' && reclaimable > 0) {
        findings.push({
          id: 'docker-build-cache',
          category: 'vms',
          name: 'Docker build cache',
          description: 'Intermediate image layers kept for faster rebuilds.',
          regenNote: 'Next docker build re-creates what it needs.',
          displayPath: 'docker builder prune',
          sizeBytes: reclaimable,
          safety: 'safe',
          kind: 'command',
          command: { cmd: 'docker', args: ['builder', 'prune', '-af'] },
          commandPreview: 'docker builder prune -af'
        })
      }
      if (row.Type === 'Images' && reclaimable > 0) {
        findings.push({
          id: 'docker-dangling-images',
          category: 'vms',
          name: 'Docker dangling images',
          description: 'Untagged image layers no container references.',
          regenNote: 'Re-pulled or rebuilt if ever needed again.',
          displayPath: 'docker image prune',
          sizeBytes: reclaimable,
          safety: 'safe',
          kind: 'command',
          command: { cmd: 'docker', args: ['image', 'prune', '-f'] },
          commandPreview: 'docker image prune -f'
        })
      }
    }
    if (await exists(rawPath)) {
      const onDisk = await sizeOf(rawPath)
      const contentEstimate = findings.reduce((s, f) => s + f.sizeBytes, 0)
      const slack = onDisk - contentEstimate
      if (slack > 20e9) {
        findings.push({
          id: 'docker-raw-slack',
          category: 'vms',
          name: 'Docker disk image slack',
          description: `Docker.raw occupies ${(onDisk / 1e9).toFixed(0)} GB on disk — much more than its content. The file never shrinks by itself.`,
          regenNote:
            'Report only: reduce the disk size in Docker Desktop → Settings → Resources (rebuilds the VM disk and removes all images/containers).',
          displayPath: rawPath,
          sizeBytes: slack,
          safety: 'report-only',
          kind: 'report'
        })
      }
    }
    return findings
  }
}

/** Names in ~/Library/Caches we either skip or annotate. */
const CACHE_SKIP_PREFIXES = ['com.apple.']
const CACHE_COVERED = new Set(['CocoaPods', 'Homebrew', 'pip'])
const UPDATER_PATTERN = /shipit|updater/i
const MIN_APP_CACHE_BYTES = 100 * 1024 * 1024
const MIN_UPDATER_BYTES = 10 * 1024 * 1024
const MAX_APP_CACHE_ROWS = 12

const appCachesEntry: CatalogEntry = {
  label: 'App caches',
  async discover() {
    const root = h('Library', 'Caches')
    const entries = (await fs.readdir(root, { withFileTypes: true })).filter(
      (d) =>
        d.isDirectory() &&
        !CACHE_SKIP_PREFIXES.some((p) => d.name.startsWith(p)) &&
        !CACHE_COVERED.has(d.name)
    )
    const sized: Array<{ name: string; dir: string; sizeBytes: number }> = []
    const queue = [...entries]
    const workers = Array.from({ length: 4 }, async () => {
      for (let e = queue.shift(); e; e = queue.shift()) {
        const dir = path.join(root, e.name)
        const sizeBytes = await sizeOf(dir)
        sized.push({ name: e.name, dir, sizeBytes })
      }
    })
    await Promise.all(workers)

    return sized
      .filter(
        (s) =>
          s.sizeBytes >= MIN_APP_CACHE_BYTES ||
          (UPDATER_PATTERN.test(s.name) && s.sizeBytes >= MIN_UPDATER_BYTES)
      )
      .sort((a, b) => b.sizeBytes - a.sizeBytes)
      .slice(0, MAX_APP_CACHE_ROWS)
      .map((s) => {
        const isUpdater = UPDATER_PATTERN.test(s.name)
        const isDocker = /docker/i.test(s.name)
        return {
          id: `app-cache:${s.name}`,
          category: 'app-caches' as Category,
          name: s.name,
          description: isUpdater
            ? 'Leftover staging files from an app auto-updater.'
            : 'Cache folder an app rebuilds as needed.',
          regenNote: isDocker
            ? 'Quit Docker Desktop before deleting this one.'
            : 'The app recreates its cache on next launch.',
          displayPath: s.dir,
          sizeBytes: s.sizeBytes,
          safety: (isDocker ? 'caution' : 'safe') as Safety,
          kind: 'dir' as ItemKind,
          deletePath: s.dir,
          meta: isUpdater ? 'updater leftover' : undefined
        }
      })
  }
}

const DORMANT_AFTER_DAYS = 60

interface AndroidBuild {
  dirs: string[]
  sizeBytes: number
  /** The part of sizeBytes inside node_modules, so that row does not count it twice. */
  nodeModulesBytes: number
}

type AndroidBuildOf = (root: string) => Promise<AndroidBuild>

/** Gradle and CMake output a React Native Android build leaves in the project and its packages. */
async function findAndroidBuild(root: string): Promise<AndroidBuild> {
  const nodeModules = path.join(root, 'node_modules')
  if (!(await exists(path.join(nodeModules, 'react-native')))) {
    return { dirs: [], sizeBytes: 0, nodeModulesBytes: 0 }
  }
  const packages = [root]
  for (const entry of await fs.readdir(nodeModules, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue
    const pkg = path.join(nodeModules, entry.name)
    if (!entry.name.startsWith('@')) {
      packages.push(pkg)
      continue
    }
    for (const scoped of await fs.readdir(pkg, { withFileTypes: true }).catch(() => [])) {
      if (scoped.isDirectory()) packages.push(path.join(pkg, scoped.name))
    }
  }
  const candidates = packages.flatMap((p) => [
    path.join(p, 'android', 'build'),
    path.join(p, 'android', '.cxx')
  ])
  candidates.push(path.join(root, 'android', 'app', 'build'), path.join(root, 'android', 'app', '.cxx'))
  const dirs: string[] = []
  for (const candidate of candidates) if (await isRealDir(candidate)) dirs.push(candidate)
  return {
    dirs,
    sizeBytes: await sizeOfAll(dirs),
    nodeModulesBytes: await sizeOfAll(dirs.filter((d) => d.startsWith(nodeModules + path.sep)))
  }
}

function androidBuildEntry(roots: () => Promise<string[]>, androidBuildOf: AndroidBuildOf): CatalogEntry {
  return {
    label: 'Android build output',
    async discover() {
      const findings: Finding[] = []
      for (const root of await roots()) {
        const build = await androidBuildOf(root)
        if (build.sizeBytes === 0) continue
        findings.push({
          id: `android-build:${root}`,
          category: 'projects',
          name: `${path.basename(root)}: Android build output`,
          description: 'Native build files Gradle and CMake leave in the android folder and in node_modules packages.',
          regenNote: 'Rebuilt by the next Android build, which takes longer.',
          displayPath: path.join(root, 'node_modules'),
          sizeBytes: build.sizeBytes,
          safety: 'safe',
          kind: 'dir',
          deletePaths: build.dirs,
          meta: `${build.dirs.length} folders`
        })
      }
      return findings.sort((a, b) => b.sizeBytes - a.sizeBytes)
    }
  }
}

function nodeModulesEntry(roots: () => Promise<string[]>, androidBuildOf: AndroidBuildOf): CatalogEntry {
  return {
    label: 'node_modules',
    async discover() {
      const findings: Finding[] = []
      for (const root of await roots()) {
        const nm = path.join(root, 'node_modules')
        if (!(await isRealDir(nm))) continue
        const { nodeModulesBytes: androidBytes } = await androidBuildOf(root)
        const sizeBytes = (await sizeOf(nm)) - androidBytes
        if (sizeBytes <= 0) continue
        let meta: string | undefined
        let dormant = false
        try {
          const out = await run('git', ['-C', root, 'log', '-1', '--format=%ct'], 5000)
          const ageDays = Math.floor((Date.now() / 1000 - parseInt(out.trim(), 10)) / 86_400)
          dormant = ageDays > DORMANT_AFTER_DAYS
          meta = `last commit ${ageDays}d ago`
        } catch {
          meta = 'not a git repo'
        }
        const name = path.basename(root)
        findings.push({
          id: `node-modules:${root}`,
          category: 'projects',
          name: `${name}/node_modules`,
          description:
            androidBytes > 0
              ? 'Installed dependencies for this repository. Its Android build output is listed separately.'
              : 'Installed dependencies for this repository.',
          regenNote: dormant
            ? 'Repo looks dormant — reinstall with npm/yarn install if you return to it.'
            : 'Active repo — you will need to reinstall before the next build.',
          displayPath: nm,
          sizeBytes,
          safety: 'caution',
          kind: 'dir',
          deletePath: nm,
          meta
        })
      }
      return findings.sort((a, b) => b.sizeBytes - a.sizeBytes)
    }
  }
}

/** Dev-only hook so end-to-end deletion can be exercised safely. */
function testDirEntry(dir: string): CatalogEntry {
  return {
    label: 'Test directory',
    async discover() {
      const sizeBytes = await sizeOf(dir)
      if (sizeBytes === 0) return []
      return [
        {
          id: 'test-dir',
          category: 'app-caches',
          name: 'Sweep test directory',
          description: 'Dev-only entry injected via SWEEP_TEST_DIR.',
          regenNote: 'Test data.',
          displayPath: dir,
          sizeBytes,
          safety: 'safe',
          kind: 'dir',
          deletePath: dir
        }
      ]
    }
  }
}

function once<T>(fn: () => Promise<T>): () => Promise<T> {
  let promise: Promise<T> | undefined
  return () => (promise ??= fn())
}

function memoByKey<T>(fn: (key: string) => Promise<T>): (key: string) => Promise<T> {
  const cache = new Map<string, Promise<T>>()
  return (key) => {
    let promise = cache.get(key)
    if (!promise) {
      promise = fn(key)
      cache.set(key, promise)
    }
    return promise
  }
}

export function buildCatalog(allowTestDir = false): CatalogEntry[] {
  const roots = once(discoverProjectRoots)
  const androidBuildOf = memoByKey(findAndroidBuild)
  const entries: CatalogEntry[] = [
    ...STATIC_DIRS.map(staticDirEntry),
    deviceSupportEntry,
    simulatorsEntry,
    dockerEntry,
    appCachesEntry,
    nodeModulesEntry(roots, androidBuildOf),
    androidBuildEntry(roots, androidBuildOf),
    worktreesEntry(roots),
    jobScratchEntry,
    transcriptsEntry
  ]
  const testDir = process.env.SWEEP_TEST_DIR
  if (testDir && allowTestDir) entries.push(testDirEntry(testDir))
  return entries
}
