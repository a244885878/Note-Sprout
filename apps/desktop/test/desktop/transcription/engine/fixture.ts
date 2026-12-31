import type { Frames, Recording } from '../../../../electron/renderer/transcription/engine/input'

// 单独的测量脉冲。测试与音频文件、导入器和旧草谱无关。
export type Pulse = {
  at: number
  end: number
  key: number
  peak?: number
  word?: boolean
  vibrato?: number
  quality?: number
}

export function lane(ms: number, pulses: Pulse[] = []): Frames {
  const samples = Math.round(ms * 22.05)
  const mel = Math.floor(samples / 441) + 1
  const chunks = Math.ceil(samples / 256)
  const frame: Frames = {
    pcm: new Int16Array(samples),
    world: new Int32Array(Math.ceil((samples * 200) / 22050)),
    swift: new Float32Array(Math.floor(samples / 352.8 + 1e-9) * 2),
    syllables: new Float32Array(mel * 3),
    articulation: new Uint8Array(mel),
    changes: new Uint8Array(mel),
    polyphony: new Uint8Array(chunks * 176),
  }
  for (const p of pulses) {
    const start = p.at,
      end = p.end
    const key = (t: number) => p.key + (p.vibrato ?? 0) * Math.sin(t * 0.01 * Math.PI)
    for (let i = 0; i < samples; i++) {
      const t = i / 22.05
      if (t >= start && t < end)
        frame.pcm[i] = Math.round(
          (p.peak ?? 12000) *
            Math.sin(2 * Math.PI * (t - start) * 0.001 * 440 * 2 ** ((p.key - 69) / 12)),
        )
    }
    for (let i = 0; i < frame.world.length; i++)
      if (i * 5 >= start && i * 5 < end) frame.world[i] = Math.round(100 * key(i * 5))
    for (let i = 0; i < frame.swift.length / 2; i++)
      if (i * 16 >= start && i * 16 < end) {
        frame.swift[i * 2] = key(i * 16)
        frame.swift[i * 2 + 1] = p.quality ?? 0.96
      }
    for (let i = 0; i < chunks; i++) {
      const t = (i * 256) / 22.05
      if (t >= start && t < end) frame.polyphony[i * 88 + Math.round(key(t)) - 21] = 207
      if (p.word !== false && Math.abs(t - start) <= 14)
        frame.polyphony[(i + chunks) * 88 + p.key - 21] = 220
    }
    for (let i = 0; i < mel; i++) {
      if (i * 20 >= start && i * 20 < end) {
        frame.syllables[i * 3 + 2] = 0.94
        frame.articulation[i] = 1
      }
      if (p.word !== false && Math.abs(i * 20 - start) < 14) {
        frame.syllables[i * 3] = 0.9
        frame.changes[i] = 1
        frame.articulation[i] = 2
      }
      if (Math.abs(i * 20 - end) < 14) frame.syllables[i * 3 + 1] = 0.9
    }
  }
  return frame
}
export function pair(ms: number, lead: Pulse[] = [], mix = lead): Recording {
  return {
    mix: { kind: 'mix', rate: 22050, origin: 0, frames: lane(ms, mix) },
    vocal: { kind: 'vocal', rate: 22050, origin: 0, frames: lane(ms, lead) },
  }
}
