import { rate, type Alignment } from '../model'
export const aligned: Alignment = { offsetMs: 0, driftMs: 0 }
export const driftLimit = (frames: number) =>
  Math.max(0, Math.min(500, Math.floor(((frames - 1) * 5) / rate)))

export function validateTiming(value: Alignment | undefined, frames: number, voice: boolean) {
  if (value === undefined) return aligned
  if (
    !value ||
    !Number.isSafeInteger(value.offsetMs) ||
    !Number.isSafeInteger(value.driftMs) ||
    Math.abs(value.offsetMs) > 500 ||
    Math.abs(value.driftMs) > driftLimit(frames) ||
    (!voice && (value.offsetMs !== 0 || value.driftMs !== 0))
  )
    throw Error('无效的人声对齐设置')
  return { offsetMs: value.offsetMs, driftMs: value.driftMs }
}

// 所有分块均由作品零点计算输入位置。负值提前，正值延后。插值时跨块读取相邻样本。
export function voiceWindow(start: number, end: number, total: number, timing: Alignment) {
  const shift = timing.offsetMs * (rate / 1000)
  const change = timing.driftMs * (rate / 1000)
  const ratio = change === 0 ? 1 : (total - 1) / (total - 1 + change)
  const source = (i: number) => (i - shift) * ratio
  const first = Math.floor(source(start)) - 1
  const last = Math.floor(source(end - 1)) + 3
  const from = Math.min(total, Math.max(0, first))
  const until = Math.max(from, Math.min(total, last))
  const raw = new Float32Array(2 * (last - first))
  const data = raw.subarray((from - first) * 2, (until - first) * 2)
  function apply(out: Float32Array) {
    if (!change) {
      out.set(raw.subarray(2, 2 + out.length))
      return
    }
    for (let i = start; i < end; ++i) {
      const f = source(i)
      if (f < 0 || f > total - 1) continue
      const base = Math.floor(f)
      const u = f - base
      for (let c = 0; c < 2; c++) {
        const j = 2 * (base - first) + c
        const a = raw[j - 2]!,
          b = raw[j]!,
          d = raw[j + 2]!,
          e = raw[j + 4]!
        out[(i - start) * 2 + c] =
          b + 0.5 * u * (d - a + u * (2 * a - 5 * b + 4 * d - e + u * (3 * (b - d) + e - a)))
      }
    }
  }
  return { from, until, data, apply }
}
