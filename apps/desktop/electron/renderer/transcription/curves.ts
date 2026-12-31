import { readExpression, type Expression } from '../../../src/library/expression'
import type { Phrasing } from '../../../src/library/phrasing'
import { contour } from '../../../src/transcribe/contour'
import { backingLevel } from '../../../src/transcribe/dynamics'
import { pianoAccents } from '../../../src/transcribe/pianoAccents'
import { measuredCurve } from '../../../src/importer/vocalTurns'
import type { Voice } from './frames'

// 音高和强弱按同一绝对时间重测。复用未改动的字，拆过或合过的音按
// 新时长采样，不能把上一音的尾巴复制成下一音的字头。
export function expressions(
  source: Phrasing,
  curves: unknown[],
  track: Phrasing,
  pcm: Int16Array,
  samples: DataView,
  voice: Voice,
) {
  const size = Math.floor((pcm.length * 8000) / 22050)
  const sung = new Float32Array(size),
    band = new Float32Array(size)
  let index = 0
  for (let i = 0; i < size; i++) {
    const end = Math.floor(((i + 1) * 22050) / 8000)
    const count = end - index
    let vocal = 0,
      backing = 0
    for (; index < end; index++) {
      vocal += pcm[index]!
      backing += samples.getInt16(index * 4, true) + samples.getInt16(index * 4 + 2, true)
    }
    sung[i] = vocal / count / 32768
    band[i] = backing / count / 65534
  }
  const pressure = backingLevel([band])
  const pitch = new Float32Array(Math.ceil(voice.duration / 10) + 2)
  const levels = pitch.map((_, i) => {
    const time = Math.min(2 * i, voice.pitch.length - 1)
    pitch[i] = voice.pitch[time]!
    return 10 ** (voice.level[time]! / 20)
  })
  const old = new Map(source.map(([a, b, k], i) => [a, { b, k, curve: curves[i] }]))
  const notes = track.map(([a, b, midi, velocity]) => ({
    start: a / 1000,
    end: b / 1000,
    midi,
    velocity,
  }))
  const result = track.map(([a, b, key]): Expression => {
    const at = old.get(a)
    if (at && at.b === b && at.k === key) {
      const original = readExpression(at.curve, b - a)
      if (measuredCurve(original)) {
        const copy = { ...original }
        delete copy.pianoAccentDb
        delete copy.pianoDipDb
        return copy
      }
    }
    const start = Math.round(a / 10),
      end = start + Math.ceil((b - a) / 10)
    let energy = 0
    for (let i = start; i < end; i++) energy += levels[i]! ** 2
    const curve = contour(
      { start: start / 100, end: end / 100, midi: key },
      pitch,
      levels,
      Math.sqrt(energy / (end - start)),
      sung,
    )
    return { ...curve, backingDb: pressure(a / 1000) }
  })
  pianoAccents(notes, result, sung)
  return result
}
