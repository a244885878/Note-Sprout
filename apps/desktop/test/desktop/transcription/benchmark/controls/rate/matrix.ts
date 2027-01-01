import { transcribe } from '../../../../../../electron/renderer/transcription/engine/transcribe.ts'
import type { Recording } from '../../../../../../electron/renderer/transcription/engine/input.ts'
import type { Note } from '../../alignment.ts'
import { checkPair, exchange, restore } from './transfer.ts'

// 先完成整首解码与时钟还原，再由外层读取参照，不能看答案选速度。
export function matrix(original: Recording, slow: Recording) {
  const ms = checkPair(original, slow)
  const transfer = exchange(original, slow, false)
  const cells = [
    ['paired', original, false],
    ['slower', slow, true],
    ['analysis', exchange(original, slow, true), false],
    ['search', transfer, true],
    ['roundtrip', exchange(original, transfer, true), false],
  ] as const
  const tracks: Record<string, Note[]> = {}
  const checks: Record<string, { verified: boolean; short: number; outside: number }> = {}
  for (const [name, input, scaled] of cells) {
    const result = transcribe(input)
    const notes = scaled
      ? restore(result.notes, ms)
      : result.notes.map(([a, b, k]): Note => [a, b, k])
    tracks[name] = notes
    checks[name] = {
      verified: result.verified,
      short: notes.filter(([a, b]) => b - a < 30).length,
      outside: notes.filter(([, , k]) => k < 21 || k > 108).length,
    }
  }
  return { tracks, checks }
}
