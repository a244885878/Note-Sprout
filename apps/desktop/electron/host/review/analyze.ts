import { createRequire } from 'node:module'
import { isReview, modes } from './reviewRequest'

// 仅在一次性的分析进程内加载，不占用实时设备回调，也不保留人声缓存。
process.parentPort?.once('message', ({ data }) => {
  try {
    if (!isReview(data)) throw new Error()
    const addon = createRequire(__filename)('../audio.node') as {
      review: (pcm: Int16Array, notes: Int32Array, mode: number) => Int32Array
    }
    process.parentPort.postMessage(addon.review(data.pcm, data.notes, modes[data.mode]))
  } catch {
    process.parentPort.postMessage(null)
  }
})
