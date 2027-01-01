import { transcribe } from '../../../../../../electron/renderer/transcription/engine/transcribe.ts'
import type { Recording } from '../../../../../../electron/renderer/transcription/engine/input.ts'
import type { Note } from '../../alignment.ts'
import { checkPair, exchange, restore } from './transfer.ts'

// 每次只从另一个时钟引入一类测量，保持原速波形与其他通道不动。
export function isolate(original: Recording, moved: Recording) {
  function swap(family: 'swift' | 'world' | 'polyphony' | 'syllables'): Recording {
    const frames = (name: 'mix' | 'vocal') => {
      const base = original[name].frames
      const f = moved[name].frames
      if (family === 'syllables')
        return { ...base, syllables: f.syllables, changes: f.changes, articulation: f.articulation }
      return { ...base, [family]: f[family] }
    }
    return {
      mix: { ...original.mix, frames: frames('mix') },
      vocal: { ...original.vocal, frames: frames('vocal') },
    }
  }
  return {
    swiftRate: swap('swift'),
    worldRate: swap('world'),
    polyRate: swap('polyphony'),
    wordRate: swap('syllables'),
  }
}

// 先完成整首解码与时钟还原，再由外层读取参照，不能看答案选速度。
export function matrix(original: Recording, slow: Recording, singleSources = false) {
  const ms = checkPair(original, slow)
  const transfer = exchange(original, slow, false)
  const moved = exchange(original, slow, true)
  const cells: [string, Recording, boolean][] = [
    ['paired', original, false],
    ['slower', slow, true],
    ['analysis', moved, false],
    ['search', transfer, true],
    ['roundtrip', exchange(original, transfer, true), false],
  ]
  if (singleSources) {
    for (const [name, input] of Object.entries(isolate(original, moved)))
      cells.push([name, input, false])
  }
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
