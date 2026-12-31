import type { Phrasing } from '../../../../src/library/score/phrasing'
import type { Pitch } from './pitch'

// 随包检测器使用 8 kHz 单声道输入，输出相邻两帧相隔 16 毫秒。
export const hop = 16
export const minConfidence = 0.6
export function reduceVoice(pcm: Int16Array) {
  const out = new Float32Array(Math.floor((pcm.length * 8000) / 22050))
  let i = 0
  for (let j = 0; j < out.length; j++) {
    const start = i,
      end = Math.floor(((j + 1) * 22050) / 8000)
    let total = 0
    while (i < end) total += pcm[i++]!
    out[j] = total / (end - start) / 32768
  }
  return out
}

export type Agreement = 'close' | 'octave' | 'different' | 'unknown'
export type Evidence = {
  first: number
  values: number[]
  usable: number
  center?: number
  verdict: Agreement
  offset: boolean
}
export function compareFrames(frames: Float32Array, notes: Phrasing, pitches: Pitch[]) {
  if (
    notes.length !== pitches.length ||
    frames.length % 2 ||
    frames.length > 45000 ||
    !frames.every(Number.isFinite)
  )
    throw new Error('音高轨迹不完整。')
  const summary = {
    frames: frames.length / 2,
    usable: 0,
    notes: notes.length,
    close: 0,
    octave: 0,
    different: 0,
    unknown: 0,
    offset: 0,
  }
  const cents = new Int16Array(summary.frames)
  for (let i = 0; i < cents.length; i++) {
    const midi = frames[i * 2]!,
      level = frames[i * 2 + 1]!
    if (level >= minConfidence && level <= 1 && midi >= 21 && midi <= 108) {
      cents[i] = Math.round(midi * 100)
      summary.usable++
    }
  }
  const different: number[] = []
  const offsets: number[] = []
  const rows = notes.map(([start, end, key], index): Evidence => {
    const pitch = pitches[index]!
    if (index !== pitch.index || key !== pitch.key) throw new Error('请重新选择要核对的曲谱。')
    // 与原谱同一时间原点，尾端恰好落在下一键的帧只交给下一键。
    const first = Math.ceil(start / hop)
    const values = Array.from(cents.subarray(first, Math.ceil(end / hop)))
    const valid = values.filter(Boolean).sort((a, b) => a - b)
    const half = valid.length >> 1
    const center = valid.length
      ? Math.round((valid[half]! + valid[(valid.length - 1) >> 1]!) / 2)
      : undefined
    const usable = valid.length
    let verdict: Agreement = 'unknown'
    if (
      center &&
      usable >= 3 &&
      usable * 2 >= values.length &&
      pitch.confidence >= 760 &&
      pitch.measured &&
      valid.filter((v) => Math.abs(v - center) <= 50).length * 3 >= usable * 2
    ) {
      const delta = Math.abs(center - pitch.measured)
      verdict = delta <= 50 ? 'close' : Math.abs(delta - 1200) <= 50 ? 'octave' : 'different'
      if (verdict !== 'close') different.push(index)
    }
    summary[verdict]++
    // 两路相同仍有可能都跟到了和声。单列两路都明显偏离原键的情况。
    const offset =
      verdict === 'close' &&
      !!center &&
      Math.min(Math.abs(center - key * 100), Math.abs(pitch.measured - key * 100)) >= 140
    if (offset) {
      offsets.push(index)
      summary.offset++
    }
    return { first, values, center, usable, verdict, offset }
  })
  return { rows, different, offsets, summary }
}
export type Check = ReturnType<typeof compareFrames>

export function aggregate(summary: Check['summary']) {
  // 仅输出汇总。没有曲名、路径、键位、时间点或足以还原旋律的逐帧信息。
  return JSON.stringify(
    { schema: 1, source: 'SwiftF0 0.3.0', frameMs: hop, minConfidence, summary },
    null,
    2,
  )
}
