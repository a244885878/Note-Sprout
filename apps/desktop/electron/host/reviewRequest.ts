export const modes = { performance: 0, timing: 1, layers: 2, boundary: 3, pitch: 4 } as const
export type ReviewTask = {
  id: number
  pcm: Int16Array
  notes: Int32Array
  mode: keyof typeof modes
}

// 只接受完整视图，不把视图之外的文件内容、曲名和歌词交给子进程。
export function isReview(input: unknown): input is ReviewTask {
  if (!input || typeof input !== 'object') return false
  const { id, pcm, notes, mode } = input as ReviewTask
  if (
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    typeof mode !== 'string' ||
    !Object.hasOwn(modes, mode) ||
    !(pcm instanceof Int16Array) ||
    !pcm.length ||
    pcm.length > 360 * 22050 ||
    pcm.byteLength !== pcm.buffer.byteLength ||
    !(pcm.buffer instanceof ArrayBuffer) ||
    !(notes instanceof Int32Array) ||
    !notes.length ||
    notes.length % 4 ||
    notes.length > 8000 * 4 ||
    notes.byteLength !== notes.buffer.byteLength ||
    !(notes.buffer instanceof ArrayBuffer)
  )
    return false
  const until = Math.ceil((pcm.length * 1000) / 22050)
  let previous = 0
  for (let i = 0; i < notes.length; i += 4) {
    const start = notes[i]!,
      end = notes[i + 1]!,
      key = notes[i + 2]!,
      velocity = notes[i + 3]!
    if (
      start < previous ||
      end > until ||
      end - start < 30 ||
      key < 21 ||
      key > 108 ||
      velocity < 1 ||
      velocity > 127
    )
      return false
    previous = end
  }
  return true
}
