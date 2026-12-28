import type { EnhancementTask } from '../../src/importer/enhanceCore'
import { runEnhancement as webReview } from '../../src/importer/runEnhancement'
import { studio } from './audio'

let seq = 0

// 仅接入已获准自动复核的谱。应用修改前仍要经过原有的范围检查和版本判断。
export async function runEnhancement(task: EnhancementTask, signal: AbortSignal) {
  signal.throwIfAborted()
  const api = studio()
  if (!api || !task.mode) return webReview(task, signal)
  const id = ++seq
  const cancel = () => api.cancelReview(id)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const output = await api.review({
      id,
      mode: task.mode,
      pcm: new Int16Array(task.pcm),
      notes: Int32Array.from(task.notes.flat()),
    })
    signal.throwIfAborted()
    if (output === null) throw new DOMException('已取消人声复核', 'AbortError')
    if (!(output instanceof Int32Array) || output.length !== task.notes.length * 4)
      throw new Error('复核结果长度不符')
    return task.notes.map((_, i) => Array.from(output.subarray(i * 4, i * 4 + 4)))
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return webReview(task, signal)
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
