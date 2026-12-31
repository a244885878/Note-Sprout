import { app, dialog, utilityProcess, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { publishWave } from './publishWave'
import { validMix, balance } from '../mix/mix'
import type { Recorder } from '../capture/recorder'
import type { Mix, ExportResult } from '../model'

function render(
  root: string,
  path: string,
  mix: Mix,
  signal: AbortSignal,
  progress: (percent: number) => void,
) {
  return new Promise<ExportResult>((resolve, reject) => {
    const child = utilityProcess.fork(join(__dirname, 'waveWorker.js'), [], {
      serviceName: '音芽分轨导出',
      stdio: 'ignore',
    })
    let response: ExportResult = { status: 'failed' }
    let ended = false
    const stop = () => {
      if (child.pid && !ended) child.kill()
    }
    const timer = setTimeout(stop, 15 * 60 * 1000)
    const cleanup = () => {
      ended = true
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
    }
    signal.addEventListener('abort', stop, { once: true })
    child.once('spawn', () => {
      if (signal.aborted) stop()
      else child.postMessage({ root, path, mix })
    })
    child.on('message', (data: ExportResult | number) => {
      if (typeof data === 'number') progress(data)
      else {
        response = data
        stop()
      }
    })
    child.once('exit', () => {
      cleanup()
      resolve(response)
    })
    child.once('error', (e) => {
      stop()
      cleanup()
      reject(e)
    })
  })
}
type Job = { controller: AbortController; task: Promise<ExportResult> }
let current: Job | undefined
export function exporting() {
  return !!current
}
export function cancelWave() {
  current?.controller.abort()
  return current?.task
}
export function saveWave(
  window: BrowserWindow,
  recorder: Recorder,
  value: Mix,
  background: boolean,
): Promise<ExportResult> {
  if (!validMix(value) || recorder.busy || current) return Promise.resolve({ status: 'failed' })
  const mix: Mix = { id: value.id, levels: Array.from(value.levels), alignment: value.alignment }
  const controller = new AbortController()
  const task = save(window, recorder, mix, background, controller.signal)
    .catch((error): ExportResult => ({
      status: controller.signal.aborted
        ? 'cancelled'
        : (error as NodeJS.ErrnoException).code === 'ENOSPC'
          ? 'storage'
          : 'failed',
    }))
    .finally(() => {
      current = undefined
    })
  current = { controller, task }
  return task
}

async function save(
  window: BrowserWindow,
  recorder: Recorder,
  mix: Mix,
  background: boolean,
  signal: AbortSignal,
): Promise<ExportResult> {
  const work = await recorder.archive.describe(mix.id)
  mix = { id: work.id, ...balance(work, mix) }
  const available = [work.lead, work.band, work.voice]
  if (!mix.levels.some((level, k) => level && available[k])) return { status: 'silent' }
  let output: string
  if (background) {
    const dir = join(app.getPath('userData'), 'WaveChecks')
    await mkdir(dir, { recursive: true, mode: 0o700 })
    output = join(dir, randomUUID() + '.wav')
  } else {
    if (signal.aborted || window.isDestroyed() || !window.isVisible())
      return { status: 'cancelled' }
    const stem = work.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 48)
    const choice = await dialog.showSaveDialog(window, {
      title: '导出混音',
      defaultPath: stem + ' · 混音.wav',
      filters: [{ name: '双声道 PCM 音频', extensions: ['wav'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    })
    if (choice.canceled || !choice.filePath) return { status: 'cancelled' }
    output = choice.filePath
    if (!/\.wav$/i.test(output)) return { status: 'failed' }
  }
  if (signal.aborted) return { status: 'cancelled' }
  return publishWave(output, signal, (temp) =>
    render(recorder.root, temp, mix, signal, (percent) => {
      if (!signal.aborted && !window.isDestroyed() && !window.webContents.isDestroyed())
        window.webContents.send('take:progress', percent)
    }),
  )
}
