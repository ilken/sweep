import { contextBridge, ipcRenderer } from 'electron'
import type { DeleteResult, ScanItem, ScanProgress, ScanSummary, SweepApi } from '../common/types'

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: Electron.IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: SweepApi = {
  scan: (): Promise<ScanSummary> => ipcRenderer.invoke('scan:start'),
  deleteItem: (id: string): Promise<DeleteResult> => ipcRenderer.invoke('item:delete', id),
  reveal: (id: string): Promise<void> => ipcRenderer.invoke('item:reveal', id),
  onScanProgress: (cb: (p: ScanProgress) => void) => subscribe('scan:progress', cb),
  onScanItem: (cb: (item: ScanItem) => void) => subscribe('scan:item', cb),
  getVersion: (): Promise<string> => ipcRenderer.invoke('app:version')
}

contextBridge.exposeInMainWorld('sweep', api)
