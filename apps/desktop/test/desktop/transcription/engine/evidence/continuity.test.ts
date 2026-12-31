import { it, expect } from 'vitest'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { pair } from '../fixture'

// 连续发声的采样短暂缺失时仍有少量房间反射。在缺口后沿用原相位，
// 或重新激发一个声源，除了相位外两组条件一致。
function gap(key: number, width: number, bias = 0, shift = 0) {
  const src = pair(1110, [{ at: 135, end: 955, key }])
  for (const { frames: f } of [src.vocal, src.mix]) {
    const pcm = f.pcm
    const wave = (a: number) =>
      Math.sin(a) + 0.46 * Math.sin(2 * a + 0.1) + 0.34 * Math.sin(5 * a + 0.52)
    const w = (2 * Math.PI * 440 * 2 ** ((key - 69 + bias) / 12)) / 1000
    for (let i = 0; i < pcm.length; i++) {
      const t = i / 22.05
      if (t < 135 || t >= 955) continue
      const direct = Math.abs(t - 561) < width / 2 ? 0 : wave(w * t + (t >= 561 ? shift : 0))
      const room = 0.08 * wave(w * (t - 13))
      pcm[i] = Math.round(11500 * (direct + room))
    }
  }
  return src
}

it.each([48, 53, 59, 64, 77])('键位 %i 短时丢样后延续原周期，不新增落键', (key) => {
  for (const width of [8, 11, 14])
    for (const bias of [-0.24, 0, 0.26]) {
      const { notes } = transcribe(gap(key, width, bias))
      expect(notes.map((n) => n[2])).toEqual([key])
    }
})
it.each([59, 64, 68, 73, 77])('键位 %i 闭合后确有相位重置，保留第二次起声', (key) => {
  for (const bias of [-0.24, 0, 0.26]) {
    const { notes } = transcribe(gap(key, 14, bias, 1.65))
    expect(notes.map((n) => n[2])).toEqual([key, key])
    expect(Math.abs(notes[1]![0] - 561)).toBeLessThanOrEqual(30)
  }
})
