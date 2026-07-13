import { app, BrowserWindow, ipcMain, shell, type WebFrameMain } from 'electron'
import path from 'node:path'
import { Scanner } from './core/scanner'

// Renderer runs fully sandboxed; all privileged work stays in this process.
app.enableSandbox()

const isDev = !!process.env.ELECTRON_RENDERER_URL

function isTrustedFrame(frame: WebFrameMain | null): boolean {
  if (!frame) return false
  if (isDev) return frame.url.startsWith(process.env.ELECTRON_RENDERER_URL!)
  return frame.url.startsWith('file://')
}

const scanner = new Scanner(!app.isPackaged)

function registerIpc(win: BrowserWindow): void {
  const guard = <T extends unknown[], R>(
    handler: (...args: T) => R
  ): ((event: Electron.IpcMainInvokeEvent, ...args: T) => R) => {
    return (event, ...args) => {
      if (!isTrustedFrame(event.senderFrame)) throw new Error('Untrusted sender')
      return handler(...args)
    }
  }

  ipcMain.handle(
    'scan:start',
    guard(() =>
      scanner.scan({
        onProgress: (p) => win.webContents.send('scan:progress', p),
        onItem: (item) => win.webContents.send('scan:item', item)
      })
    )
  )

  ipcMain.handle('item:delete', guard((id: string) => scanner.deleteItem(id)))

  ipcMain.handle(
    'item:reveal',
    guard((id: string) => {
      const p = scanner.pathFor(id)
      if (p) shell.showItemInFolder(p)
    })
  )

  ipcMain.handle('app:version', guard(() => app.getVersion()))
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1120,
    height: 740,
    minWidth: 880,
    minHeight: 560,
    show: false,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 20, y: 21 },
    vibrancy: 'sidebar',
    visualEffectState: 'active',
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false
    }
  })

  win.once('ready-to-show', () => win.show())

  // Never navigate away or open child windows — this app is fully offline.
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  if (isDev) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL!)
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
  return win
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.whenReady().then(() => {
    const win = createWindow()
    registerIpc(win)

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    app.quit()
  })
}
