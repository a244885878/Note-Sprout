import { contextBridge, ipcRenderer } from 'electron'
import type { Studio } from './bridge'

const native = process.argv.includes('--sprout-audio')
let anchor = 0,
  base = 0,
  last = 0
const listeners = new Set<(failed: boolean) => void>()
if (native) {
  // 只在初次启动同步取样。演奏时用音频帧计数定期校准，不逐键往返 IPC。
  base = ipcRenderer.sendSync('studio:time')
  anchor = performance.now()
  ipcRenderer.on('studio:clock', (_, frameTime: number) => {
    base = frameTime
    anchor = performance.now()
  })
}
ipcRenderer.on('studio:interrupt', (_, failed: boolean) => {
  for (const callback of [...listeners]) callback(failed)
})
const studio: Studio = {
  native,
  takes: {
    saveMix: (mix) => ipcRenderer.invoke('take:save-mix', mix),
    saveWave: (mix) => ipcRenderer.invoke('take:wave', mix),
    cancelWave: () => ipcRenderer.send('take:cancel-wave'),
    onProgress(callback) {
      const listener = (_event: Electron.IpcRendererEvent, value: number) => callback(value)
      ipcRenderer.on('take:progress', listener)
      return () => {
        ipcRenderer.removeListener('take:progress', listener)
      }
    },
    armMicrophone: () => ipcRenderer.invoke('take:arm-mic'),
    releaseMicrophone: () => ipcRenderer.send('take:release-mic'),
    lostInput: () => ipcRenderer.send('take:lost-input'),
    media: (block) => ipcRenderer.send('take:media', block),
    start: (input) => ipcRenderer.invoke('take:start', input),
    mark: (data) => ipcRenderer.send('take:mark', data),
    stop: () => ipcRenderer.invoke('take:stop'),
    list: () => ipcRenderer.invoke('take:list'),
    read: (id, index, alignment) => ipcRenderer.invoke('take:read', id, index, alignment),
    remove: (id) => ipcRenderer.invoke('take:remove', id),
    onEnd(callback) {
      const listener = (_event: Electron.IpcRendererEvent, data: Parameters<typeof callback>[0]) =>
        callback(data)
      ipcRenderer.on('take:ended', listener)
      return () => {
        ipcRenderer.removeListener('take:ended', listener)
      }
    },
  },
  send: (event) => ipcRenderer.send('studio:command', event),
  load: (pcm) => ipcRenderer.send('studio:pcm', pcm),
  startWhole: (request) => ipcRenderer.invoke('studio:whole-start', request),
  readWhole: (id, index) => ipcRenderer.invoke('studio:whole-read', id, index),
  cancelWhole: (id) => ipcRenderer.send('studio:whole-cancel', id),
  preview: (data) => ipcRenderer.invoke('studio:preview', data),
  phrasing: (beatUs, line) => ipcRenderer.invoke('studio:phrasing', beatUs, line),
  setPiano: (name) => ipcRenderer.invoke('studio:piano', name),
  updateBank: (event) => ipcRenderer.invoke('studio:samples', event),
  cancelPreview: () => ipcRenderer.send('studio:cancel-preview'),
  review: (input) => ipcRenderer.invoke('studio:review', input),
  cancelReview: (id) => ipcRenderer.send('studio:cancel-review', id),
  time: () => (last = Math.max(last, base + Math.min(0.1, (performance.now() - anchor) / 1000))),
  onInterrupt(callback) {
    listeners.add(callback)
    return () => {
      listeners.delete(callback)
    }
  },
}
contextBridge.exposeInMainWorld('noteSprout', studio)
