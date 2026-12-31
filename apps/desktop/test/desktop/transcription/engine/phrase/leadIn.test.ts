import { describe, it, expect } from 'vitest'
import { pair } from '../fixture'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'

// 模拟两路在辅音上尚未给出稳定基频，字头与发声时钟已经可见。
function aspirated(
  ms: number,
  mode: 'voice' | 'air' | 'quiet' | 'lost' | 'second' = 'voice',
  key = 62,
) {
  const at = 200,
    start = at + ms
  const q = pair(900, [{ at, end: 620, key }])
  for (const { frames: f } of [q.mix, q.vocal]) {
    for (let i = at / 5; i * 5 < start; i++) f.world[i] = 0
    for (let i = Math.ceil(at / 16); i * 16 < start; i++) {
      f.swift[i * 2] = 0
      f.swift[i * 2 + 1] = 0
    }
    if (mode === 'quiet') f.pcm.fill(0, Math.round(at * 22.05), Math.round(start * 22.05))
    const edge = Math.ceil((start * 22.05) / 256)
    f.polyphony.fill(0, 0, edge * 88)
    for (let i = at / 20; i * 20 < start; i++) {
      if (i === at / 20) f.syllables[3 * i + 2] = 0.46
      if (mode === 'air') f.syllables[3 * i + 2] = 0.04
      if (mode === 'lost') f.syllables[3 * i] = 0
      if (mode === 'second' && i * 20 >= at + 50) f.syllables[3 * i] = 0.9
    }
  }
  return q
}

describe('声乐起字与音高稳定的时间差', () => {
  it.each([45, 60, 80, 90, 110])('前 %i ms 尚未唱稳，字头仍归入随后持续的元音', (ms) => {
    const { notes, decisions } = transcribe(aspirated(ms))
    expect(notes.map((n) => n[2])).toEqual([62])
    expect(Math.abs(notes[0]![0] - 200)).toBeLessThanOrEqual(10)
    expect(decisions[0]!.leadInMs).toBeGreaterThanOrEqual(ms - 15)
    expect(notes[0]![1]).toBeGreaterThanOrEqual(610)
  })
  it.each(['air', 'lost', 'quiet', 'second'] as const)(
    '不从无发声、缺起音或另一次起音借取时间 %s',
    (mode) => {
      const { notes, decisions } = transcribe(aspirated(90, mode))
      expect(notes[0]![0]).toBeGreaterThanOrEqual(270)
      expect(decisions[0]!.leadInMs).toBe(0)
    },
  )
  it('起声峰位于静音段且当前两路都没有起音时，保留实测落点', () => {
    const q = aspirated(90, 'lost')
    for (const { frames: f } of [q.mix, q.vocal]) f.syllables[27] = 0.97
    const { notes, decisions } = transcribe(q)
    expect(notes[0]![0]).toBeGreaterThanOrEqual(270)
    expect(decisions[0]!.leadInMs).toBe(0)
  })
  it('实际已有独立发音的短音仍保留，后续落点不能把它占用', () => {
    const { notes } = transcribe(
      pair(970, [
        { at: 200, end: 302, key: 58 },
        { at: 315, end: 670, key: 62 },
      ]),
    )
    expect(notes.map((n) => n[2])).toEqual([58, 62])
    expect(notes[1]![0]).toBeGreaterThanOrEqual(290)
  })
  it('短字还没唱稳就停下时不能跨过静音寻找落点', () => {
    const input = aspirated(90)
    for (const f of [input.vocal.frames, input.mix.frames])
      f.pcm.fill(0, Math.round(250 * 22.05), Math.round(310 * 22.05))
    const { notes, decisions } = transcribe(input)
    expect(notes[0]![0]).toBeGreaterThanOrEqual(290)
    expect(decisions.every((d) => d.leadInMs === 0)).toBe(true)
  })
  it.each([58, 61])('分轨偶尔恢复观测时也不能覆盖先唱稳的短音 %i', (key) => {
    const input = pair(900, [
      { at: 200, end: 280, key },
      { at: 280, end: 620, key: 62, word: false },
    ])
    for (const { frames: f } of [input.vocal, input.mix]) {
      f.syllables[32] = 0.46
      f.syllables[43] = 0
    }
    const { world, swift } = input.vocal.frames
    swift.fill(0, 0, 36)
    world.fill(0, 0, 56)
    for (const i of [42, 48, 54]) world.fill(100 * key, i, i + 2)
    const { notes, decisions } = transcribe(input)
    expect(notes.map((n) => n[2])).toEqual([key, 62])
    expect(decisions[1]!.leadInMs).toBe(0)
  })
  it.each([58, 61])('分轨基频缺失，混音和复音观测一致的短音 %i 仍应保留', (key) => {
    const input = pair(900, [
      { at: 200, end: 300, key },
      { at: 300, end: 620, key: 62, word: false },
    ])
    for (const { frames: f } of [input.vocal, input.mix]) {
      f.syllables[32] = 0.46
      f.syllables[46] = 0
    }
    input.vocal.frames.swift.fill(0, 0, 38)
    input.vocal.frames.world.fill(0, 0, 60)
    const { notes, decisions } = transcribe(input)
    expect(notes.map((n) => n[2])).toEqual([key, 62])
    expect(decisions[1]!.leadInMs).toBe(0)
  })
})
