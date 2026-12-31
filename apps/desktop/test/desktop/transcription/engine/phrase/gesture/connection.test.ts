import { describe, expect, it } from 'vitest'
import { transcribe } from '../../../../../../electron/renderer/transcription/engine/transcribe'
import { contour } from '../contour'

const ramp = (n: number) => Math.max(0, Math.min(1, n))

type Motion = 'turn' | 'step' | 'hold'
type Marks = 'none' | 'opening' | 'split' | 'breath'

// 一次发声持续经过字头。前后不同键，中间可以有回弯或真正的第三个音。
type Options = {
  at?: number
  split?: number
  release?: number
  variation?: { drift: number; fall: number; phase?: number }
  unvoiced?: boolean
}

function joined(motion: Motion, delta: number, from: number, marks: Marks, options: Options = {}) {
  const { at = 480, split = 120, release = 0.8, variation, unvoiced } = options
  const x = contour(
    55,
    (ms) => {
      const t = ms - (at - 200)
      const cross = ramp((t + 18) / 30)
      let y = Math.sin(Math.PI * ramp(t / 160))
      if (motion === 'step') y = 1 - ramp((t - 100) / 40)
      if (motion === 'hold')
        y = variation
          ? ramp(t / 40) - ramp((t - 110) / variation.fall)
          : ramp(t / 30) - ramp((t - 100) / 40)
      const drift = variation
        ? variation.drift * Math.sin(t * 0.012 * Math.PI + (variation.phase ?? 0))
        : 0
      return from * (1 - cross) + delta * y * cross + drift
    },
    200,
    1020,
  )
  for (const { frames } of [x.mix, x.vocal]) {
    const mark = (ms: number) => {
      const index = Math.round(ms / 20)
      frames.syllables[index * 3] = 0.88
      frames.changes[index] = 1
      frames.articulation[index] = 2
      return index
    }
    if (unvoiced) {
      frames.syllables.fill(0, 0, 3 * Math.round(at / 20))
      frames.pcm.fill(9000, 0, Math.ceil((at - 15) * 22.05))
    }
    if (marks !== 'none') mark(at)
    if (marks === 'split') {
      const i = mark(at + split)
      frames.syllables[3 * i - 2] = release
    }
    if (marks === 'breath') frames.pcm.fill(0, Math.ceil((at - 64) * 22.05), Math.ceil(at * 22.05))
  }
  return transcribe(x)
}

describe('连唱中进入回弯的路径', () => {
  it.each(['none', 'opening'] as const)('前一音连续转入字头，起声标记 %s', (marks) => {
    for (const from of [-4, 4])
      for (const delta of [-2, -1, 1, 2]) {
        const r = joined('turn', delta, from, marks)
        expect(r.notes.map((n) => n[2])).toEqual([55 + from, 55])
        expect(r.notes[0]![1]).toBe(r.notes[1]![0])
        expect(Math.abs(r.notes[1]![0] - 480)).toBeLessThanOrEqual(20)
        expect(r.decisions[1]!.landingMs).toBeGreaterThan(0)
      }
  })

  it.each(['hold', 'step'] as const)('中间的 %s 已经稳定，应保留三个键', (motion) => {
    for (const at of [480, 485, 490, 495]) {
      const r = joined(motion, 2, -4, 'none', { at })
      expect(r.notes.map((n) => n[2])).toEqual([51, 57, 55])
      expect(Math.abs(r.notes[2]![0] - at - 120)).toBeLessThanOrEqual(35)
    }
  })

  it('回弯中实际又换字，保留两次发音', () => {
    const r = joined('turn', 2, -4, 'split')
    expect(r.notes.map((n) => n[2])).toEqual([51, 57, 55])
    expect(r.decisions.every((n) => !n.landingMs)).toBe(true)
  })

  it.each([60, 80, 100])('两个独立起音相隔 %i 毫秒，较弱的收声也不能吞掉后一个字', (split) => {
    for (const delta of [-2, 2]) {
      const r = joined('turn', delta, -4, 'split', { split, release: 0.4 })
      expect(r.notes.map((n) => n[2])).toEqual([51, 55 + delta, 55])
      expect(r.decisions.every((n) => !n.landingMs)).toBe(true)
    }
  })

  it.each([
    { at: 495, delta: 1, drift: 0.15, fall: 40 },
    { at: 485, delta: 2, drift: 0.1, fall: 70 },
    { at: 487, delta: -2, drift: 0.18, fall: 40 },
    { at: 483, delta: 1, drift: 0.24, fall: 40, phase: Math.PI / 2 },
  ])('前一音轻微波动时也要保留站稳的短音 $at', ({ at, delta, ...variation }) => {
    const r = joined('hold', delta, -4, 'opening', { at, variation })
    expect(r.notes.map((n) => n[2])).toEqual([51, 55 + delta, 55])
  })

  it('前一段只有预测音高，没有歌唱，不能用来认定连唱', () => {
    const r = joined('turn', 2, -4, 'none', { unvoiced: true })
    expect(r.notes.slice(-2).map((n) => n[2])).toEqual([57, 55])
    expect(r.decisions.every((n) => !n.landingMs)).toBe(true)
  })

  it('两个字间有真实换气，不借前一个字跨越停顿', () => {
    const r = joined('turn', 2, -4, 'breath')
    expect(r.notes.map((n) => n[2])).toEqual([51, 55])
    expect(r.notes[1]![0] - r.notes[0]![1]).toBeGreaterThanOrEqual(50)
    expect(r.decisions[1]!.from).toBe('rest')
  })
})
