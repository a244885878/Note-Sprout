import { expect, test } from 'vitest'
import { analysisRate } from '../../../src/transcribe/pitch/pitch'
import { vocalNotes } from '../../../src/transcribe/vocal/vocals'

function voice(midi: number, vibrato: number, base = 1) {
  let phase = 0
  return (time: number) => {
    const pitch = midi + 0.25 * Math.sin(time * vibrato)
    phase += ((2 * Math.PI * 440) / analysisRate) * 2 ** ((pitch - 69) / 12)
    return (
      base * Math.sin(phase) +
      0.72 * Math.sin(phase * 2) +
      0.51 * Math.sin(phase * 3) +
      0.37 * Math.sin(phase * 4) +
      0.2 * Math.sin(phase * 5)
    )
  }
}

test.each([60, 70, 72])('持续和声 %i 不让主唱整段掉到两者的共同低音', (harmony) => {
  const lead = voice(65, 29)
  const backing = voice(harmony, 26)
  const pcm = Float32Array.from({ length: analysisRate * 2 }, (_, i) => {
    const time = i / analysisRate
    return 0.12 * (lead(time) + 0.6 * backing(time))
  })
  const notes = vocalNotes(pcm)
  expect(notes.map((note) => note.midi)).toEqual([65])
  expect(notes[0]!.end - notes[0]!.start).toBeGreaterThan(1.9)
})

test.each([41, 53])('低音 %i 基频很弱时仍通过多个泛音保留原音高', (midi) => {
  const bass = voice(midi, 29, 0.04)
  const pcm = Float32Array.from({ length: analysisRate }, (_, i) => 0.12 * bass(i / analysisRate))
  expect(vocalNotes(pcm).map((note) => note.midi)).toEqual([midi])
})

test('二次谐波短时盖过基频时不跳八度，真正升八度时不压低', () => {
  const signal = (octave: boolean) =>
    Float32Array.from({ length: analysisRate * 2 }, (_, i) => {
      const t = i / analysisRate
      const phase = 2 * Math.PI * 220 * t
      const middle = t >= 0.8 && t < 1.2
      if (middle && octave) return 0.12 * Math.sin(phase * 2)
      return (
        0.12 *
        ((middle ? 0.2 : 1) * Math.sin(phase) +
          Math.sin(phase * 2) +
          0.11 * Math.sin(phase * 3) +
          0.5 * Math.sin(phase * 4))
      )
    })
  expect(vocalNotes(signal(false)).map((note) => note.midi)).toEqual([57])
  expect(vocalNotes(signal(true)).map((note) => note.midi)).toEqual([57, 69, 57])
})

test('弱基频低音夹在高音之间也要保留八度下行', () => {
  const lead = voice(65, 29)
  const bass = voice(53, 26, 0.04)
  const pcm = Float32Array.from({ length: analysisRate * 2 }, (_, i) => {
    const time = i / analysisRate
    return 0.12 * (time >= 0.8 && time < 1.2 ? bass(time) : lead(time))
  })
  expect(vocalNotes(pcm).map((note) => note.midi)).toEqual([65, 53, 65])
})
