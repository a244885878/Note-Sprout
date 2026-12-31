import { encodeWave } from './wav'
import type { Mix, ExportResult } from '../model'

process.parentPort?.on('message', async ({ data }) => {
  const { root, path, mix } = data as { root: string; path: string; mix: Mix }
  let result: ExportResult
  try {
    const info = await encodeWave(root, path, mix, (n) => process.parentPort.postMessage(n))
    result = info ? { status: 'saved', info } : { status: 'silent' }
  } catch (error) {
    result = { status: (error as NodeJS.ErrnoException).code === 'ENOSPC' ? 'storage' : 'failed' }
  }
  process.parentPort.postMessage(result)
})
