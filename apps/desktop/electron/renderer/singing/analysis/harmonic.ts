import { voicings, type Chord } from '../../../../src/library/score/arrangement'
import { power, type Timed, type Pulse, clamp, type Drum } from './attacks'
import { spectrum } from './spectrum'

export type Mark = {
  at: number
  power: number
  rise: number
  low?: number
  color: Float32Array
  weight: number
}

export function phaseOf(step: number, low: Timed[], rhythm: Drum[], upper: Pulse[]) {
  let x = 0,
    y = 0,
    z = 0
  function add(at: number, w: number) {
    const angle = (2 * Math.PI * at) / step
    x += Math.cos(angle) * w
    y += Math.sin(angle) * w
    z += w
  }
  for (const [at, , , v] of low) add(at, v / 105)
  for (const [at, k, s, h] of rhythm) add(at, Math.max(k, s, h) / 80)
  for (const p of upper) add(p.at, p.rise * p.level)
  return z >= 3 && Math.hypot(x, y) > 0.25 * z ? (Math.atan2(y, x) * step) / (2 * Math.PI) : 0
}

// 取每一格真实的中高音和声。压掉相邻半音的频谱泄漏，避免将强基音的泛音当成一整套新和弦。
function colorAt(signal: Float32Array, at: number, step: number) {
  const span = Math.min(295, step * 1.25)
  const sample = spectrum(signal, at - span * 0.12, span)
  const magnitude = Array.from({ length: 52 }, (_, i) => sample(440 * 2 ** ((i + 37 - 69) / 12)))
  const color = new Float32Array(12)
  for (let i = 1; i < magnitude.length - 1; i++) {
    const focus = magnitude[i]! - 0.39 * (magnitude[i - 1]! + magnitude[i + 1]!)
    if (focus > 0.0009) color[(i + 37) % 12]! += focus ** 0.72
  }
  const max = Math.max(0.001, ...color)
  return color.map((x) => x / max)
}

export function marks(
  grid: number,
  step: number,
  signal: Float32Array,
  low: Timed[],
  rhythm: Drum[],
  upper: { out: Pulse[]; all: Float32Array; reference: number },
) {
  const phase = phaseOf(step, low, rhythm, upper.out)
  let bass = 0,
    head = 0
  const result: Mark[] = []
  for (let i = 0; i < grid; i++) {
    const goal = step * i + phase
    const radius = Math.min(80, step * 0.4)
    while (low[bass] && low[bass]![0] + low[bass]![1] < goal + 45) bass++
    const line = low[bass]
    const key = line && line[0] < goal + 0.48 * step ? line[2] : undefined
    const pluck = line && Math.abs(line[0] - goal) < radius ? line : undefined
    while (upper.out[head] && upper.out[head]!.at < goal - radius) head++
    let closest = goal,
      rise = 0
    for (let j = head; j < upper.out.length && upper.out[j]!.at <= goal + radius; j++) {
      const q = upper.out[j]!
      const weight = q.level * q.rise * (1 - (0.48 * Math.abs(goal - q.at)) / radius)
      if (weight > rise) {
        closest = q.at
        rise = weight
      }
    }
    const clear = rise > 0.075
    const weight = pluck ? Math.max(rise, pluck[3] / 110) : rise
    // 低音的提前进拍不能直接当作右手的起音。缺少中高音证据时只轻微跟随。
    const at = Math.max(
      0,
      Math.round(clear ? closest : pluck ? goal + 0.28 * (pluck[0] - goal) : goal),
    )
    const amount = power(upper.all, at, at + 0.83 * step)
    const volume = clamp(amount / upper.reference, 0, 1.25)
    result.push({
      at,
      power: amount < 0.0018 ? 0 : volume,
      rise,
      weight,
      low: key,
      color: colorAt(signal, at, step),
    })
  }
  return result
}

const chordNames = Object.keys(voicings) as Chord[]
const tones = (name: Chord) => voicings[name].slice(1).map((m) => m % 12)
// 只有持续低音和上方和声一起支持才改动三和弦。一颗经过低音、缺三音
// 或新旧和弦共用的持续音不能单独触发换和弦。
export function estimate(group: Mark[], old: Chord) {
  const low = new Float32Array(12),
    upper = new Float32Array(12)
  let total = 0
  for (const m of group) {
    if (m.low) low[m.low % 12]!++
    if (m.power < 0.05) continue
    const w = Math.sqrt(m.power)
    m.color.forEach((v, i) => {
      upper[i]! += v * w
    })
    total += w
  }
  if (total < 0.6) return old
  const u = upper.map((v) => v / total)
  const held = low.indexOf(Math.max(...low))
  const supported = low[held]! >= 3
  const score = (chord: Chord) => {
    const root = voicings[chord][0] % 12,
      third = (root + (chord.endsWith('m') ? 3 : 4)) % 12,
      fifth = (root + 7) % 12
    const leg =
      supported && root === held ? 0.65 : supported && tones(chord).includes(held) ? 0.25 : 0
    return (
      leg +
      u[root]! +
      u[third]! +
      0.84 * u[fifth]! +
      0.28 * Math.min(u[root]!, u[third]!, u[fifth]!)
    )
  }
  const prior = score(old)
  let best = old
  for (const name of chordNames) if (score(name) > score(best)) best = name
  if (best === old || score(best) < prior + (supported ? 0.33 : 0.61)) return old
  const triad = tones(best)
  if (supported && !triad.includes(held)) return old
  const strong = triad.filter((k) => u[k]! > 0.29)
  if (strong.length < 2 || (!supported && strong.length < 3)) return old
  const changed = triad.filter((k) => !tones(old).includes(k))
  return changed.some((k) => u[k]! > 0.42) ? best : old
}
