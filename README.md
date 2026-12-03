# ⌁ Sweep

A tiny, fully-offline macOS app that finds the developer-machine space hogs — package manager caches, Xcode leftovers, VM disks, app caches, dormant `node_modules` — shows you exactly what each one is, and lets you reclaim them **one item at a time**.

No telemetry, no network access, no background daemons. It scans a curated catalog of known-safe locations in your home folder, explains what each item is and what it costs to regenerate, and deletes only what you explicitly confirm.

![Sweep screenshot](docs/screenshot.png)

## What it scans

| Category | Examples | Notes |
|---|---|---|
| Claude Code | Git worktrees whose changes are on `main`, leftover folders in `.claude/worktrees`, `node_modules` copies inside worktrees, background job scratch files, session transcripts | Worktrees go with `git worktree remove` and keep their branch. Worktrees with uncommitted or unmerged work, and transcripts, are report-only |
| Package caches | npm, Yarn (berry), CocoaPods, Gradle, Homebrew, pip, Prisma, Puppeteer | Regenerate on next install |
| Xcode & simulators | DerivedData, per-version iOS DeviceSupport, unavailable simulators, large simulators unused for 60 days | Old iOS versions flagged separately from the current one. Idle simulators are erased, not deleted |
| VMs & containers | Claude VM bundle, Docker build cache & dangling images, Docker disk-image slack | Docker disk slack is report-only (fixing it is destructive) |
| App caches | Large `~/Library/Caches` folders, auto-updater leftovers (ShipIt etc.), Claude desktop app cache | System (`com.apple.*`) caches are never touched |
| Project artifacts | `node_modules` per repo with last-commit age, React Native Android build output | Marked caution — you'll reinstall before the next build. Android build output is safe: the next build recreates it |

Projects are the folders in `~/Documents/GitHub` plus every folder Claude Code has worked in, read from `~/.claude.json` and the session transcripts in `~/.claude/projects`. A worktree counts as done when its branch has no commits beyond `origin/main`, when merging it would change nothing (squash merges count), or when every commit has an equal patch on `main`. Sweep checks against your last fetch and never contacts the network.

## Install

1. Download the latest `Sweep-x.y.z-mac-universal.dmg` from [Releases](../../releases) (works on Apple Silicon and Intel).
2. Open the DMG and drag **Sweep** to Applications.
3. **First launch**: Sweep is an unsigned open-source app, so macOS Gatekeeper will block the first open. Either:
   - Right-click the app → **Open** → **Open**, or
   - System Settings → Privacy & Security → **Open Anyway**, or
   - `xattr -d com.apple.quarantine /Applications/Sweep.app` in Terminal.

## Safety design

- **Curated catalog only** — Sweep never crawls your disk; it checks a fixed list of well-known cache locations.
- **Home directory only** — the delete path is validated to resolve inside `$HOME`, never a symlink, never a top-level folder. Everything else is refused. Worktrees outside `$HOME` are never offered.
- **The UI can't delete arbitrary paths** — the interface only references scan results by ID; paths and commands live in the main process.
- **Nothing is deleted without a confirmation dialog**, which shows the exact path (or the exact command, e.g. `docker builder prune -af`) before running it.
- **Permanent deletion** — items are caches by definition; they regenerate. The dialog tells you what regeneration costs first.

## Build from source

```bash
npm install
npm run dev        # run in development
npm run dist       # build Sweep.app + DMG into dist/
```

Requires Node 20.19+ and macOS. `npm test` runs the path-guard test suite.

## Releasing (maintainers)

Push a tag like `v0.2.0` — GitHub Actions builds the universal DMG/ZIP and attaches them to the release. To ship notarized builds instead of ad-hoc-signed ones, set `mac.notarize` in `electron-builder.yml` and add `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID` repo secrets.

## License

[MIT](LICENSE)
