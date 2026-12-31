import { inserted, steps, sustain } from './connections.ts'
import type { Phrasing } from '../../../src/library/phrasing'
import { frame, measure, type Voice, type Measurements } from './frames.ts'
import { leadNotes } from './lead.ts'
import { position } from './focus.ts'
export type { Measurements }

type Note = Phrasing[number]

// 音素模型只提供候选起声。每个峰只用一次，真实的元音起点由原始音量回升决定。
function attacks(v: Voice) {
  const out: { at: number; strength: number; change: boolean }[] = []
  const p = v.syllables
  for (let i = 0; i < p.length; i += 3) {
    if (p[i]! < 0.2) continue
    let best = i
    while (i + 3 < p.length && p[i + 3]! >= 0.2) {
      i += 3
      if (p[i]! > p[best]!) best = i
    }
    const at = Math.max(0, (best / 3) * 20 - 10)
    const target = v.range(at, at + 95).high
    let t = at
    while (t < at + 45 && (v.level[frame(t)] ?? -100) < target - 9) t += 5
    if (t + 60 < v.duration)
      out.push({ at: t, strength: p[best]!, change: !!v.changes?.[best / 3] })
  }
  return out
}

// 短促的滑入或重叠帮唱没有形成独立的稳定音时，保留字头，落在后一个主音。
function landings(v: Voice, input: Phrasing) {
  const out: Phrasing = []
  for (let i = 0; i < input.length; i++) {
    const [a, b, k, velocity] = input[i]!
    const next = input[i + 1]
    if (next && next[0] - b <= 28 && b - a <= 210 && next[1] - next[0] >= 85 && k !== next[2]) {
      const left = v.center(a, b, k),
        right = v.center(next[0], next[1], next[2])
      const at = v.attack(a),
        to = v.attack(next[0])
      const mic = v.direct && position(v.direct, a, b, k)
      const after = v.direct && position(v.direct, next[0], next[1], next[2])
      // 帮唱与新字头交叠，初稿沿用了远处声部的音高，几十毫秒后才落在主唱上。
      const pickup =
        b - a <= 125 &&
        left.near < 30 &&
        mic &&
        mic.fit < 30 &&
        after &&
        after.fit >= 64 &&
        at.on > 0.48 &&
        to.on < 0.38 &&
        to.dip < 4 &&
        (Math.abs(k - next[2]) >= 6 || right.near > 70)
      const glide =
        Math.abs(k - next[2]) <= 3 &&
        at.on > 0.42 &&
        to.on < 0.34 &&
        to.off < 0.52 &&
        to.dip < 4 &&
        right.near > Math.max(85, left.near * 1.42) &&
        left.near < 85 &&
        (left.stable < 70 || left.near < 45) &&
        (!mic || mic.fit < 80)
      if (pickup || glide) {
        out.push([a, next[1], next[2], next[3]])
        i++
        continue
      }
    }
    out.push([a, b, k, velocity])
  }
  return out
}

function clean(v: Voice, input: Phrasing) {
  const notes: Phrasing = []
  for (const [i, original] of input.entries()) {
    const current: Note = [...original]
    const [a, b, key] = current
    const left = notes.at(-1),
      right = input[i + 1]
    const s = v.center(a, b, key)
    const { on, dip, off } = v.attack(a)
    const mic = v.direct && position(v.direct, a, b, key)
    if (s.high < v.floor || (!s.clear && !s.weak && s.high < v.floor + 7)) continue
    const brief = b - a <= 170
    const jump = Math.abs((left?.[2] ?? key) - key)
    const returns = right && left && Math.abs(right[2] - left[2]) <= 3
    const unsupported = s.near + s.weak < 30 && s.stable < 40 && (!mic || mic.fit < 30)
    if (
      brief &&
      unsupported &&
      b - a < 110 &&
      on < 0.25 &&
      s.clear < 25 &&
      (s.clear === 0 || dip < 5)
    )
      continue
    if (
      a - (left?.[1] ?? 0) < 70 &&
      brief &&
      unsupported &&
      (on < 0.26 || s.clear < 20) &&
      (jump >= 6 || s.high < v.floor + 10 || (right && Math.abs(right[2] - key) >= 6))
    )
      continue
    if (left && a - left[1] <= 25 && on < 0.17 && dip < 5) {
      const same = key === left[2]
      const before = v.center(Math.max(left[0], a - 130), a, left[2])
      const after = v.center(a, Math.min(b, a + 130), key)
      const continuous =
        before.clear >= 65 && after.clear >= 60 && Math.abs(before.median - after.median) < 0.66
      const steady =
        before.near >= 110 &&
        after.near >= 110 &&
        Math.abs(before.median - after.median) < 0.08 &&
        dip < 0.45
      const repeated =
        same &&
        continuous &&
        off < 0.44 &&
        on < 0.08 &&
        (b - a < 145 || left[1] - left[0] < 135 || steady)
      const tail = jump === 1 && continuous && (s.near < 60 || before.near < 55) && off < 0.38
      const spill = brief && returns && jump >= 6 && s.near < 50 && s.stable < 55
      if (repeated || tail || spill) {
        left[1] = b
        continue
      }
    }
    notes.push(current)
  }
  return notes
}

function release(v: Voice, at: number, limit: number) {
  let last = at
  for (let t = at; t < limit; t += 5) {
    const i = frame(t)
    if (v.confidence[i]! > 0.45 && v.level[i]! >= v.floor) last = t + 5
    if (t - last > 65) break
  }
  return Math.min(limit, last)
}

// 落键应对着字头。连唱时旧谱常把它放在元音滑到新音高的位置。
// 按峰值从强到弱一对一配对，已有独立起声或持续稳定音高时不跨过去。
function align(v: Voice, notes: Phrasing, peaks: ReturnType<typeof attacks>) {
  const used = new Set<number>()
  for (const { at, strength } of [...peaks].sort((a, b) => b.strength - a.strength)) {
    if (strength < 0.4) break
    let lo = 0,
      hi = notes.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (notes[mid]![0] < at) lo = mid + 1
      else hi = mid
    }
    let chosen = -1,
      weight = 0
    for (const i of [lo - 1, lo]) {
      const n = notes[i]
      if (!n || used.has(i) || n[1] - at < 75) continue
      const distance = Math.abs(at - n[0])
      if (distance > 140) continue
      const left = notes[i - 1]
      if (left && at - left[0] < 90) continue
      const evidence = v.attack(n[0])
      const closeness = 1 - distance / 160
      const fit = v.center(at, Math.min(at + 180, n[1]), n[2])
      const score =
        closeness +
        (fit.near + fit.weak >= 65 ? 0.25 : 0) -
        (distance > 75 && evidence.on > 0.45 ? 0.55 : 0)
      if (score > weight) {
        chosen = i
        weight = score
      }
    }
    if (chosen < 0) continue
    const n = notes[chosen]!,
      prev = notes[chosen - 1]
    const a = n[0],
      margin = Math.abs(at - a)
    if (margin < 30) {
      used.add(chosen)
      continue
    }
    const old = v.attack(a)
    if (margin > 65 && (strength < 0.48 || old.on > strength * 0.6 || old.dip > 5)) continue
    const meet = v.attack(at)
    const edge = v.center(Math.min(a, at), Math.max(a, at), n[2])
    if (at < a && margin > 60) {
      let voiced = 0
      for (let k = frame(at); k < frame(a); k++) if (v.pitch[k]) voiced += 5
      // 只听到辅音或乐队瞬态时不能把真正的第一声提前到气口。
      if (voiced < Math.min(45, margin * 0.5)) continue
    }
    if (at > a) {
      const sounding = edge.near + edge.weak > margin * 0.56
      const direct = v.direct && position(v.direct, a, at, n[2])
      // 辅音检测有时落在元音上。原轨或中央人声已经唱稳就保留旧起点。
      if (
        (sounding && meet.dip < 5) ||
        (direct && direct.fit >= Math.max(26, margin * 0.66) && direct.loss < 6)
      )
        continue
    }
    if (
      at < a &&
      prev &&
      prev[2] !== n[2] &&
      edge.near + edge.weak < margin * 0.22 &&
      v.center(at, a, prev[2]).near > margin * 0.65 &&
      meet.dip < 3.5
    )
      continue
    if (margin <= 65 && (strength < 0.55 || (meet.dip < 3 && edge.near > margin * 0.5))) continue
    // 不让较早的辅音覆盖前一字已经唱稳的元音，也不把清晰的新音推迟。
    if (prev?.[2] !== n[2]) {
      const oldKey = at < a ? prev?.[2] : n[2],
        newKey = at < a ? n[2] : prev?.[2]
      let lost = 0
      for (let k = frame(Math.min(a, at)); k < frame(Math.max(a, at)); k++) {
        const f = v.pitch[k]!
        if (oldKey && f && Math.abs(f - oldKey) < 0.65 && (!newKey || Math.abs(f - newKey) > 0.78))
          lost += 5
      }
      if (lost > 15) continue
    }
    if (at > a && prev && a - prev[1] < 26) prev[1] = release(v, prev[1], at)
    if (at < a && prev && prev[1] > at) prev[1] = at
    n[0] = at
    used.add(chosen)
  }
}

// 额外起声必须在原始人声中稳定存在。保留没唱的间隙，禁止对整句按拍点量化。
function recover(v: Voice, notes: Phrasing) {
  const peaks = attacks(v)
  align(v, notes, peaks)
  let j = 0
  for (const [i, { at, strength, change }] of peaks.entries()) {
    while (j < notes.length && notes[j]![0] < at) j++
    const left = notes[j - 1],
      right = notes[j]
    const before = left ? at - left[0] : Infinity
    const after = right ? right[0] - at : Infinity
    if (Math.min(before, after) < 92 || strength < 0.38) continue
    const limit = Math.min(v.duration, right?.[0] ?? Infinity, peaks[i + 1]?.at ?? Infinity)
    const stop = left && at < left[1] ? left[1] : release(v, at, limit)
    if (stop - at < 80) continue
    const s = v.center(at, Math.min(stop, at + 245))
    if (s.stable < 55 || s.share < 0.47 || s.high < v.floor + 7) continue
    let key = Math.round(s.median)
    if (left && at < left[1] && Math.abs(key - left[2]) === 1) {
      // 连唱时颤音越过半音中线，不等于换了键。
      const still = v.center(at, Math.min(stop, at + 420), left[2])
      const settles = v.center(at + 100, Math.min(stop, at + 420), key).near >= 110
      if (!settles && Math.abs(s.median - left[2]) < 0.76 && still.near >= still.clear * 0.44)
        key = left[2]
      else if (!settles && s.stable < 90 && strength < 0.6) continue
    }
    if (v.direct) {
      const focus = position(v.direct, at, Math.min(stop, at + 200), key)
      if (focus.fit < 48 || focus.loss > 9) continue
    }
    const { dip, off } = v.attack(at)
    const changed =
      change &&
      off >= 0.42 &&
      left &&
      at < left[1] &&
      left[2] === key &&
      before >= 150 &&
      stop - at >= 150 &&
      v.peak(at + 20, at + 100, 2) > 0.86 &&
      v.center(at - 140, at - 20, key).near >= 70
    const newAttack = changed || strength >= 0.54 || off >= 0.44 || dip >= 4
    if (!newAttack || (!changed && strength < 0.5 && dip < 4)) continue
    // 提前把滑向下一字的过程当成了落键。把原来这次移到实际字头，
    // 不在同一个很短的滑音里再加一个键。
    if (
      left &&
      before < 170 &&
      at < left[1] - 45 &&
      v.attack(left[0]).on < 0.15 &&
      v.center(left[0], at, left[2]).near < 75
    ) {
      const prior = notes[j - 2]
      if (prior && left[0] - prior[1] < 25) prior[1] = release(v, prior[1], at)
      left[0] = at
      left[2] = key
      continue
    }
    if (Math.min(before, after) < 145 && strength < 0.72) continue
    if (left && at < left[1] && stop - at < 125) continue
    if (left && at < left[1]) {
      const prior = v.center(Math.max(left[0], at - 180), at, left[2])
      // 初稿可能错键。原声在候选起音前后仍是同一个稳定音时，
      // 即便谱上键位不同，也不能让单个起声峰独自触发连击。
      const same = prior.stable >= 70 && prior.share > 0.6 && Math.abs(prior.median - key) < 0.55
      if (!changed && (left[2] === key || same)) {
        if (strength < 0.57 && (off < 0.58 || dip < 5)) continue
        if (dip < 2.5 && (strength < 0.58 || off < 0.42)) continue
      }
      if (prior.clear < 50 && before < 165) continue
      if (prior.near < 45 && before < 135) continue
      left[1] = at
    }
    notes.splice(j, 0, inserted(v, at, stop, key))
    j++
  }
}

function correct(v: Voice, notes: Phrasing) {
  for (const note of notes) {
    const [start, end, key] = note
    const s = v.center(start, end, key)
    const target = Math.round(s.median)
    if (
      target === key ||
      s.stable < Math.min(80, (end - start) * 0.5) ||
      s.stable < 45 ||
      s.share < 0.51 ||
      Math.abs(s.median - key) < 0.73
    )
      continue
    const leap = Math.abs(target - key) > 2
    if (
      leap &&
      (s.near + s.weak >= 40 ||
        s.share < 0.74 ||
        s.clear < 95 ||
        (s.clear < 0.75 * (end - start) && Math.abs(target - key) !== 12))
    )
      continue
    if (s.near + s.weak > s.stable * 0.67 && (s.share < 0.72 || Math.abs(s.median - key) < 0.68))
      continue
    if (v.direct) {
      const focus = position(v.direct, start, end, target)
      if (focus.fit < Math.min(120, (end - start) * 0.5) || focus.loss > 8) continue
    }
    note[2] = target
  }
}

export function traceVoice(data: Measurements, source: Phrasing) {
  const voice = measure(data)
  if (voice.voiced < 8) return { notes: source, voice, verified: false }
  const candidates = landings(voice, leadNotes(voice, source))
  // 先拆出独立起声，防止长音吞掉前面的短音。按新边界分别纠音后，
  // 再检查同键是否真的起了两次。初稿里几毫秒的间隔本身不是合音依据。
  recover(voice, candidates)
  correct(voice, candidates)
  const notes = clean(voice, candidates)
  steps(voice, notes)
  sustain(voice, notes)
  if (!notes.length || notes.length > 8000) throw new Error('可用人声音符数量异常')
  return { notes, voice, verified: true }
}
