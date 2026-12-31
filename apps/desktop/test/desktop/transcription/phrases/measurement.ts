import type { Measurements } from '../../../../electron/renderer/transcription/trace'

// 用独立的声学探针复现快唱。一次扫频跨过某个键，与唱稳在该键上再走，
// 在粗粒度初稿里可能完全一样。允许正反方向、不同音域、时值与相位。
export function signal(
  key: (time: number) => number,
  attacks: number[],
  level: (time: number) => number = () => 1,
): Measurements {
  let phase = 0
  const pcm = Int16Array.from({ length: 22050 }, (_, i) => {
    const t = i / 22.05
    phase += (2 * Math.PI * 440 * 2 ** ((key(t) - 69) / 12)) / 22050
    return Math.round(level(t) * (7800 * Math.sin(phase) + 3200 * Math.sin(2 * phase)))
  })
  const world = Int32Array.from({ length: 200 }, (_, i) => Math.round(key(i * 5) * 100))
  const swift = Float32Array.from({ length: 124 }, (_, i) => (i % 2 ? 0.96 : key((i / 2) * 16)))
  const syllables = Float32Array.from({ length: 153 }, (_, i) => (i % 3 === 2 ? 0.98 : 0.01))
  for (const time of attacks) {
    const frame = Math.round(time / 20)
    syllables[3 * frame] = 0.91
    if (frame > 1) syllables[3 * (frame - 1) + 1] = 0.79
  }
  return { pcm, world, swift, syllables, articulation: new Uint8Array(51) }
}

export function evidence(
  activity: (time: number, midi: number) => number,
  strike: (time: number, midi: number) => number = () => 0,
) {
  const frames = Math.ceil(22050 / 256)
  const map = new Uint8Array(2 * 88 * frames)
  for (let i = 0; i < frames; ++i)
    for (let k = 21; k <= 108; k++) {
      const t = (i * 256000) / 22050
      const j = 88 * i + k - 21
      map[j] = Math.round(255 * activity(t, k))
      map[j + frames * 88] = Math.round(255 * strike(t, k))
    }
  return map
}
