import { pair } from '../fixture'

export function contour(
  key: number,
  offset: (ms: number) => number,
  start = 200,
  end = 900,
  harmonic = 2,
  gain = 0.25,
) {
  const q = pair(end + 200, [{ at: start, end, key }])
  const target = (ms: number) => key + offset(ms - start)
  for (const { frames: f } of [q.mix, q.vocal]) {
    let phase = 0
    for (let i = Math.ceil(start * 22.05); i < Math.ceil(end * 22.05); i++) {
      phase += (2 * Math.PI * 440 * 2 ** ((target(i / 22.05) - 69) / 12)) / 22050
      f.pcm[i] = Math.round(9000 * (Math.sin(phase) + gain * Math.sin(phase * harmonic)))
    }
    for (let i = Math.ceil(start / 5); i < Math.ceil(end / 5); i++)
      f.world[i] = Math.round(100 * target(i * 5))
    for (let i = Math.ceil(start / 16); i < Math.ceil(end / 16); i++)
      f.swift[2 * i] = target(i * 16)
    const steps = f.polyphony.length / 176
    f.polyphony.fill(0, 0, steps * 88)
    for (let i = 0; i < steps; i++) {
      const ms = (i * 256) / 22.05
      if (ms >= start && ms < end) f.polyphony[i * 88 + Math.round(target(ms)) - 21] = 207
    }
  }
  return q
}
