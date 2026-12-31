import { voicings, type Chord } from '../../../../src/library/score/arrangement'
import { attackTime } from './spectrum'
import { clamp } from './attacks'
import { estimate, type Mark } from './harmonic'
import type { vocalScore } from '../../../../src/transcribe/pipeline/vocalScore'
type Bar = ReturnType<typeof vocalScore>['sections'][number]['bars'][number]
export type Stroke = [slot: number, at: number, key: number]
export type Comp = [at: number, duration: number, chord: Chord, level: number]

type Choice = {
  hand: Stroke
  bar: number[]
  chord: Chord
  mark: Mark
  first: boolean
  start: boolean
}

// 整句选择手位。原曲上声部和强拍低音决定主要音级；当前这一步要给
// 后面的换和弦留出空间，避免就近取一个音后被迫大跳或同键空转。
function phrase(keys: Choice[]) {
  let frontier: { key: number; score: number; from: number }[] = []
  const path: (typeof frontier)[] = []
  for (const { chord, mark: m, first, start } of keys) {
    const root = voicings[chord][0] + 12
    const tones = voicings[chord].slice(1).map((n) => n % 12)
    const current: typeof frontier = []
    for (let key = 46; key <= 69; key++) {
      if (!tones.includes(key % 12)) continue
      const bass = m.low !== undefined && m.low % 12 === key % 12
      const anchor = first ? (bass ? 1.55 : key % 12 === root % 12 ? 1 : 0) : 0
      const place = 0.048 * Math.abs(key - (first ? root : root + 4))
      const sound = m.color[key % 12]!
      const local = anchor + 1.58 * sound - place
      let score = -Infinity,
        from = -1
      for (const [j, prior] of frontier.entries()) {
        const d = Math.abs(key - prior.key)
        const reach = 0.25 * Math.max(0, d - 7) + 0.024 * d + (d === 12 ? 0.62 : 0)
        const repeat = d ? 0 : (first ? 0.77 : 1.16) + (m.rise < 0.18 ? 0.42 : 0)
        const candidate = prior.score - (start ? 0 : repeat + reach)
        if (candidate > score) {
          score = candidate
          from = j
        }
      }
      current.push({ key, score: local + (from < 0 ? 0 : score), from })
    }
    frontier = current
    path.push(current)
  }
  let j = 0
  for (const [i, item] of frontier.entries()) if (item.score > frontier[j]!.score) j = i
  for (let i = keys.length - 1; i >= 0; i--) {
    const { hand, bar } = keys[i]!
    const note = path[i]![j]!
    hand[2] = bar[hand[0] % 8] = note.key
    j = note.from
  }
}
function touch(v: number, m: Mark) {
  const mix = 0.72 * m.power + 0.28 * m.weight
  return Math.round(clamp(0.53 * v + 9 + 23 * Math.sqrt(mix), 32, 84))
}

function strength(m: Mark) {
  return Math.max(m.power, m.low ? 0.28 : 0)
}

function strokePattern(bar: Bar, grid: Mark[], index: number, step: number) {
  const shift = bar.beatOffset
  const s = bar.strum!.slice()
  for (let j = 0; j < 8; j++) {
    const m = grid[index + j]!
    if (strength(m) < 0.05) {
      if (s[j]! > 0 || s[j] === -1) s[j] = 0
      continue
    }
    if (s[j]! <= 0) continue
    const target = grid[index + j + 1]
    const pulse = j - shift
    // 弱拍上的实奏切分可替代一次缺乏起音的例行拨弦，不能移动
    // 小节低音、换和弦或已有的下一次落键。
    if (
      (pulse === 2 || pulse === 6) &&
      j + 1 < 8 &&
      s[j + 1] === -1 &&
      s[j + 2] !== 0 &&
      target &&
      target.weight > 0.44 &&
      m.weight < 0.11 &&
      strength(target) > 0.09 &&
      target.at - m.at > step * 0.58 &&
      s[j - 1] !== 0 &&
      s[j - 1] !== undefined
    ) {
      s[j + 1] = s[j]!
      s[j] = -1
      j++
    }
  }
  // 遇到静音立即收住，不能跨过休止符续前音。
  for (let j = 1; j < 8; j++) if (s[j - 1] === 0 && s[j] === -1) s[j] = 0
  return s
}

export function playAlong(
  bars: Bar[],
  grid: Mark[],
  step: number,
  duration: number,
  harmony: Float32Array,
) {
  let last = -Infinity,
    prior: Chord | undefined
  const hand: Stroke[] = [],
    chord: Comp[] = [],
    choices: Choice[] = []
  for (const [i, bar] of bars.entries()) {
    const start = i * 8,
      beat = start + bar.beatOffset
    let [a, b] = bar.symbol.split('/') as [Chord, Chord?]
    b ??= a
    if (!bar.strum?.some((v) => v > 0)) {
      last = -Infinity
      prior = b
      continue
    }
    if (bar.pattern === 'loop') {
      const first = estimate(grid.slice(beat, beat + 4), a)
      const second = estimate(grid.slice(beat + 4, beat + 8), b)
      const same = a === b
      a = first
      b =
        same && first !== second && grid.slice(beat + 4, beat + 8).every((m) => !m.low)
          ? first
          : second
      bar.symbol = a === b ? a : a + '/' + b
      bar.strum = strokePattern(bar, grid, start, step)
      const fingers = Array<number>(8).fill(0)
      for (let j = 0; j < 8; j++) {
        const v = bar.strum[j]!
        if (v <= 0) continue
        const slot = start + j,
          offset = slot - beat
        const m = grid[slot]!
        const name = offset < 0 ? (prior ?? a) : offset < 4 ? a : b
        const first = offset === 0 || (offset === 4 && a !== b)
        bar.strum[j] = touch(v, m)
        const startPhrase = slot - last > 8
        last = slot
        const at = clamp(
          attackTime(harmony, m.at, step),
          Math.max(Math.ceil(Math.max(start, slot - 0.57) * step), (hand.at(-1)?.[1] ?? -50) + 50),
          Math.round((slot + 0.24) * step),
        )
        const stroke: Stroke = [slot, at, 0]
        choices.push({
          hand: stroke,
          bar: fingers,
          chord: name,
          mark: m,
          first,
          start: startPhrase,
        })
        hand.push(stroke)
      }
      bar.pattern = fingers
    } else last = -Infinity
    prior = b
    if (!bar.strum.some((v) => v > 0)) continue
    for (const offset of [0, 4]) {
      const t = beat + offset
      const group = grid.slice(t, t + 4)
      const name = offset ? b : a
      const initial = group.findIndex((m) => m.power > 0.09)
      if (initial < 0) continue
      const m = group[initial]!
      const at = m.at
      const end = Math.min(duration, Math.round((t + 4) * step), grid[t + 4]?.at ?? Infinity)
      const amount = group.reduce((s, q) => s + q.power, 0) / group.length
      if (end - at < 100 || amount < 0.055) continue
      const previous = chord.at(-1)
      // 保持原曲长和弦。没有新的起音时不按固定拍点反复敲和弦。
      if (
        previous &&
        previous[2] === name &&
        previous[0] + previous[1] >= at - 0.67 * step &&
        m.rise < 0.14
      ) {
        previous[1] = Math.round(end - previous[0] - 0.24 * step)
        continue
      }
      const level = Math.round(clamp(24 + 52 * amount ** 0.58 + 15 * m.rise, 25, 93))
      chord.push([at, Math.max(75, Math.round(end - at - 0.26 * step)), name, level])
    }
  }
  phrase(choices)
  return { chord, hand }
}
