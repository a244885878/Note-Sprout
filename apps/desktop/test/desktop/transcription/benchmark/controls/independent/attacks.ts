import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  tick,
  sampleRate,
  type Recording,
} from '../../../../../../electron/renderer/transcription/engine/input.ts'
import type { Note } from '../../alignment.ts'
import type { Excerpt } from '../../window.ts'
import { continuousSpans } from '../pairAccess.ts'

// 在整条 PCM 上先完成测量，子进程看不到标注、模型的输出或原文件名。
function read(pcm: Int16Array) {
  const script = fileURLToPath(
    new URL(
      '../../../../../../../../tools/transcription/controls/boundary/spectrum.py',
      import.meta.url,
    ),
  )
  const bytes = execFileSync('python3', ['-B', script], {
    input: pcm,
    timeout: 120000,
    windowsHide: true,
    stdio: 'pipe',
    maxBuffer: 2 * 1024 * 1024,
  })
  const frames = Math.ceil((pcm.length * 100) / sampleRate)
  if (bytes.length !== frames * 3 * 8) throw new Error('独立频谱测量帧数异常')
  const values = Float64Array.from({ length: frames * 3 }, (_, i) => bytes.readDoubleLE(i * 8))
  if (!values.every(Number.isFinite)) throw new Error('独立频谱测量无效')
  return values
}

type Measurement = { shape: number; level: number; flux: number }
const radius = 60 // 40 ms 的原始窗口，加 20 ms 的中心不确定性。
function peak(series: Float64Array, at: number): Measurement {
  const center = Math.round(at / tick)
  const max = (k: number) => {
    let v = 0
    for (let i = Math.max(0, center - 2); i <= Math.min(center + 2, series.length / 3 - 1); i++)
      v = Math.max(v, series[3 * i + k]!)
    return v
  }
  return { shape: max(0), level: max(1), flux: max(2) }
}

export function contrast(
  series: Float64Array,
  reference: Note[],
  ranges: Excerpt[],
  missed: Note[],
) {
  const middle: Measurement[] = [],
    strongest: Measurement[] = [],
    repeat: Measurement[] = [],
    change: Measurement[] = []
  const spans = continuousSpans(ranges)
  function aligned(at: number) {
    return at % tick === 0 && spans.some((s) => s.start <= at - radius && at + radius <= s.end)
  }
  for (const span of spans) {
    for (const [j, [a, b, k]] of reference.entries()) {
      const u = Math.max(span.start, a),
        v = Math.min(span.end, b)
      if (v - u < radius) continue
      const mid = Math.floor((u + v) / (2 * tick)) * tick
      if (mid - u >= radius && v - mid >= radius) {
        middle.push(peak(series, mid))
        // 中点容易分辨。再把这一段延音内部最像起音的位置逐项拿来对照。
        const top = { shape: 0, level: 0, flux: 0 }
        for (let t = Math.ceil((u + radius) / tick) * tick; t <= v - radius; t += tick) {
          const q = peak(series, t)
          top.shape = Math.max(top.shape, q.shape)
          top.level = Math.max(top.level, q.level)
          top.flux = Math.max(top.flux, q.flux)
        }
        strongest.push(top)
      }
      const prev = reference[j - 1]
      if (
        !prev ||
        prev[1] !== a ||
        a % tick !== 0 ||
        a - span.start < radius ||
        a - prev[0] < radius ||
        v - a < radius
      )
        continue
      const group = prev[2] === k ? repeat : change
      group.push(peak(series, a))
    }
  }
  // 同一录音内比较正例与延音中点，平局各记一半。保留分子、分母以便整曲汇总。
  function counts(rows: Measurement[], controls: Measurement[]) {
    const wins = { shape: 0, level: 0, flux: 0 }
    for (const q of rows)
      for (const c of controls)
        for (const key of ['shape', 'level', 'flux'] as const) {
          if (q[key] > c[key]) wins[key]++
          else if (q[key] === c[key]) wins[key] += 0.5
        }
    return { events: rows.length, comparisons: rows.length * controls.length, wins }
  }
  const compare = (controls: Measurement[]) => ({
    repeat: counts(repeat, controls),
    change: counts(change, controls),
    failed: missed.map(([at]) => (aligned(at) ? counts([peak(series, at)], controls) : null)),
  })
  return {
    controls: middle.length,
    ...compare(middle),
    strongest: compare(strongest),
  }
}
export function reviewAttacks(
  input: Recording,
  reference: Note[],
  ranges: Excerpt[],
  missed: Note[],
) {
  return contrast(read(input.vocal.frames.pcm), reference, ranges, missed)
}
