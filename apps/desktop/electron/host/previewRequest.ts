import type { Strike } from './bridge'
import { isPiano, type Piano } from './piano'

export type PreviewNote = Omit<Strike, 'id' | 'manual'>
export type Preview = { frames: number; notes: PreviewNote[]; piano?: Piano }
const valid = (n: unknown, min: number, max: number) =>
  typeof n === 'number' && n >= min && n <= max
const layers = new Set(['piano', 'gentle', 'normal', 'firm'])

// 每次只离线渲染一个短片段，含预滚与余音。进程间不接受文件路径或任意演奏命令。
export function isPreview(input: unknown): input is Preview {
  if (!input || typeof input !== 'object') return false
  const { frames, notes, piano } = input as Preview
  if (
    (piano !== undefined && !isPiano(piano)) ||
    !Number.isInteger(frames) ||
    !valid(frames, 1, 16 * 48000) ||
    !Array.isArray(notes) ||
    !notes.length ||
    notes.length > 1024
  )
    return false
  let previous = 0
  for (const n of notes) {
    if (
      !n ||
      !layers.has(n.tone) ||
      !Number.isInteger(n.midi) ||
      !valid(n.midi, 21, 108) ||
      !valid(n.at, previous, frames / 48000) ||
      Math.round(n.at * 48000) >= frames ||
      !valid(n.duration, 0.001, 3600) ||
      !valid(n.offset, 0, 3600) ||
      !valid(n.velocity, 0, 127)
    )
      return false
    previous = n.at
  }
  return true
}
