import { expect, it } from 'vitest'
import { meter, rate, blockFrames } from '../../../electron/host/meter'
import { isWholeRequest, validBlock } from '../../../electron/host/whole/wholeRequest'
import { previewFields } from '../../../electron/host/preview/previewRequest'
import { wholeLevels } from '../../../electron/renderer/compare/playback/whole'
import {
  hasPiano,
  listeningShare,
  result,
  summarize,
} from '../../../electron/renderer/compare/listening/results'

it('连续测量保留两路滤波状态和不足一帧组的尾部，分块位置不会改变计量', () => {
  const frames = rate * 3 + 113
  const pcm = Float32Array.from({ length: frames * 2 }, (_, i) =>
    i < (21 * rate) / 10 ? 0 : i % 2 ? 0.17 * Math.sin(i / 59) : 0.2 * Math.sin(i / 31),
  )
  pcm[pcm.length - 1] = -0.5
  const a = meter(frames),
    b = meter(frames)
  a.append(pcm)
  for (let i = 0; i < pcm.length; i += 4034) b.append(pcm.subarray(i, i + 4034))
  expect(b.finish()).toEqual(a.finish())
  const { level, peak, activity } = b.finish()
  expect(Number.isFinite(level)).toBe(true)
  expect(peak).toBe(0.5)
  expect(activity.length).toBe(301)
  expect(activity[300]).toBe(128)
  expect(hasPiano(activity, 0, 1.05)).toBe(false)
  expect(hasPiano(activity, 1.05, 1.06)).toBe(true)
  expect(() => b.append(new Float32Array(2))).toThrow()
  const incomplete = meter(1)
  expect(() => incomplete.append(new Float32Array(1))).toThrow()
  expect(() => incomplete.finish()).toThrow()
  incomplete.append(new Float32Array([NaN, 0]))
  expect(() => incomplete.finish()).toThrow()
})

it('独奏与合奏共用一次整曲校准，最坏同相叠加仍有峰值余量', () => {
  const a = { level: -17, peak: 0.45, activity: new Uint8Array(1) }
  const b = { ...a, level: -23, peak: 0.4 }
  const { trimDb, gain, trim } = wholeLevels(a, b, 0.65)
  expect(trimDb).toBe(6)
  expect(trim).toBeCloseTo(10 ** 0.3)
  expect((b.peak * trim + 0.65) * gain).toBeCloseTo(0.94)
  expect(wholeLevels(b, a).gain).toBe(1)
  expect(() => wholeLevels(a, { ...b, level: -Infinity })).toThrow()
  expect(() => wholeLevels({ ...a, level: 0 }, { ...b, level: -41 })).toThrow()
})

it('只转发同谱演奏字段，拒绝错误时间线、换音、文件输入与越界块号', () => {
  const n = { midi: 60, tone: 'normal', at: 0, duration: 0.5, velocity: 85, offset: 0 }
  const m = { ...n, at: 0.5 }
  const r = {
    id: 1,
    frames: rate,
    reference: [n, m],
    candidate: [
      { ...n, duration: 0.518 },
      { ...m, velocity: 81, tail: 0.3 },
    ],
  }
  expect(isWholeRequest(r)).toBe(true)
  expect(isWholeRequest({ ...r, candidate: [n, m] })).toBe(false)
  for (const patch of [
    { midi: 61 },
    { at: 0.01 },
    { velocity: Infinity },
    { tone: 'gentle' },
    { offset: 0.5 },
    { duration: 0.59 },
    { recording: 0 },
    { tail: 2 },
  ]) {
    expect(isWholeRequest({ ...r, candidate: [{ ...n, ...patch }, r.candidate[1]] })).toBe(false)
  }
  const overlap = { ...n, at: 0.49 }
  expect(
    isWholeRequest({ ...r, reference: [n, overlap], candidate: [{ ...n, velocity: 70 }, overlap] }),
  ).toBe(false)
  for (const patch of [
    { frames: rate - 1 },
    { frames: rate * 364 },
    { id: -1 },
    { reference: [null, null] },
    { candidate: [] },
  ]) {
    expect(isWholeRequest({ ...r, ...patch })).toBe(false)
  }
  const extra = { ...n, tail: 0.4, localFile: 'ignored' }
  expect(previewFields(extra)).not.toHaveProperty('localFile')
  expect(previewFields(extra).tail).toBe(0.4)
  expect(validBlock(1, blockFrames + 1)).toBe(true)
  for (const i of [-1, 0.5, 1, NaN]) expect(validBlock(i, blockFrames)).toBe(false)
})

it('覆盖率只计完整有声区间，重放和静音不重复，整曲与短片单独汇总', () => {
  const a = new Uint8Array(100),
    b = new Uint8Array(100)
  a.fill(1, 28, 38)
  b.fill(1, 50, 70)
  const tracker = listeningShare(a, b)
  tracker.add(0, 0, 0.29)
  tracker.add(0, 0.29, 0.33)
  tracker.add(0, 0.29, 0.33)
  tracker.add(1, 0, 0.55)
  expect(tracker.read(false)).toEqual([50, 25])
  expect(tracker.read(true)).toEqual([0, 0])
  tracker.add(2, 0, 1)
  expect(tracker.read(true)).toEqual([100, 0])
  const clip = { piano: 'ensemble' as const, start: 0, duration: 1, values: { trimDb: 0 } }
  const vote = { pick: 1, reversed: true, ensemble: false, marks: {} }
  const whole = result({ ...vote, heardShare: tracker.read(false) }, clip, { song: 2 })
  expect(whole.heardShare).toEqual([50, 25])
  expect(whole.winner).toBe('reference')
  expect(summarize([whole, result(vote, clip, { song: 2 })]).map((g) => g.kind)).toEqual([
    '整曲模式',
    '曲谱',
  ])
  tracker.reset()
  expect(tracker.read(false)).toEqual([0, 0])
  expect(tracker.read(true)).toEqual([0, 0])
})
