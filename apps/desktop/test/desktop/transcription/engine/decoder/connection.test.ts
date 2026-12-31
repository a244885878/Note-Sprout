import { expect, it } from 'vitest'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { pair } from '../fixture'

it('换字间的导音暂时测不到键位，有音量和持续发声时保留连贯时值', () => {
  const input = pair(1500, [
    { at: 150, end: 650, key: 55 },
    { at: 650, end: 1050, key: 65 },
  ])
  for (const { frames: f } of [input.vocal, input.mix]) {
    f.swift.fill(0, 2 * Math.ceil(545 / 16), 2 * Math.ceil(650 / 16))
    f.world.fill(0, 109, 130)
    f.polyphony.fill(0, Math.round((545 * 22.05) / 256) * 88, Math.round((650 * 22.05) / 256) * 88)
  }
  const { notes } = transcribe(input)
  expect(notes.map((n) => n[2])).toEqual([55, 65])
  expect(notes[1]![0] - notes[0]![1]).toBeLessThanOrEqual(30)
  expect(Math.abs(notes[1]![0] - 650)).toBeLessThanOrEqual(20)
})
it('起音证据和能量同时消失的休止，即使短于 120 ms 也不能跨过去', () => {
  const input = pair(1200, [
    { at: 130, end: 460, key: 56 },
    { at: 550, end: 1050, key: 60 },
  ])
  const { notes } = transcribe(input)
  expect(notes).toHaveLength(2)
  expect(notes[1]![0] - notes[0]![1]).toBeGreaterThanOrEqual(55)
})
it('弱声处有持续波形，但长时间没有发声或音高证据时保留真换气', () => {
  const input = pair(1700, [
    { at: 150, end: 585, key: 67 },
    { at: 985, end: 1495, key: 60 },
  ])
  for (const { frames: f } of [input.mix, input.vocal])
    f.pcm.fill(1250, Math.ceil(590 * 22.05), Math.floor(980 * 22.05))
  const { notes } = transcribe(input)
  expect(notes).toHaveLength(2)
  expect(notes[1]![0] - notes[0]![1]).toBeGreaterThan(325)
})

// 基频模型在两处都报告一次换字和收声。只有波形不同，
// 一处为未清掉的底噪，一处仍可量到前一个音的连续周期。
function valley(key: number, offset: number, ms: number, voiced: boolean) {
  const at = 485 + offset
  const input = pair(987 + ms, [
    { at: 92, end: at, key },
    { at: at + ms, end: 843 + ms, key },
  ])
  for (const { frames } of [input.mix, input.vocal]) {
    let seed = 124825
    for (let i = Math.ceil(at * 22.05); i < Math.ceil((at + ms) * 22.05); i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const phase = 2 * Math.PI * (i / 22.05 - 92) * 0.001 * 440 * 2 ** ((key - 69) / 12)
      frames.pcm[i] = Math.round(1500 * (voiced ? Math.sin(phase) : seed / 2147483648 - 1))
    }
  }
  return input
}

it.each([44, 56, 69, 82])('键位 %i 的同音换字已收声，不用转接尾音盖住真实停顿', (key) => {
  for (const offset of [0, 7, 14])
    for (const ms of [70, 80, 90, 100]) {
      const { notes } = transcribe(valley(key, offset, ms, false))
      expect(notes.map((p) => p[2])).toEqual([key, key])
      expect(notes[1]![0] - notes[0]![1]).toBeGreaterThanOrEqual(ms - 50)
      expect(notes[0]![1]).toBeGreaterThanOrEqual(485 + offset - 10)
      expect(Math.abs(notes[1]![0] - 485 - offset - ms)).toBeLessThanOrEqual(15)
    }
})
it.each([35, 36, 44, 56, 69, 82])('键位 %i 的微弱持续周期保留转接，不因识别出换字而切断', (key) => {
  for (const offset of [0, 7, 14]) {
    const { notes, decisions } = transcribe(valley(key, offset, 70, true))
    expect(notes.map((p) => p[2])).toEqual([key, key])
    expect(notes[0]![1]).toBe(notes[1]![0])
    expect(decisions[0]!.transitionMs).toBeGreaterThan(0)
  }
})

it.each([44, 56, 69, 82])('键位 %i 只有分轨声部受噪声影响，原声与弱周期吻合时保留连唱', (key) => {
  const input = valley(key, 0, 90, true)
  const pcm = input.vocal.frames.pcm
  let seed = 124825
  for (let i = Math.ceil(485 * 22.05); i < Math.ceil(575 * 22.05); i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    pcm[i] = Math.round(pcm[i]! + 1650 * (seed / 2147483648 - 1))
  }
  const { notes } = transcribe(input)
  expect(notes.map((p) => p[2])).toEqual([key, key])
  expect(notes[0]![1]).toBe(notes[1]![0])
})
it('两个字之间只保留低频交流声，换气不被填满', () => {
  const input = valley(69, 0, 90, false)
  for (const { frames: f } of [input.vocal, input.mix]) {
    for (let i = Math.ceil(485 * 22.05); i < Math.ceil(575 * 22.05); i++) {
      f.pcm[i] = Math.round(1200 * Math.sin((2 * Math.PI * 50 * i) / 22050) + 0.2 * f.pcm[i]!)
    }
  }
  const { notes } = transcribe(input)
  expect(notes).toHaveLength(2)
  expect(notes[1]![0] - notes[0]![1]).toBeGreaterThanOrEqual(40)
})
