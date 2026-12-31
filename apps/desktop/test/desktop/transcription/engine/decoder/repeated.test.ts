import { expect, it } from 'vitest'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { pair } from '../fixture'

function sustained() {
  return pair(1350, [{ at: 180, end: 1100, key: 69 }])
}
it('单次渐弱又恢复，即使音素及起音网络在低谷重报，波形整周期连续仍不重复落键', () => {
  const input = sustained()
  for (const { frames: f } of [input.vocal, input.mix]) {
    for (let i = 0; i < f.pcm.length; i++) {
      const dt = (i / 22.05 - 610) / 26
      f.pcm[i] = Math.round(f.pcm[i]! * (1 - 0.92 * Math.exp(-dt * dt)))
    }
    f.syllables[3 * 32] = 0.74
    f.syllables[3 * 29 + 1] = 0.8
    f.articulation.fill(2, 29, 35)
    const index = Math.round((640 * 22.05) / 256)
    f.polyphony[f.polyphony.length / 2 + 88 * index + 48] = 218
  }
  expect(transcribe(input).notes.map((n) => n[2])).toEqual([69])
})
it('明显闭口后再次发音，即使基频和发音模型贯穿两次短音仍应重起', () => {
  const input = sustained()
  for (const { frames: f } of [input.vocal, input.mix]) {
    for (let i = Math.floor(596 * 22.05); i < 642 * 22.05; i++) f.pcm[i] = ((i * 7) % 67) * 9 - 295
    const index = Math.round((645 * 22.05) / 256)
    f.polyphony[f.polyphony.length / 2 + 88 * index + 48] = 249
  }
  const { notes } = transcribe(input)
  expect(notes.map((n) => n[2])).toEqual([69, 69])
  expect(Math.abs(notes[1]![0] - 642)).toBeLessThan(30)
})
