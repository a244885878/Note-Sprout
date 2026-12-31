import { describe, expect, it } from 'vitest'
import {
  loudness,
  match,
  accompaniment,
  rate,
} from '../../../electron/renderer/compare/listening/levels'
import { isPreview } from '../../../electron/host/preview/previewRequest'
import { heldKey, plan, scoreRange } from '../../../electron/renderer/compare/listening/plan'
import { isPiano, profile } from '../../../electron/host/piano'
import { sprout } from '../../../src/library/catalog/catalog'
import { original } from '../../../src/piano/demo/demo'

function reference(seconds = 1, amplitude = 1) {
  const pcm = new Float32Array(2 * rate * seconds)
  for (let i = 0; i < pcm.length / 2; i++)
    pcm[i * 2] = amplitude * Math.sin((2 * Math.PI * 997 * i) / rate)
  return pcm
}

describe('桌面钢琴对照', () => {
  it('按 48 kHz 立体声的 997 Hz 单声道参考电平核对响度和静音门限', () => {
    const pcm = reference()
    expect(loudness(pcm)).toBeCloseTo(-3.01, 1)
    expect(loudness(reference(1, 0.1))).toBeCloseTo(-23.01, 1)
    expect(loudness(reference(2, 0.00001))).toBe(-Infinity)
    const silence = new Float32Array(6 * rate)
    silence.set(pcm)
    expect(loudness(silence)).toBeGreaterThan(-4.3)
    for (let i = 0; i < pcm.length; i += 2) pcm[i + 1] = -pcm[i]!
    expect(loudness(pcm)).toBeCloseTo(0, 1)
  })

  it('只校准两份琴声，保留同一份伴奏和公共峰值余量', () => {
    const a = reference(1, 0.4),
      b = reference(1, -0.04),
      band = reference(1, 0.91)
    const result = match(a, b, band)
    expect(result.trimDb).toBeCloseTo(20, 3)
    expect(loudness(a) - loudness(b)).toBeCloseTo(0, 3)
    expect(result.peak).toBeLessThanOrEqual(0.94)
    expect(result.peak).toBeGreaterThan(0.93)
    for (let i = 0; i < band.length; i += 79) {
      expect(Math.abs(a[i]! + band[i]!)).toBeLessThanOrEqual(0.941)
      expect(Math.abs(b[i]! + band[i]!)).toBeLessThanOrEqual(0.941)
      expect(a[i]! + b[i]!).toBeCloseTo(0, 5)
    }
    expect(() => match(reference(), new Float32Array(2 * rate))).toThrow()
    expect(() => match(reference(), reference(2))).toThrow()
    const bad = reference()
    bad[123] = NaN
    expect(() => match(reference(), bad)).toThrow()
  })

  it('伴奏从同一时刻取样，左、右声道独立，超出伴奏的尾部补零', () => {
    const data = new DataView(new ArrayBuffer(4 * 22051))
    data.setInt16(22050 * 4, 16384, true)
    data.setInt16(22050 * 4 + 2, -8192, true)
    const band = accompaniment(data, 1, 6)
    expect(band.length).toBe(12)
    expect(band[0]).toBeCloseTo(0.5 * 0.65)
    expect(band[1]).toBeCloseTo(-0.25 * 0.65)
    expect(band[8]).toBe(0)
  })

  it('拒绝越界、排序错误或伪造音色的请求，限制子进程输入', () => {
    const note = { tone: 'piano', midi: 60, at: 0.4, duration: 1, offset: 0, velocity: 70 }
    const job = { frames: rate, notes: [note] }
    expect(isPreview(job)).toBe(true)
    for (const piano of [null, 0, 'toString', '__proto__', 'web', ['tune']])
      expect(isPreview({ ...job, piano })).toBe(false)
    for (const frames of [0, 1.5, Infinity, 17 * rate])
      expect(isPreview({ ...job, frames })).toBe(false)
    for (const part of [
      { tone: '__proto__' },
      { midi: 400 },
      { at: 1 },
      { velocity: NaN },
      { offset: -1 },
      { duration: 0 },
    ])
      expect(isPreview({ ...job, notes: [{ ...note, ...part }] })).toBe(false)
    expect(isPreview({ ...job, notes: [note, { ...note, at: 0 }] })).toBe(false)
    expect(isPreview({ ...job, notes: Array(1025).fill(note) })).toBe(false)
  })
  it('隔离长音校正、衰减和原声，试键固定力度和时长', () => {
    expect(profile('original')).toBe(0)
    expect(profile('tune') & profile('decay')).toBe(0)
    expect(profile('sustain')).toBe(profile('tune') | profile('decay'))
    for (const midi of [45, 57, 69, 81]) {
      const { frames, events } = heldKey(midi)
      expect(events).toMatchObject([{ at: 0.25, midi, duration: 5, tone: 'normal' }])
      expect(frames).toBe(6 * rate)
      for (const piano of ['original', 'tune', 'decay', 'sustain']) {
        expect(isPiano(piano)).toBe(true)
        expect(isPreview({ frames, notes: events, piano })).toBe(true)
      }
    }
  })
})

it('对照截取对齐毫秒，预滚保留连续音，短谱保留尾音并缩短片段', () => {
  const score = {
    ...sprout,
    solo: {
      ...original,
      demo: [
        { start: 0.001, seconds: 0.8, velocity: 77, midi: 55 },
        { start: 1.501, seconds: 2, velocity: 52, midi: 60 },
        { start: 4.109, seconds: 1, velocity: 99, midi: 60 },
      ],
    },
  }
  expect(scoreRange(score)).toMatchObject({ initial: 0, duration: 6, limit: 0 })
  const all = plan(score, 0)
  expect(all.events.map((n) => Math.round(n.at * rate))).toEqual([48, 72048, 197232])
  expect(all.frames).toBe(rate * 6)
  const trimmed = plan(score, 4, 2)
  expect(trimmed.skip).toBe(rate * 2)
  expect(trimmed.events).toHaveLength(2)
  expect(trimmed.events[0]!.offset).toBeCloseTo(0.499)
  expect(trimmed.events[1]!.at).toBeCloseTo(2.109)
  expect(() => plan(score, 7, 2)).toThrow(/没有主奏/)
  expect(plan(sprout, 0).events.length).toBeGreaterThan(10)
})

it('踏板深度共用一份试音计划，保留同一键、力度和松键时刻', async () => {
  const { pedalKeys } = await import('../../../electron/renderer/compare/listening/plan')
  const { depths, subjects } = await import('../../../electron/renderer/compare/listening/subjects')
  const { events, frames, touches } = pedalKeys(69)
  expect(events.map((n) => [n.midi, n.duration])).toEqual(
    Array.from({ length: 3 }, () => [69, 0.4]),
  )
  expect(touches).toEqual([72, 72, 72])
  expect(subjects.filter((item) => item.label === '踏板深度')).toHaveLength(1)
  expect(depths.map((d) => profile(d.value))).toEqual([8, 16, 24])
  for (const { value } of depths)
    expect(isPreview({ frames, notes: events, piano: value })).toBe(true)
})

it('共鸣对照用同一琴键先单击再连击，保留停顿，最后一击减弱', async () => {
  const { resonanceKeys } = await import('../../../electron/renderer/compare/listening/plan')
  const { events, frames, touches } = resonanceKeys(60)
  expect(events.every((n) => n.midi === 60 && n.duration === 0.16)).toBe(true)
  expect(events.map((n) => n.at)).toEqual([0.2, 1.75, 2.04, 2.33, 4.1])
  expect(touches).toEqual([86, 86, 86, 86, 60])
  expect(profile('resonance')).toBe(32)
  expect(isPreview({ frames, notes: events, piano: 'resonance' })).toBe(true)
})
