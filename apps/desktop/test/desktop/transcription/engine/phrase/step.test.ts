import { describe, expect, it } from 'vitest'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { pair } from '../fixture'
import { contour } from './contour'

describe('短时半音往返与连续弯音', () => {
  it.each([
    [45, 1],
    [55, -1],
    [64, 1],
    [71, -1],
    [79, 1],
  ])('%i 上的短暂换音 %i 有独立平台，不能只保留长音', (key, direction) => {
    const q = contour(key, (ms) => (ms >= 250 && ms < 330 ? direction : 0))
    const { notes, decisions } = transcribe(q)
    expect(notes.map((n) => n[2])).toEqual([key, key + direction, key])
    expect(Math.abs(notes[1]![0] - 450)).toBeLessThanOrEqual(15)
    expect(Math.abs(notes[2]![0] - 530)).toBeLessThanOrEqual(15)
    expect(decisions[1]!.stepSupport).toBeGreaterThan(0)
    expect(decisions[2]!.stepSupport).toBeGreaterThan(0)
  })
  it('短促闭口的两边都有实际换音', () => {
    const { notes, decisions } = transcribe(
      pair(1110, [
        { at: 200, end: 439, key: 60 },
        { at: 450, end: 529, key: 61 },
        { at: 540, end: 890, key: 60 },
      ]),
    )
    expect(notes.map((n) => n[2])).toEqual([60, 61, 60])
    expect(decisions[1]!.stepSupport).toBeGreaterThan(0)
    expect(decisions[2]!.stepSupport).toBeGreaterThan(0)
  })
  it('估计值跳到邻键，但波形没有换音时仍连续发声', () => {
    const q = contour(65, (ms) => (ms >= 250 && ms < 330 ? 1 : 0))
    const steady = contour(65, () => 0)
    for (const source of ['mix', 'vocal'] as const)
      q[source].frames.pcm.set(steady[source].frames.pcm)
    const { notes, decisions } = transcribe(q)
    expect(notes.map((n) => n[2])).toEqual([65])
    expect(decisions[0]!.stepSupport).toBe(0)
  })
  it('只在一侧换音时不能反过来为另一次起音作证', () => {
    const { notes, decisions } = transcribe(contour(57, (ms) => (ms > 320 ? 1 : 0)))
    expect(notes.map((n) => n[2])).toEqual([57, 58])
    expect(decisions.every((d) => d.stepSupport === 0)).toBe(true)
  })
  it('一次真实停唱后回到原键，不借用静音另一侧的周期', () => {
    const { decisions } = transcribe(
      pair(1320, [
        { at: 200, end: 420, key: 62 },
        { at: 420, end: 530, key: 63 },
        { at: 600, end: 890, key: 62 },
      ]),
    )
    expect(decisions.every((d) => d.stepSupport === 0)).toBe(true)
  })
  it('持续的颤音没有急转折和独立平台', () => {
    const { notes, decisions } = transcribe(contour(62, (ms) => 0.96 * Math.sin(0.032 * ms)))
    expect(notes.map((n) => n[2])).toEqual([62])
    expect(decisions[0]!.stepSupport).toBe(0)
  })
  it.each([45, 56, 65, 74])('%i 上的颤音偏离键中心也不能当作两个半音换键', (key) => {
    const { notes, decisions } = transcribe(
      contour(key, (ms) => 0.41 + 0.9 * Math.sin((6.1 * 2 * Math.PI * ms) / 1000)),
    )
    expect(notes).toHaveLength(1)
    expect(decisions.every((d) => d.stepSupport === 0)).toBe(true)
  })
})
