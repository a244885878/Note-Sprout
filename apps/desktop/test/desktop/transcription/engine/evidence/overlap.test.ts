import { it, expect } from 'vitest'
import { pair } from '../fixture'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'

// 两个同时存在的稳定分量。让神经基频与复音峰同时主张同一个键，
// 声码器的候选不同。波形中占主导的分量决定哪个更可靠。
function competition(k: number, jump: number, clutter = 0.32, wrong = true) {
  const other = k + jump,
    timing = { at: 160, end: 880 }
  const q = pair(1150, [{ ...timing, key: k }], [{ ...timing, key: wrong ? k : other }])
  const f = q.vocal.frames
  const guide = wrong ? other : k
  const distract = wrong ? k : other
  for (let i = 0; i < f.swift.length; i += 2)
    if (f.swift[i]) {
      f.swift[i] = guide
      f.swift[i + 1] = 0.97
    }
  for (let i = 0; i < f.world.length; i++) if (f.world[i]) f.world[i] = 100 * distract
  for (let i = 0; i < f.polyphony.length / 2; i += 88)
    if (f.polyphony[i + k - 21]) {
      f.polyphony[i + distract - 21] = 127
      f.polyphony[i + guide - 21] = 204
    }
  const phase = (key: number, t: number) => (2 * Math.PI * 440 * 2 ** ((key - 69) / 12) * t) / 22050
  for (let i = Math.round(160 * 22.05); i < Math.round(880 * 22.05); i++) {
    const t = phase(k, i),
      s = phase(other, i)
    f.pcm[i] = Math.round(
      11000 *
        (Math.sin(t) +
          0.42 * Math.sin(t * 2) +
          0.28 * Math.sin(t * 3) +
          clutter * (Math.sin(s + 0.17) + 0.3 * Math.sin(s * 4))),
    )
  }
  return q
}
it.each([45, 58, 68, 75])('键位 %i 被较弱的和声明显干扰，保留声波支持的主声', (k) => {
  for (const jump of [-7, -4, -3, 3, 4, 7]) {
    const input = competition(k, jump, 0.52)
    const { notes, verified, decisions } = transcribe(input)
    expect(notes.map((n) => n[2])).toEqual([k])
    expect(verified).toBe(true)
    expect(decisions[0]!.overlapMs).toBeGreaterThan(300)
  }
})
it.each([45, 58, 68, 75])('强混音和单一路候选不能移走键位 %i 的清晰主声', (k) => {
  for (const jump of [-12, -7, -4, 4, 7, 12]) {
    const input = competition(k, jump, 0.55, false)
    expect(transcribe(input).notes.map((n) => n[2])).toEqual([k])
  }
})
it('单凭周期性不能把原本没有音高候选的噪声或乐器加入主声', () => {
  const source = competition(63, 4, 0.39)
  // 单路缺失时可留诊断候选，不能标记双路通过。
  for (const frames of [source.vocal.frames, source.mix.frames]) {
    for (const a of [frames.swift, frames.world, frames.polyphony]) a.fill(0)
    expect(transcribe(source).verified).toBe(false)
  }
  expect(transcribe(source).notes).toHaveLength(0)
})
