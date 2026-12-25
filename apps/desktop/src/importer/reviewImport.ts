import { buildSong, type Definition } from './definition'
import { canEnhance, enhanceHere } from './native'

// 先保留可用的分轨结果。用户取消要结束整个导入，复核失败才退回普通谱。
export async function reviewImport(
  data: Definition,
  file: File,
  backing: Blob | undefined,
  signal: AbortSignal,
  onReview: () => void,
) {
  signal.throwIfAborted()
  const preview = (score: Definition) => buildSong({ ...score, author: score.author || '作者未知' })
  const original = { data, preview: preview(data) }
  if (!backing || !canEnhance(data)) return original
  onReview()
  try {
    const result = await enhanceHere(data, file, backing, signal)
    signal.throwIfAborted()
    return { data: result.data, preview: preview(result.data) }
  } catch {
    signal.throwIfAborted()
    return { ...original, fallback: true }
  }
}
