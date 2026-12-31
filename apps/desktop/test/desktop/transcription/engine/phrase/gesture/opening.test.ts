import { describe, expect, it } from 'vitest'
import { transcribe } from '../../../../../../electron/renderer/transcription/engine/transcribe'
import { contour } from '../contour'

const ramp = (t: number) => Math.max(0, Math.min(1, t))
type Move = 'turn' | 'hold' | 'change'

function opening(shape: Move, delta: number, at: number, key: number, drift = 0, word = false) {
  const split = shape === 'change' ? 106 : 120
  const sound = contour(
    key,
    (t) => {
      const movement =
        shape === 'turn'
          ? Math.sin(Math.PI * ramp(t / 160))
          : shape === 'hold'
            ? ramp(t / 35) - ramp((t - split) / 38 + 0.5)
            : 1 - ramp((t - split) / 56 + 0.5)
      return delta * movement + drift * Math.sin((at + t) * Math.PI * 0.012)
    },
    at,
    850,
  )
  for (const { frames } of [sound.vocal, sound.mix]) {
    const { polyphony, syllables, articulation, changes } = frames
    const n = polyphony.length / 176
    polyphony.fill(0, n * 88)
    for (let i = 0; i < n; i++) {
      const ms = (i * 256) / 22.05
      const first = Math.abs(ms - at) <= 14
      if (first || (word && Math.abs(ms - at - split) <= 14))
        polyphony[(i + n) * 88 + key + (first ? delta : 0) - 21] = 220
    }
    if (word) {
      const f = Math.round((at + split) / 20)
      syllables[f * 3] = 0.92
      syllables[(f - 1) * 3 + 1] = 0.88
      changes[f] = 1
      articulation[f] = 2
    }
  }
  return sound
}

describe('一次弯音和真正的两次落键', () => {
  it.each([
    [-3, 43],
    [-2, 55],
    [2, 64],
    [3, 78],
  ])('字头偏离 %i 个半音后回到 %i，只落一次键', (offset, key) => {
    const r = transcribe(opening('turn', offset, 210, key))
    expect(r.notes.map((x) => x[2])).toEqual([key])
    expect(Math.abs(r.notes[0]![0] - 210)).toBeLessThanOrEqual(20)
    expect(r.decisions[0]!.landingMs).toBeGreaterThan(0)
  })

  it.each([-2, -1, 1, 2])('在 %i 处站稳再连着换音，候选起点后移也保留首音', (delta) => {
    const r = transcribe(opening('change', delta, 210, 55))
    expect(r.notes.map((x) => x[2])).toEqual([55 + delta, 55])
    expect(Math.abs(r.notes[1]![0] - 316)).toBeLessThanOrEqual(35)
    expect(r.notes[1]![0]).toBe(r.notes[0]![1])
  })

  it.each([210, 215, 220])('从 %i 毫秒起先滑入短音并停稳，轻微颤动不能吞掉该音', (at) => {
    const r = transcribe(opening('hold', 1, at, 43, 0.12))
    expect(r.notes.map((x) => x[2])).toEqual([44, 43])
    expect(Math.abs(r.notes[1]![0] - at - 120)).toBeLessThanOrEqual(35)
  })

  it('相同的弯曲轨迹出现了独立收声和起字时保留两个音', () => {
    const r = transcribe(opening('turn', -2, 220, 62, 0, true))
    expect(r.notes.map((x) => x[2])).toEqual([60, 62])
    expect(r.decisions.every((x) => x.landingMs === 0)).toBe(true)
  })

  it.each([-1, 0, 1])('分轨削弱字头，混音起收相差 %i 个检测帧时保留独立换字', (shift) => {
    const recording = opening('turn', -2, 220, 62, 0, true)
    const vocal = recording.vocal.frames,
      mix = recording.mix.frames
    const index = 17
    vocal.syllables[3 * index] = 0.33
    vocal.syllables[3 * (index - 1) + 1] = 0.5
    if (shift !== 0) {
      mix.syllables[3 * index] = 0
      mix.syllables[3 * (index - 1) + 1] = 0
      mix.syllables[3 * (index + shift)] = 0.92
      mix.syllables[3 * (index - 1 + shift) + 1] = 0.88
      mix.articulation[index] = 1
      mix.changes[index] = 0
      mix.articulation[index + shift] = 2
      mix.changes[index + shift] = 1
    }
    const r = transcribe(recording)
    expect(r.notes.map((x) => x[2])).toEqual([60, 62])
    expect(r.decisions.every((x) => x.landingMs === 0)).toBe(true)
  })

  it('仅混音有强起收，不能把伴奏峰当作分轨主唱换字', () => {
    const lead = opening('turn', -2, 220, 62)
    const other = opening('turn', -2, 220, 62, 0, true)
    const r = transcribe({ vocal: lead.vocal, mix: other.mix })
    expect(r.notes.map((x) => x[2])).toEqual([62])
    expect(r.decisions[0]!.landingMs).toBeGreaterThan(0)
  })

  it.each([-2, 2])('时钟偏移不应吞掉先弯入、稳定 70 毫秒再移动 %i 个半音的短音', (delta) => {
    for (let at = 200; at < 220; at++) {
      const x = contour(60, (t) => delta * (ramp(t / 40) - ramp((t - 110) / 60)), at, 850)
      const r = transcribe(x)
      expect(
        r.notes.map((n) => n[2]),
        '起点 ' + at + ' ms',
      ).toEqual([60 + delta, 60])
      expect(Math.abs(r.notes[1]![0] - at - 140)).toBeLessThanOrEqual(35)
    }
  })

  it.each([-2, 2])('首音停稳 80 毫秒后花 70 毫秒转移 %i 个半音，平移起点不应吞音', (delta) => {
    for (let at = 200; at < 220; at++) {
      const x = contour(56, (t) => delta * (ramp(t / 40) - ramp((t - 120) / 70)), at, 820)
      const r = transcribe(x)
      expect(
        r.notes.map((n) => n[2]),
        '起点 ' + at + ' ms',
      ).toEqual([56 + delta, 56])
      expect(Math.abs(r.notes[1]![0] - at - 155)).toBeLessThanOrEqual(35)
    }
  })

  describe.each([
    { hold: 30, gain: 0.3, weak: false, offset: 0 },
    { hold: 40, gain: 0.1, weak: false, offset: 0 },
    { hold: 45, gain: 0.1, weak: false, offset: 0 },
    { hold: 30, gain: 0.3, weak: true, offset: 0 },
    { hold: 45, gain: 0.1, weak: false, offset: 7 },
  ])(
    '跨字回看，停留 $hold 毫秒，谷内增益 $gain，分轨衰减 $weak，偏移 $offset',
    ({ hold, gain, weak, offset = 0 }) => {
      it.each([-2, 2])('下一字滑入 %i 半音时不能借用前一个字的时长或在谷中再落一次键', (delta) => {
        const x = contour(58, (t) => delta * (1 - ramp((t - 300 - hold - offset) / 50)), 200, 1000)
        for (const { frames } of [x.vocal, x.mix]) {
          for (
            let i = Math.ceil((470 + offset) * 22.05);
            i < Math.ceil((500 + offset) * 22.05);
            i++
          )
            frames.pcm[i] = Math.round(frames.pcm[i]! * gain)
          const muted = weak && frames === x.vocal.frames
          frames.syllables[3 * 25] = muted ? 0.4 : 0.91
          frames.syllables[3 * 24 + 1] = muted ? 0.5 : 0.87
          frames.changes[25] = 1
          frames.articulation[25] = 2
        }
        const r = transcribe(x)
        expect(r.notes.map((n) => n[2])).toEqual([58 + delta, 58])
        expect(Math.abs(r.notes[1]![0] - 500 - offset)).toBeLessThanOrEqual(15)
        expect(r.decisions[1]!.landingMs).toBeGreaterThan(0)
      })
    },
  )
})
