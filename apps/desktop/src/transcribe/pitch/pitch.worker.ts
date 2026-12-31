import { analysisRate, detectNotes } from './pitch'
import { estimateTempo } from '../rhythm/tempo'

self.onmessage = ({ data }: MessageEvent<Float32Array>) => {
  const detected = detectNotes(data)
  // 依据每个起音前 120 ms 的峰值估算相对力度，避免把录音的整体音量当成力度。
  const levels = detected.map(({ start, end }) => {
    let peak = 0
    for (
      let i = Math.round(start * analysisRate);
      i < Math.min(end, start + 0.12) * analysisRate;
      i++
    )
      peak = Math.max(peak, Math.abs(data[i] ?? 0))
    return peak
  })
  const maximum = Math.max(0.0001, ...levels)
  const notes = detected.map((note, i) => ({
    ...note,
    velocity: Math.round(30 + 72 * Math.sqrt(levels[i]! / maximum)),
  }))
  self.postMessage({ notes, bpm: estimateTempo(notes) })
}
