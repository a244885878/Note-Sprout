import { describe, expect, it } from 'vitest'
import { gather } from '../../../../../electron/renderer/transcription/engine/evidence/blend'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { contour } from './contour'

const jump = (t: number) => t >= 210 && t < 420
function clash(
  key: number,
  step: number,
  mode: 'harmonic' | 'changed' | 'mix' | 'vocal' | 'flat',
  gain = 1.05,
) {
  const q = contour(key, (t) => (jump(t) ? step : 0))
  const steady = contour(key, () => 0),
    other = contour(key + step, () => 0)
  for (const lane of ['vocal', 'mix'] as const) {
    const buf = q[lane].frames.pcm,
      a = steady[lane].frames.pcm,
      b = other[lane].frames.pcm
    for (let i = 0; i < buf.length; i++) {
      if (mode === 'changed') buf[i] = Math.round(buf[i]! + gain * a[i]!)
      if (mode === 'flat' || mode === lane) buf[i] = a[i]!
      if (mode === 'harmonic')
        buf[i] = Math.round(a[i]! + (jump(i / 22.05 - 200) ? gain * b[i]! : 0))
    }
  }
  return q
}
describe('持续主声被短暂遮挡', () => {
  it('声部保持只影响整句竞争，不能把原本薄弱的固定键证据算成满分', () => {
    const { notes, decisions } = transcribe(clash(60, 4, 'flat'))
    expect(notes).toHaveLength(1)
    expect(decisions[0]!.sustainedMs).toBeGreaterThan(150)
    expect(decisions[0]!.support).toBe(decisions[0]!.fixedSupport)
    expect(decisions[0]!.support).toBeLessThan(0.8)
  })
  it('出现明确的新发音时不干预', () => {
    const q = clash(60, 4, 'flat')
    q.vocal.frames.syllables[25 * 3] = 0.9
    expect(gather(q, 1100).sustained.some(Boolean)).toBe(false)
  })
  it('两个同时持续的声部嵌套争夺时，不能把主唱调换成另一个', () => {
    const q = contour(60, (t) => (t < 155 || t >= 545 ? 0 : t < 300 || t >= 400 ? 4 : 7))
    const a = contour(60, () => 0),
      b = contour(64, () => 0)
    for (const lane of ['vocal', 'mix'] as const) {
      const buf = q[lane].frames.pcm
      for (let i = 0; i < buf.length; i++) buf[i] = a[lane].frames.pcm[i]! + b[lane].frames.pcm[i]!
    }
    expect(gather(q, 1100).sustained.some(Boolean)).toBe(false)
  })
  it('原混音真正停声时不能借用分离声部', () => {
    const q = clash(60, 4, 'flat')
    q.mix.frames.pcm.fill(0, Math.round(482 * 22.05), Math.round(499 * 22.05))
    expect(gather(q, 1100).sustained.some(Boolean)).toBe(false)
  })
  it.each([
    [60, 7],
    [63, -4],
    [69, 3],
  ])('两路原始波形中 %i 的谐波都一直相干，短时偏向相隔 %i 的和声不换音', (key, step) => {
    const { notes } = transcribe(clash(key, step, 'harmonic'))
    expect(notes.map((n) => n[2])).toEqual([key])
  })
  it.each([
    [37, 3],
    [60, -7],
    [72, 2],
    [84, 5],
  ])('稳定的 %i 在模型误跳 %i 个半音后仍为单音', (key, step) => {
    const { notes } = transcribe(clash(key, step, 'flat'))
    expect(notes.map((n) => n[2])).toEqual([key])
  })
  it.each([0, 0.24, 0.5, 0.78, 1])(
    '真正换音但仍有振幅比 %f 的原键背景，不能吞掉中间的音',
    (gain) => {
      const { notes } = transcribe(clash(60, -4, 'changed', gain))
      expect(notes.map((n) => n[2])).toEqual([60, 56, 60])
    },
  )
  it.each(['vocal', 'mix'] as const)('只有 %s 支持持续，不阻止换音', (lane) => {
    const { notes } = transcribe(clash(60, 5, lane))
    expect(notes.map((n) => n[2])).toEqual([60, 65, 60])
  })
  it('主唱在中间停唱时不能靠两端延音串起来', () => {
    const q = clash(60, 5, 'flat')
    for (const lane of [q.vocal, q.mix])
      lane.frames.pcm.fill(0, Math.round(450 * 22.05), Math.round(580 * 22.05))
    const { notes } = transcribe(q)
    expect(notes.some((n) => n[0] < 450 && n[1] > 580)).toBe(false)
  })
})
