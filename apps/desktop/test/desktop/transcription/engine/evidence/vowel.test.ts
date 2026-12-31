import { describe, it, expect } from 'vitest'
import { contour } from '../phrase/contour'
import { pair } from '../fixture'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'

function vowel(key: number, rise: number, mod: 'sudden' | 'level' | 'dry' | 'ghost' = 'sudden') {
  const input = pair(1110, [{ key, at: 200, end: 960 }])
  for (const { kind, frames: f } of [input.vocal, input.mix]) {
    if (mod === 'ghost') f.syllables.fill(0)
    for (let i = 0; i < f.pcm.length; i++) {
      const ms = (1000 * i) / 22050
      if (ms < 200 || ms >= 960) continue
      const w = 2 * Math.PI * 440 * 2 ** ((key - 69) / 12) * ms * 0.001
      const travel = (1 + Math.tanh((ms - 535) / rise)) / 2
      const level = mod === 'level' ? 1 - 0.71 * Math.exp(-(((ms - 535) / 22) ** 2)) : 1
      const shift = mod === 'level' || (kind === 'mix' && mod === 'dry') ? 0 : travel
      const left = Math.sin(w) + 0.2 * Math.sin(2 * w) + 0.12 * Math.sin(3 * w)
      const right = 0.4 * Math.sin(w) + Math.sin(2 * w) + 0.12 * Math.sin(3 * w)
      f.pcm[i] = Math.round(8900 * level * (left + shift * (right - left)))
    }
  }
  return transcribe(input)
}

describe('同键连唱时元音的谐波结构', () => {
  it.each([45, 59, 71])('持续发声，无强弱间隔，谐波结构在 %i 上突然切换', (key) => {
    const { notes, decisions } = vowel(key, 6)
    expect(notes.map((n) => n[2])).toEqual([key, key])
    expect(Math.abs(notes[1]![0] - 535)).toBeLessThanOrEqual(20)
    expect(decisions[1]!.from).toBe('repeat')
    expect(decisions[1]!.vowelSupport).toBeGreaterThan(0)
  })
  it('元音缓慢变化不造成二次落键', () => {
    expect(vowel(64, 86).notes.map((n) => n[2])).toEqual([64])
  })
  it('谐波比例没有变化的短促音量起伏不换字', () => {
    expect(vowel(62, 5, 'level').notes.map((n) => n[2])).toEqual([62])
  })
  it('原混音在同一键仍有稳定谐波时，分离产生的突变不能单独重击', () => {
    expect(vowel(66, 6, 'dry').notes.map((n) => n[2])).toEqual([66])
  })
  it('缺少声乐发音证据时不把乐器换音色计为换字', () => {
    expect(vowel(60, 5, 'ghost').decisions.some((d) => d.from === 'repeat')).toBe(false)
  })
  it.each([0.2, 0.25])('谐波强度 %f 随音高慢移跨过频带上限，不能制造换字', (gain) => {
    const { notes, decisions } = transcribe(
      contour(69, (ms) => 0.15 * Math.tanh((ms - 350) / 160), 200, 900, 13, gain),
    )
    expect(notes.map((n) => n[2])).toEqual([69])
    expect(decisions.every((d) => d.vowelSupport === 0)).toBe(true)
  })
})
