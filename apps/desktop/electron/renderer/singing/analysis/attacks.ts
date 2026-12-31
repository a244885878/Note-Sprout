import { drumBands } from './spectrum'
// 分轨采样率 8 kHz，5 ms 一帧。响度阈值同时受全曲和绝对底噪限制。
// 各频段分开检测，避免一个响亮的低鼓遮住轻踩镲。
export const frameMs = 5
export type Pulse = { at: number; level: number; rise: number }
export type Timed = [at: number, duration: number, midi: number, level: number]
export type Drum = [at: number, kick: number, snare: number, hat: number]

export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
export function envelope(signal: Float32Array) {
  const size = Math.ceil(signal.length / 40)
  const low = new Float32Array(size),
    body = low.slice(),
    air = low.slice(),
    all = low.slice()
  let fast = 0,
    slow = 0,
    mid = 0,
    base = 0
  for (let j = 0; j < size; j++) {
    let a = 0,
      b = 0,
      c = 0,
      d = 0
    const until = Math.min(signal.length, (j + 1) * 40)
    for (let i = j * 40; i < until; i++) {
      const x = signal[i]!
      slow += 0.092 * (x - slow)
      base += 0.092 * (slow - base)
      mid += 0.29 * (x - mid)
      fast += 0.82 * (x - fast)
      a += base * base
      b += (mid - base) ** 2
      c += (x - fast) ** 2
      d += x * x
    }
    low[j] = Math.sqrt(a / 40)
    body[j] = Math.sqrt(b / 40)
    air[j] = Math.sqrt(c / 40)
    all[j] = Math.sqrt(d / 40)
  }
  return { low, body, air, all }
}

export function reference(values: Float32Array) {
  const sorted = values.slice().sort()
  return Math.max(
    0.0001,
    sorted[Math.floor(0.966 * sorted.length)] ?? 0,
    (sorted.at(-1) ?? 0) * 0.25,
  )
}

export function power(values: Float32Array, from: number, end: number) {
  let sum = 0
  const a = Math.max(0, Math.round(from / frameMs)),
    b = Math.min(values.length, Math.round(end / frameMs))
  for (let i = a; i < b; i++) sum += values[i]! ** 2
  return Math.sqrt(sum / Math.max(1, b - a))
}

export function transients(
  values: Float32Array,
  floor: number,
  interval: number,
  relative = 0.048,
) {
  const ref = reference(values)
  const gate = Math.max(floor, relative * ref)
  const out: Pulse[] = []
  for (let i = 0; i + 3 < values.length; i++) {
    const at = i * frameMs
    const after = power(values, at, at + 20)
    if (after < gate) continue
    const before = power(values, at - 50, at)
    const change = after - before
    if (change < Math.max(gate * 0.6, after * 0.34)) continue
    const rise = change / Math.max(after, ref * 0.32)
    const level = clamp(after / ref, 0, 1.35)
    const last = out.at(-1)
    if (last && at - last.at < interval) {
      if (at - last.at < 40 && level * rise > last.rise * last.level)
        Object.assign(last, { at, level, rise })
      continue
    }
    out.push({ at, level, rise })
  }
  return out
}

export function drums(source: Float32Array) {
  const { low, body, air, all } = envelope(source)
  const bands = [low, body, air]
  const full = reference(all)
  const floor = Math.max(0.0025, full * 0.025)
  const spikes = bands
    .flatMap((v, i) => transients(v, [0.002, 0.001, 0.00022][i]!, 75, i === 2 ? 0.013 : 0.048))
    .sort((a, b) => a.at - b.at)
  const candidates: { t: number; low: number; body: number; air: number; mid: number }[] = []
  for (let i = 0; i < spikes.length; i++) {
    let p = spikes[i]!
    const first = p.at
    while (i + 1 < spikes.length && spikes[i + 1]!.at - first <= 54) {
      const other = spikes[++i]!
      if (other.rise * other.level > p.rise * p.level) p = other
    }
    const t = p.at,
      strength = power(all, t, t + 38)
    // 底鼓很响时，独立弱踩镲可能达不到全频阈值。要求高频确实突然变强，仍保留绝对底噪限制。
    const upper = power(air, t, t + 35)
    const tick = upper > 0.00021 && upper > power(air, t - 50, t) * 3.3
    if (strength < floor && (!tick || strength < 0.00265)) continue
    const [lowHit, bodyHit, mid, airHit] = drumBands(source, t)
    candidates.push({ t, low: lowHit, body: bodyHit, air: airHit, mid })
  }
  const refs = (k: 'low' | 'body' | 'air') => reference(Float32Array.from(candidates, (p) => p[k]))
  const lowRef = refs('low'),
    bodyRef = refs('body'),
    airRef = Math.max(refs('air'), full * 0.048)
  const out: Drum[] = []
  for (const { t, low: l, body: m, mid, air: h } of candidates) {
    const hit = (x: number, ref: number, cap: number, gate = 0.038) =>
      x < gate * ref ? 0 : Math.round(cap * clamp(x / ref, 0.025, 1) ** 0.46)
    const striking = power(low, t, t + 50) > 1.26 * power(low, t - 50, t)
    const kick = striking && l > 1.12 * m && l > mid && l > h ? hit(l, lowRef, 94) : 0
    const snare = m > l * 0.73 && m > h * 0.65 && m > 0.0018 ? hit(m, bodyRef, 76) : 0
    const hat =
      h > 0.0009 && ((h > m * 0.78 && h > mid * 0.55) || (!snare && h > l * 0.13 && h > mid * 0.85))
        ? hit(h, airRef, 50, 0.012)
        : 0
    if (!kick && !snare && !hat) continue
    const last = out.at(-1)
    if (last && t - last[0] < 75) {
      last[1] = Math.max(kick, last[1])
      last[2] = Math.max(snare, last[2])
      last[3] = Math.max(hat, last[3])
    } else out.push([t, kick, snare, hat])
  }
  return out
}

export function accents(source: Float32Array) {
  const { air, all } = envelope(source)
  const layers = [...transients(all, 0.003, 90), ...transients(air, 0.0002, 90)].sort(
    (a, b) => a.at - b.at,
  )
  const out: Pulse[] = []
  for (const p of layers) {
    const prev = out.at(-1)
    if (prev && p.at - prev.at < 76) {
      if (prev.rise * prev.level < p.rise * p.level) Object.assign(prev, p)
    } else out.push(p)
  }
  return { all, reference: reference(all), out }
}
