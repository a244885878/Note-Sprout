import type { EnhancementTask } from '../../../src/importer/enhance/enhanceCore'
import { runEnhancement as webReview } from '../../../src/importer/enhance/runEnhancement'
import { studio } from '../playback/audio'
import { reviewLength, type ReviewTask } from '../../host/review/reviewRequest'

let seq = 0

export async function inspect(
  mode: ReviewTask['mode'],
  pcm: Int16Array,
  notes: number[][],
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const api = studio()
  if (!api) throw new Error('请在桌面端复核。')
  const id = ++seq
  const cancel = () => api.cancelReview(id)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const request = { id, mode, pcm, notes: Int32Array.from(notes.flat()) }
    const output = await api.review(request)
    signal.throwIfAborted()
    if (output === null) throw new DOMException('已取消人声复核', 'AbortError')
    if (!(output instanceof Int32Array) || output.length !== reviewLength(request))
      throw new Error('复核结果长度不符')
    return output
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

// 仅接入已获准自动复核的谱。应用修改前仍要经过原有的范围检查和版本判断。
export async function runEnhancement(task: EnhancementTask, signal: AbortSignal) {
  signal.throwIfAborted()
  if (!studio() || !task.mode) return webReview(task, signal)
  try {
    const output = await inspect(task.mode, new Int16Array(task.pcm), task.notes, signal)
    return task.notes.map((_, i) => Array.from(output.subarray(i * 4, i * 4 + 4)))
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return webReview(task, signal)
  }
}
