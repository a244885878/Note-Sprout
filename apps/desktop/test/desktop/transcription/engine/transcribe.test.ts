import { expect, it } from 'vitest'
import { readPhrasing } from '../../../../src/library/score/phrasing'
import { transcribe } from '../../../../electron/renderer/transcription/engine/transcribe'
import { pair, type Pulse } from './fixture'

const one = { at: 140, end: 740, key: 62 }
function decode(ms: number, lead: Pulse[], mix?: Pulse[]) {
  const x = pair(ms, lead, mix)
  const s = transcribe(x)
  expect(s.notes).toEqual(readPhrasing(s.notes, x.vocal.frames.pcm.length / 22050))
  expect(s.notes.length).toBe(s.decisions.length)
  for (const d of s.decisions) {
    expect(d.support).toBeGreaterThan(0)
    expect(d.support).toBeLessThanOrEqual(1)
  }
  return s
}
it('强伴奏或空白不能凭混音单独变成主旋律', () => {
  for (const mix of [[], [one]]) {
    expect(transcribe(pair(1000, [], mix))).toMatchObject({
      notes: [],
      decisions: [],
      verified: false,
    })
  }
})
it('没有任何旧草谱，周期性摇动仍保留同一次持续发声', () => {
  const r = decode(1000, [{ ...one, vibrato: 0.65 }])
  expect(r.notes.map((n) => n[2])).toEqual([62])
  expect(Math.abs(r.notes[0]![0] - one.at)).toBeLessThanOrEqual(30)
  expect(Math.abs(r.notes[0]![1] - one.end)).toBeLessThanOrEqual(30)
})
it('同一键有真实停顿和第二次发音时各落一次', () => {
  const r = decode(1130, [
    { ...one, end: 430 },
    { ...one, at: 510, end: 880 },
  ])
  expect(r.notes.map((n) => n[2])).toEqual([62, 62])
  expect(r.notes[1]![0] - r.notes[0]![1]).toBeGreaterThanOrEqual(40)
})
it('衔接紧凑的中间短音不能被前后同键吞掉', () => {
  const parts = [
    { ...one, end: 420 },
    { at: 420, end: 515, key: 67, word: false },
    { ...one, at: 515, word: false },
  ]
  const r = decode(980, parts)
  expect(r.notes.map((n) => n[2])).toEqual([62, 67, 62])
  expect(Math.abs(r.notes[1]![0] - 420)).toBeLessThanOrEqual(25)
  expect(r.notes[2]![0] - r.notes[1]![1]).toBeLessThanOrEqual(20)
})
it('短暂的八度冲突不应触发额外落键，能追溯两路支持', () => {
  const input = pair(1000, [one])
  input.vocal.frames.world.fill(7400, 74, 80)
  for (let i = 23; i <= 24; i++) input.vocal.frames.swift[i * 2] = 74
  const r = transcribe(input)
  expect(r.notes.map((n) => n[2])).toEqual([62])
  expect(r.decisions[0]).toMatchObject({ mix: true, vocal: true })
})
it('弱的分离基频可由混音支持，强而不同键的伴奏不能投票夺取主声', () => {
  const x = pair(970, [one])
  x.vocal.frames.swift.fill(0)
  x.vocal.frames.world.fill(0)
  const r = transcribe(x)
  expect(r.notes.map((n) => n[2])).toEqual([62])
  expect(r.decisions[0]?.mix).toBe(true)
  expect(decode(1050, [one], [{ ...one, key: 55, peak: 24500 }]).notes.map((n) => n[2])).toEqual([
    62,
  ])
})
it('支持短句跨越测量分窗，输出不会因为窗口位置重复或截断', () => {
  const boundary = 15000
  const a = decode(15690, [{ ...one, at: boundary - 290, end: boundary + 310 }])
  const b = decode(19690, [{ ...one, at: boundary - 290 + 4000, end: boundary + 310 + 4000 }])
  expect(a.notes).toHaveLength(1)
  expect(b.notes).toHaveLength(1)
  expect(Math.abs(b.notes[0]![0] - a.notes[0]![0] - 4000)).toBeLessThanOrEqual(20)
  expect(b.notes[0]![2]).toBe(a.notes[0]![2])
})
it('表面有音高但波形全静音时不能通过，允许中止', () => {
  const x = pair(1000, [one])
  x.vocal.frames.pcm.fill(0)
  expect(transcribe(x)).toMatchObject({ notes: [], verified: false })
  expect(() => transcribe(x, AbortSignal.abort(new Error('取消')))).toThrow('取消')
})
