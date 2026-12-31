import { it, expect } from 'vitest'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { pair } from '../fixture'

// 双路都有周期信号，但字头很弱。相邻元音之间保留低电平的背景信号，
// 不依靠纯零样本或特别强的起音提示来切开重复的键。
function spoken(
  length: number,
  key: number,
  offset: number,
  spacing: number,
  same: boolean,
  padding = 200,
) {
  const parts = Array.from({ length: 6 }, (_, i) => {
    const at = 165 + offset + i * spacing
    return { key: same || i % 2 === 0 ? key : key + 3, at, end: at + length, quality: 0.61 }
  })
  const input = pair(parts.at(-1)!.end + padding, parts)
  for (const { frames: f } of [input.vocal, input.mix]) {
    for (let j = f.polyphony.length / 2; j < f.polyphony.length; j++) {
      if (f.polyphony[j]) f.polyphony[j] = 173
    }
    for (let j = 0; j < f.syllables.length; j += 3) {
      if (f.syllables[j]) f.syllables[j] = 0.115
      if (f.syllables[j + 1]) f.syllables[j + 1] = 0.115
      if (f.syllables[j + 2]) f.syllables[j + 2] = 0.57
    }
    for (let j = 0; j < f.pcm.length; j++) {
      if (!f.pcm[j]) f.pcm[j] = ((j * 4817) % 483) - 241
    }
  }
  return { input, parts }
}

it.each([44, 58, 70, 79])('键位 %i 的快字在相同音高和换音时均按独立声核保留', (key) => {
  for (const spacing of [132, 171, 193])
    for (const same of [true, false])
      for (const offset of [0, 7, 14]) {
        const { input, parts } = spoken(62, key, offset, spacing, same)
        const { notes, decisions } = transcribe(input)
        expect(notes.map((n) => n[2])).toEqual(parts.map((q) => q.key))
        for (const [i, [a, b]] of notes.entries()) {
          expect(Math.abs(parts[i]!.at - a)).toBeLessThanOrEqual(15)
          expect(Math.abs(parts[i]!.end - b)).toBeLessThanOrEqual(15)
          expect(decisions[i]!.burstMs).toBeGreaterThanOrEqual(30)
        }
      }
})

it.each([23, 32, 35, 38])('每次只有 %i 毫秒的短促冲击，连成一串也不能获得快句支持', (length) => {
  for (const key of [44, 58, 70, 79, 85])
    for (const same of [false, true])
      for (const offset of [0, 7, 14, 17]) {
        const { input } = spoken(length, key, offset, 146, same)
        expect(transcribe(input).notes).toEqual([])
      }
})

it('只有起音预测，实测声带周期不支持该键时不奖励', () => {
  const { input } = spoken(62, 58, 4, 146, false)
  for (const { frames: f } of [input.vocal, input.mix]) {
    let state = 915
    for (let j = 0; j < f.pcm.length; j++) {
      state = (state * 16807) % 2147483647
      if (Math.abs(f.pcm[j]!) > 241) f.pcm[j] = Math.round((state / 2147483647 - 0.5) * 24000)
    }
  }
  expect(transcribe(input).notes).toEqual([])
})

it.each([-18, -5, 0, 5, 17])('相差 %i 个采样点的低幅混音副本不算独立短字', (offset) => {
  for (const ms of [45, 62]) {
    const { input } = spoken(ms, 70, 7, 146, true)
    const v = input.vocal.frames.pcm,
      m = input.mix.frames.pcm
    for (let j = 0; j < v.length; j++) v[j] = Math.round((m[j - offset] ?? 0) * 0.19)
    const { decisions } = transcribe(input)
    expect(decisions.every((d) => d.burstMs === 0)).toBe(true)
  }
})

it('背景声很响仍保留有独立周期的弱声', () => {
  const { input, parts } = spoken(62, 58, 7, 146, true)
  const v = input.vocal.frames.pcm,
    m = input.mix.frames.pcm
  for (let i = 0; i < v.length; i++) {
    v[i] = Math.round(v[i]! * 0.2)
    m[i] = Math.round(v[i]! + 12500 * Math.sin((2 * Math.PI * i * 143) / 22050))
  }
  const { decisions, notes } = transcribe(input)
  expect(notes.map((n) => n[2])).toEqual(parts.map((p) => p.key))
  expect(decisions.some((d) => d.burstMs > 0)).toBe(true)
})

function withLoudEnding(key: number, sung: boolean) {
  const { input, parts } = spoken(62, key, 7, 146, true)
  const sample = pair(2400, [{ key: 62, at: 1200, end: 2200 }])
  for (const lane of ['mix', 'vocal'] as const) {
    const source = input[lane].frames,
      dest = sample[lane].frames
    dest.world.set(source.world)
    dest.swift.set(source.swift)
    const half = source.polyphony.length / 2
    dest.polyphony.set(source.polyphony.subarray(0, half))
    dest.polyphony.set(source.polyphony.subarray(half), dest.polyphony.length / 2)
    if (sung) {
      dest.pcm.set(source.pcm.map((x) => Math.round((x * 1400) / 12000)))
      dest.syllables.set(source.syllables)
      dest.changes.set(source.changes)
      dest.articulation.set(source.articulation)
    } else {
      dest.pcm.set(source.pcm)
      for (let i = 0; i < source.syllables.length; i += 3)
        if (source.syllables[i]) dest.syllables[i] = 0.9
    }
  }
  return { parts, result: transcribe(sample) }
}

it('只有起音和周期、没有发声证据的伴奏不能借后面的真唱获得支持', () => {
  const { result } = withLoudEnding(58, false)
  expect(result.verified).toBe(true)
  expect(result.notes.map((n) => n[2])).toEqual([62])
})

it.each([44, 58, 70])('远处的响亮长音不压掉键位 %i 的整句轻声短字', (key) => {
  const { parts, result } = withLoudEnding(key, true)
  expect(result.notes.map((n) => n[2])).toEqual([...parts.map((p) => p.key), 62])
  expect(result.notes.slice(0, -1).every((n) => n[3]! < result.notes.at(-1)![3]!)).toBe(true)
})

it('文件停在不足一格的音尾，声核支持只计实际发声毫秒', () => {
  const { input } = spoken(62, 58, 7, 146, true, 0)
  const { notes, decisions } = transcribe(input)
  const [start, end] = notes.at(-1)!
  expect(end).toBe(964)
  expect(decisions.at(-1)!.burstMs).toBe(end - start)
})

it('同一组证据重复定谱没有累加，原始缓冲不变', () => {
  const { input } = spoken(62, 58, 11, 148, false)
  const source = structuredClone(input)
  const a = transcribe(input)
  expect(a.notes).toHaveLength(6)
  expect(transcribe(input)).toEqual(a)
  expect(input.vocal.frames.pcm).toEqual(source.vocal.frames.pcm)
  expect(input.mix.frames.pcm).toEqual(source.mix.frames.pcm)
})
