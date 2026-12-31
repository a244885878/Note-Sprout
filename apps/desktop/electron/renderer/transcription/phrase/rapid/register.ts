import type { Phrasing } from '../../../../../src/library/score/phrasing'
import {
  frame,
  keyLevels,
  pitchFrame,
  type Measurements,
  type Voice,
} from '../../analysis/frames.ts'
import { periodicity } from '../../analysis/periodicity.ts'
import { position } from '../../analysis/focus.ts'
import { heldVowel, newSyllable } from '../articulation.ts'

type Note = Phrasing[number]

// 低音的第二谐波也会让两路基频一起跳高。只有在有疑问的几个周期内
// 比较两次延迟，检查波形每次都重复，还是长短两段交替重复。
function fundamental(pcm: Int16Array, ms: number, pitch: number, up: boolean) {
  const period = 22050 / (440 * 2 ** ((pitch - 69) / 12))
  const short = up ? period : period / 2
  const width = Math.max(396, Math.round(short * 5))
  const start = Math.round(ms * 22.05 - width / 2 - short)
  if (start < 0 || start + width + Math.round(2 * short) > pcm.length) return false
  const half = periodicity(pcm, start, width, Math.round(short))
  const full = periodicity(pcm, start, width, Math.round(2 * short))
  return up ? half >= 0.7 && full - half < 0.15 : full >= 0.7 && full - half > 0.32
}

// 一次短暂的声部切换可能跨过换字。每一音分别核对，不允许前一音
// 的证据代替下一音。没有中央声道时要求混合人声的神经基频也同意。
function supported(v: Voice, data: Measurements, note: Note, target: number) {
  const [a, b, key] = note,
    duration = b - a
  if (duration < 85 || duration > 310 || target < 30 || target > 85) return false
  // 很强的第二谐波也能通过周期检查。原键有独立字头时，
  // 即便两个键同时起声，也保留混合声持续支持的原音。
  const attacked = v.struck(a, key, true)
  if (attacked && !v.struck(a, target)) return false
  const { own, extra } = keyLevels(v.polyphony!, a, b, target, key)
  if (own < 0.26 || own - extra < 0.04 || v.center(a, b, key).near >= 20) return false
  if (v.direct && position(v.direct, a, b, target, 0.5).loss > 8) return false
  const lead = v.direct?.swift ?? data.swift
  let mixed = 0,
    original = 0,
    run = 0,
    best = 0,
    both = 0,
    confirmed = 0
  for (let i = frame(a); i < frame(b); i++) {
    const p = v.world[i]! / 100,
      j = 2 * Math.round((i * 5) / 16)
    const q = lead[j]!,
      voiced = lead[j + 1]! >= 0.5
    if (data.swift[j + 1]! >= 0.5 && Math.abs(data.swift[j]! - key) < 0.7) mixed += 5
    if ((voiced && Math.abs(q - key) < 0.7) || Math.abs(p - key) < 0.7) original += 5
    if (
      !voiced ||
      Math.abs(q - target) >= 0.7 ||
      Math.abs(p - target) >= 0.7 ||
      Math.abs(p - q) > 0.52 ||
      v.level[i]! < v.floor + 5
    ) {
      run = 0
      continue
    }
    both += 5
    run += 5
    best = Math.max(best, run)
    if (fundamental(data.pcm, i * 5, p, target > key)) confirmed += 5
  }
  return (
    !(attacked && mixed >= duration * 0.5) &&
    original < 25 &&
    best >= 40 &&
    both >= Math.max(55, duration * 0.28) &&
    confirmed >= Math.max(45, both * 0.6)
  )
}

// 纠正八度后正好和相邻键重合时，真实的换字仍要再起。
// 只有同一元音、同键持续激活和原声周期都连贯时才接成一音。
function linked(v: Voice, left: Note, right: Note) {
  const at = right[0],
    key = right[2]
  if (left[2] !== key || left[1] !== at || v.struck(at, key)) return false
  const { on, off, dip } = v.attack(at),
    i = Math.round(at / 20)
  if (
    on >= 0.13 ||
    off >= 0.25 ||
    dip >= 3 ||
    v.articulation?.[i] === newSyllable ||
    v.changes?.[i]
  )
    return false
  for (let j = i - 1; j <= i + 1; j++) if ((v.syllables[j * 3 + 2] ?? 0) < 0.9) return false
  for (let j = pitchFrame(at - 38); j <= pitchFrame(at + 38); j++)
    if ((v.polyphony![j * 88 + key - 21] ?? 0) < 0.48 * 255) return false
  return v.continuousTone(at, key)
}

export function repairOctaves(v: Voice, data: Measurements, notes: Phrasing) {
  if (!v.polyphony) return notes
  const changed = new Set<number>()
  for (let i = 1; i + 1 < notes.length; i++) {
    const left = notes[i - 1]!,
      first = notes[i]!
    if (first[0] - left[1] > 35 || Math.abs(first[2] - left[2]) < 8 || changed.has(i - 1)) continue
    const step = left[2] > first[2] ? 12 : -12
    const end = notes[i + 1]![2] === first[2] ? i + 1 : i
    const last = notes[end]!,
      right = notes[end + 1]
    if (!right || right[0] - last[1] > 35 || (end !== i && last[0] - first[1] > 25)) continue
    const target = first[2] + step
    if (
      Math.abs(left[2] - target) > 5 ||
      Math.abs(right[2] - target) > 5 ||
      Math.abs(right[2] - last[2]) < 8
    )
      continue
    const before = v.center(Math.max(left[0], left[1] - 200), left[1], left[2])
    const after = v.center(right[0], Math.min(right[0] + 200, right[1]), right[2])
    if (Math.max(before.near, after.near) < 65) continue
    if (!supported(v, data, first, target) || (end !== i && !supported(v, data, last, target)))
      continue
    first[2] = last[2] = target
    changed.add(i)
    changed.add(end)
    i = end
  }
  if (!changed.size) return notes
  const out: Phrasing = []
  for (const [i, n] of notes.entries()) {
    const prev = out.at(-1)
    if (prev && (changed.has(i) || changed.has(i - 1)) && linked(v, prev, n)) prev[1] = n[1]
    else out.push(n)
  }
  return out
}

// 两个声部从字头就同时存在。混合声道中较强的和声收掉后，
// 单音高模型才跳回主唱。必须能从原声和中央声部听到同一个键跨过交界。
export function sharedOnset(v: Voice, prev: Note, next: Note) {
  const [a, b, old] = prev,
    [at, end, key] = next
  const span = b - a
  const index = Math.round(at / 20)
  if (
    !v.direct ||
    !v.polyphony ||
    span < 90 ||
    span > 220 ||
    at - b > 10 ||
    end - at < 100 ||
    v.articulation?.[index] !== heldVowel ||
    v.changes?.[index] ||
    v.struck(at, key) ||
    v.struck(a, old, true) ||
    !v.struck(a, key)
  )
    return false
  const { on, off, dip } = v.attack(at)
  if (on > 0.12 || off > 0.25 || dip > 3 || v.interrupted(b - 15, at + 15)) return false
  const prior = position(v.direct, a, b, key, 0.5)
  if (prior.fit < span * 0.55 || position(v.direct, a, b, old, 0.5).fit >= 30) return false
  const right = Math.min(end, at + 135)
  const later = position(v.direct, at, right, key, 0.5)
  if (later.loss > 8 || later.fit < 70 || v.center(at, right, key).near < 65) return false
  // 中央声部在叠唱时可能只剩一小部分。此时必须能在未经声部
  // 筛选的原声上独立确认目标周期占优，不能单靠残余基频吞并一键。
  const current = v.periodFit(a, b, old),
    target = v.periodFit(a, b, key)
  if (current > 0.6 && current > target + 0.15) return false
  if (prior.loss > 8 && (prior.level < v.floor || target < 0.5 || target - current < 0.2))
    return false
  let together = 0
  for (let i = frame(a); i < frame(b); i++) {
    const raw = v.world[i]! / 100
    if (Math.abs(raw - old) < 0.68 && v.level[i]! > v.floor + 6) return false
    const j = Math.round((i * 5) / 16) * 2
    if (
      Math.abs(raw - key) < 0.68 &&
      v.direct.swift[j + 1]! >= 0.5 &&
      Math.abs(v.direct.swift[j]! - key) < 0.7
    )
      together += 5
  }
  return together >= Math.max(45, span * 0.35)
}
