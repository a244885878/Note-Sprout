import { describe, it, expect } from 'vitest'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { contour } from './contour'

describe('主唱的连续颤音与主动交替换音', () => {
  it.each([
    [44, 0.94, 4.3, 0.19],
    [56, 1.19, 4.7, -0.18],
    [64, 1.14, 5.9, 0.26],
    [73, 1.04, 3.65, -0.21],
    [66, 1.18, 6.4, 0.18],
  ])('音高 %i 的宽颤音保留实际起止与稳定中心', (key, amplitude, hz, offset) => {
    const q = contour(key, (ms) => offset + amplitude * Math.sin(ms * hz * 0.002 * Math.PI + 0.3))
    const { notes, decisions, verified } = transcribe(q)
    expect(notes.map((n) => n[2])).toEqual([key])
    expect(verified).toBe(true)
    expect(decisions[0]!.support).toBeGreaterThan(decisions[0]!.fixedSupport)
    expect(decisions[0]!.vibratoMs).toBeGreaterThanOrEqual(500)
    expect(Math.abs(notes[0]![0] - 200)).toBeLessThanOrEqual(15)
    expect(Math.abs(notes[0]![1] - 900)).toBeLessThanOrEqual(15)
  })
  it.each([45, 56, 61, 66, 74])(
    '有 60 ms 独立平台且用 40 ms 连续转接时保留 %i 上的七次交替',
    (key) => {
      const q = contour(
        key,
        (ms) => {
          if (ms >= 600) return 0
          const rise = Math.max(0, ((ms % 100) - 60) / 20)
          return Math.floor(ms / 100) % 2 ? 2 - rise : rise
        },
        200,
        1800,
      )
      const { notes, decisions } = transcribe(q)
      expect(notes.map((n) => n[2])).toEqual([key, key + 2, key, key + 2, key, key + 2, key])
      expect(decisions.every((d) => d.vibratoMs === 0)).toBe(true)
    },
  )
  it.each([1, 2, 3])('快速反复换 %i 个半音，有分明的平台时保留每次落键', (step) => {
    const { notes, decisions } = transcribe(contour(61, (t) => step * (Math.floor(t / 100) % 2)))
    expect(decisions.every((q) => q.vibratoMs === 0)).toBe(true)
    expect(notes.map((n) => n[2])).toEqual([61, 61 + step, 61, 61 + step, 61, 61 + step, 61])
  })
  it('模型报出相同的颤音，但原混音周期不吻合时不给额外支持', () => {
    const q = contour(56, (t) => 1.19 * Math.sin(0.0295 * t + 0.3) - 0.18)
    q.mix.frames.pcm.set(contour(60, () => 0).mix.frames.pcm)
    const { notes, decisions, verified } = transcribe(q)
    expect(notes.map((n) => n[2])).toEqual([56])
    expect(decisions[0]!.vibratoMs).toBeGreaterThan(500)
    expect(decisions[0]!.support).toBeCloseTo(decisions[0]!.fixedSupport, 6)
    expect(verified).toBe(false)
  })
  it('混音时钟缺测时不能用单路颤音获得双路核验', () => {
    const q = contour(56, (t) => 1.19 * Math.sin(0.03 * t) - 0.18)
    q.mix.frames.pcm.fill(0)
    expect(transcribe(q).verified).toBe(false)
  })
  it('实测静音时不根据基频模型单独推算颤音', () => {
    const q = contour(58, (t) => 0.83 * Math.sin(0.031 * t))
    for (const { frames: f } of [q.mix, q.vocal]) f.pcm.fill(0)
    const { notes, decisions } = transcribe(q)
    expect(notes).toEqual([])
    expect(decisions).toEqual([])
  })
  it('中间停唱后另一段重新起声，不能由相位推算填空', () => {
    const q = contour(60, (t) => 0.92 * Math.sin((2 * Math.PI * 6 * t) / 1000), 200, 1300)
    for (const { frames: f } of [q.mix, q.vocal])
      f.pcm.fill(0, Math.round(660 * 22.05), Math.round(770 * 22.05))
    const { notes } = transcribe(q)
    expect(notes.map((n) => n[2])).toEqual([60, 60])
    expect(notes[1]![0] - notes[0]![1]).toBeGreaterThanOrEqual(90)
  })
})
