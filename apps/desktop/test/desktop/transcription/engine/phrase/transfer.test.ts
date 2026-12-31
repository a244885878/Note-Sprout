import { describe, it, expect } from 'vitest'
import { gather } from '../../../../../electron/renderer/transcription/engine/evidence/blend'
import { transfer } from '../../../../../electron/renderer/transcription/engine/evidence/pitch/transfer'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { contour } from './contour'

describe('持续连唱中的短音', () => {
  it.each([2, -2, 3, -4, 5, -7])(
    '一次发声内临时换 %i 个半音，只有 64 ms 的稳定平台也能换回',
    (jump) => {
      const q = contour(60, (t) => (t >= 230 && t < 294 ? jump : 0))
      const { notes, decisions } = transcribe(q)
      expect(notes.map((n) => n[2])).toEqual([60, 60 + jump, 60])
      expect(Math.abs(notes[1]![0] - 430)).toBeLessThanOrEqual(15)
      expect(Math.abs(notes[1]![1] - 494)).toBeLessThanOrEqual(15)
      expect(decisions[1]!.transferSupport).toBeGreaterThan(0)
      expect(decisions[2]!.transferSupport).toBeGreaterThan(0)
    },
  )
  it.each([
    [60, -7],
    [69, 5],
    [71, -4],
    [55, 7],
  ])('整周期重合时，不能从稳定的 %i 跳到相差 %i 个半音的键', (key, jump) => {
    const q = contour(key, (t) => (t >= 230 && t < 294 ? jump : 0))
    const flat = contour(key, () => 0)
    for (const lane of ['mix', 'vocal'] as const) q[lane].frames.pcm.set(flat[lane].frames.pcm)
    const { notes, decisions } = transcribe(q)
    expect(notes.map((n) => n[2])).toEqual([key])
    expect(decisions.every((d) => d.transferSupport === 0)).toBe(true)
  })
  it('连续周期仍指向原键时不采信模型的短暂跳变', () => {
    const q = contour(60, (t) => (t >= 230 && t < 294 ? 3 : 0))
    const flat = contour(60, () => 0)
    for (const lane of ['mix', 'vocal'] as const) q[lane].frames.pcm.set(flat[lane].frames.pcm)
    const { notes, decisions } = transcribe(q)
    expect(notes.map((n) => n[2])).toEqual([60])
    expect(decisions.every((d) => d.transferSupport === 0)).toBe(true)
  })
  it('半途的缓慢弯音没有瞬时换键证据', () => {
    const q = contour(60, (t) => 2 * Math.exp(-(((t - 350) / 95) ** 2)))
    const { decisions } = transcribe(q)
    expect(decisions.every((d) => d.transferSupport === 0)).toBe(true)
  })
  it('真正的停唱打断交接，不跨休止借用另一音的周期', () => {
    const q = contour(60, (t) => (t < 320 ? 0 : 3))
    for (const { frames: f } of [q.mix, q.vocal])
      f.pcm.fill(0, Math.round(480 * 22.05), Math.round(550 * 22.05))
    const { notes, decisions } = transcribe(q)
    expect(notes.map((n) => n[2])).toEqual([60, 63])
    expect(notes[1]![0] - notes[0]![1]).toBeGreaterThanOrEqual(50)
    expect(decisions.every((d) => d.transferSupport === 0)).toBe(true)
  })
  it('同一区间多帧支持其他声部，不能把和声切换当成快速换键', () => {
    const q = contour(60, (t) => (t >= 230 && t < 294 ? 3 : 0))
    const evidence = gather(q, 1100)
    const at = evidence.proposals.findIndex((_, i) => !!transfer(evidence, i))
    expect(at).toBeGreaterThan(0)
    evidence.supported.fill(64, at - 2, at + 1)
    expect(transfer(evidence, at)).toBeUndefined()
  })
  it.each([63, 69])('快速的宽颤音 %i 不当成两个音高平台', (key) => {
    const q = contour(key, (t) => 1.2 * Math.sin(t * Math.PI * 0.018 + 2))
    const { decisions } = transcribe(q)
    expect(decisions.every((d) => d.transferSupport === 0)).toBe(true)
  })
  it('缺少发声证据时不能仅凭乐器的周期降低换音代价', () => {
    const q = contour(60, (t) => (t >= 230 && t < 294 ? 3 : 0))
    for (const { frames: f } of [q.mix, q.vocal]) f.syllables.fill(0)
    const { decisions } = transcribe(q)
    expect(decisions.every((d) => d.transferSupport === 0)).toBe(true)
  })
})
