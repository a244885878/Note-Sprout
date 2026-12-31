import { expect, it } from 'vitest'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { pair } from '../fixture'

function approach(delta: number, second = false) {
  const anchor = 62,
    low = anchor + delta
  const x = pair(1200, [
    { at: 220, end: 330, key: low },
    { at: 330, end: 890, key: anchor, word: second },
  ])
  for (const { frames: f } of [x.vocal, x.mix]) {
    const contour = (t: number) => anchor + delta * (1 - Math.min(1, Math.max(0, (t - 269) / 105)))
    for (let i = 44; i < 80; i++) f.world[i] = Math.round(100 * contour(i * 5))
    for (let i = 14; i < 25; i++) f.swift[2 * i] = contour(16 * i)
    // 连续元音上不提供额外的换字信号。
    if (!second) f.syllables[3 * 16 + 1] = f.syllables[3 * 17 + 1] = 0.02
  }
  return x
}

it.each([-2, 2])('一次发音滑向稳定落点时不把途中 %i 个半音的偏差拆成第二次落键', (delta) => {
  const r = transcribe(approach(delta))
  expect(r.notes.map((n) => n[2])).toEqual([62])
  expect(Math.abs(r.notes[0]![0] - 220)).toBeLessThanOrEqual(25)
})
it('轨迹很接近，但落点有明确换字及键位起音时保留两次触发', () => {
  const r = transcribe(approach(-2, true))
  expect(r.notes.map((n) => n[2])).toEqual([60, 62])
})
it('没有换字的两个稳定音级，中间是突然换音时保留短音', () => {
  const r = transcribe(
    pair(1080, [
      { at: 220, end: 345, key: 60 },
      { at: 345, end: 890, key: 62, word: false },
    ]),
  )
  expect(r.notes.map((n) => n[2])).toEqual([60, 62])
})
