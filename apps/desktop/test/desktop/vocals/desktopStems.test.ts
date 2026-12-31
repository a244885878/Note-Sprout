import { expect, it } from 'vitest'
import { alignStems, stemClip } from '../../../electron/renderer/vocals/audio/stems'
import { loudness, rate } from '../../../electron/renderer/compare/listening/levels'
const hz = 22050
function signal(seconds: number, amplitude = 2800) {
  return Int16Array.from({ length: Math.round(hz * seconds) }, (_, i) =>
    Math.round(Math.sin((2 * Math.PI * 440 * i) / hz) * amplitude),
  )
}

it('拒绝同一轨、长短差超过 50 毫秒、半个声道及空轨', () => {
  const a = signal(2)
  expect(() => alignStems('voice', a, a.slice())).toThrow(/采样相同/)
  expect(() => alignStems('voice', a, signal(2.051))).toThrow(/50 毫秒/)
  expect(() => alignStems('band', a, a.subarray(1))).toThrow(/声道/)
  expect(() => alignStems('voice', new Int16Array(), new Int16Array())).toThrow(/半秒/)
  expect(alignStems('voice', a, signal(1.951, 80)).seconds).toBeCloseTo(1.951)
})
it('响度一致时不把纯增益变化当成另一版，静音段可以换起点', () => {
  const a = signal(3)
  const b = a.map((v) => v * 2)
  expect(() => stemClip(alignStems('voice', a, b), 0)).toThrow(/几乎相同/)
  b.fill(0, hz)
  const pair = alignStems('voice', a, b)
  expect(() => stemClip(pair, 1)).toThrow(/静音/)
  expect(() => stemClip(pair, 2.7)).toThrow(/半秒/)
  expect(() => stemClip(pair, NaN)).toThrow()
})
it('同一个起点截取两套立体声，保留左右方向并匹配响度，不修改输入', () => {
  const raw = signal(14)
  const a = new Int16Array(raw.length * 2 + 2).subarray(2)
  const b = new Int16Array(raw.length * 2)
  raw.forEach((v, i) => {
    a[2 * i] = v
    b[2 * i + 1] = v * 2
  })
  const pair = alignStems('band', a, b)
  const { reference, candidate, values, duration } = stemClip(pair, 1)
  expect(duration).toBe(12)
  expect(reference.length).toBe(rate * 24)
  expect(reference[50]).not.toBe(0)
  expect(reference[51]).toBe(0)
  expect(candidate[50]).toBe(0)
  expect(candidate[51]).toBeCloseTo(reference[50]!, 5)
  expect(values.trimDb).toBeCloseTo(-6.02, 1)
  expect(loudness(reference)).toBeCloseTo(loudness(candidate), 4)
  expect(b[201]).toBe(2 * a[200]!)
  expect(stemClip(pair, 13).duration).toBe(1)
})
it('只用两轨重合片段，起点以秒计算，保留峰值余量', () => {
  const a = signal(4, 31000)
  const b = signal(4.04, 1000)
  b[hz] = 32767
  const { reference, candidate, values, duration } = stemClip(alignStems('voice', a, b), 1)
  expect(duration).toBe(3)
  expect(reference[0]).toBe(0)
  expect(candidate[0]).toBeCloseTo(0.94)
  expect(values.peak).toBeLessThanOrEqual(0.94)
  expect(loudness(reference)).toBeCloseTo(loudness(candidate), 3)
})
