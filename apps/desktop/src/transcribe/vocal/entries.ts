import { innerAttacks, keyEvidence, linkedSpan, possibleDisplacement } from '../pitch/keyEvidence'
import type { Onset } from '../pitch/pitch'
import { glideColor, nasalOpening, vowelBoundary } from './vowel'
import { strongerEntry } from '../layers/unison'

const tick = (seconds: number) => Math.round(seconds * 100)

// 换键的位置必须由本次录音支持。连续基频容易在和声之间切换，
// 同时还会把滑入的最低点当成一个音，挤掉元音末尾真正的短音。
export function alignEntries(
  notes: Onset[],
  step: number,
  map: Uint8Array,
  raw: (i: number) => number,
  confidence: (i: number) => number,
  pitch: Float32Array,
  pcm: Float32Array,
  scale: (key: number) => number,
) {
  const near = (i: number, key: number) => confidence(i) > 0.55 && Math.abs(raw(i) - key) < 0.55
  function count(a: number, b: number, key: number) {
    let frames = 0
    for (let i = a; i < b; i++) if (near(i, key)) frames++
    return frames
  }

  // 滑音落点可能比整段中值高或低半音。只有调性明确、目标音在
  // 原声中达到过、两套分析都能确认时才改键，保护唱稳的变化音。
  function landing(n: Onset) {
    if (scale(n.midi) || n.end - n.start > 0.5) return n
    const current = keyEvidence(map, n.midi, n.start, n.end)
    if (!current) return n
    const a = tick(n.start),
      b = tick(n.end)
    let run = 0
    for (let i = a; i < b; i++) {
      if (confidence(i) > 0.65 && Math.abs(raw(i) - n.midi) < 0.36) {
        if (++run >= 11) return n
      } else run = 0
    }
    for (const key of [n.midi - 1, n.midi + 1]) {
      if (scale(key) < 0.4) continue
      for (let i = a; i <= b - 7; i++) {
        if (count(i, i + 7, key) < 5) continue
        const target = keyEvidence(map, key, i / 100, (i + 7) / 100)
        if (
          target &&
          target.mean > 0.48 &&
          target.peak > Math.max(0.52, current.peak - 0.06) &&
          target.onset > 0.68 &&
          target.onset > current.onset - 0.09
        )
          return { ...n, midi: key }
      }
    }
    return n
  }

  // 相邻两个字有时被归在较长的后一个音上。两边都有接近八分音符的
  // 时值，且前一个键在换字后明显消退，才考虑分开。持续的和声不算。
  function neighbor(n: Onset, at: number) {
    const first = at - tick(n.start)
    const last = tick(n.end) - at
    const beat = step * 100
    if (Math.min(first, last) < Math.max(16, beat * 0.75) || Math.max(first, last) > beat * 1.35)
      return
    const from = (at - 16) / 100
    const to = (at - 2) / 100
    const current = keyEvidence(map, n.midi, from, to)
    for (const key of [n.midi - 1, n.midi + 1]) {
      if (count(at - 16, at - 2, key) < 6) continue
      const head = keyEvidence(map, key, from, to)
      if (!head || head.mean <= Math.max(0.45, (current?.mean ?? 0) + 0.08) || head.peak <= 0.55)
        continue
      // 起音有时早于元音。前后两个窗口已由各自主键确认模型覆盖，
      // 同一窗口内另一键没有输出表示它已消失。
      const onset = Math.max(head.onset, keyEvidence(map, key, n.start, to)?.onset ?? 0)
      const tail = keyEvidence(map, key, at / 100, (at + 12) / 100)
      if (onset > 0.56 && (tail?.mean ?? 0) < head.mean * 0.45) return key
    }
  }

  // 要求另一次起音、元音变化和两侧的持续发声同时成立。
  // 单有呼吸、渐强或连贯的滑音都不再敲键。
  function linked(n: Onset) {
    if (!linkedSpan(n, step)) return
    const key = n.midi
    const a = tick(n.start),
      b = tick(n.end)
    for (const at of innerAttacks(map, n, Math.max(0.13, step * 0.62))) {
      const held = count(at, Math.min(at + 17, b), key)
      if (held < 8) continue
      const right = keyEvidence(map, key, at / 100, (at + 12) / 100)
      if (!right || right.mean < 0.51) continue
      if (held >= 12 && right.mean > 0.6 && right.onset > 0.69) {
        const first = neighbor(n, at)
        if (
          first &&
          glideColor(pcm, at, raw) > 0.24 &&
          (vowelBoundary(pcm, key, at)?.change ?? 0) > 0.2
        )
          return { time: at / 100, first }
      }

      const before = count(Math.max(a, at - 17), at, key)
      if (before < 12) continue
      const left = keyEvidence(map, key, (at - 12) / 100, at / 100)
      if (!left || left.mean < 0.51) continue
      const opening = nasalOpening(pcm, a, at)
      if (opening === 'initial') continue
      if (opening === 'reopened' && before >= 14 && at - a >= 28 && b - at >= 22)
        return { time: at / 100, first: key }
      if (held < 12) continue
      const edge = vowelBoundary(pcm, key, at)
      if (!edge || edge.change < 0.28 || glideColor(pcm, at, raw) < 0.25) continue
      // 模型的起音峰和换字位置可能错开。折中后的落键处也要听得到
      // 元音变化，避免在同一长音里因短时泛音波动再敲一次。
      const split = Math.round((edge.at + at) / 2)
      if (split !== at && (vowelBoundary(pcm, key, split)?.change ?? 0) < 0.28) continue
      return { time: split / 100, first: key }
    }
  }

  // 齐唱时另一声部会填平字间的停顿。只复核附近已有同键短音的连唱，
  // 每次换字都要有两声部的起音峰和实际元音变化。节拍只用于排除
  // 孤立的回声，按键位置取自录音，不跟着低八度切换音区。
  function unison(n: Onset, prev?: Onset, next?: Onset) {
    const key = n.midi
    const length = n.end - n.start
    if (key < 33 || step < 0.14 || length < 2.5 * step || length > 5.5 * step) return
    const near = (span: number) => Math.abs(span - step) < 0.25 * step
    const before = prev?.midi === key && n.start - prev.end < 0.04 && near(n.start - prev.start)
    const after = next?.midi === key && next.start - n.end < 0.04 && near(next.end - next.start)
    if (!before && !after) return
    const cuts = innerAttacks(map, n, step * 0.7, true)
    if (cuts.length < 2) return
    // 两个八度各自还要有实际基频，排除同一人持续发声时的倍频。
    let high = 0,
      low = 0
    for (let i = tick(n.start); i < tick(n.end); i++) {
      if (confidence(i) < 0.35) continue
      const delta = raw(i) - key
      if (Math.abs(delta) < 0.75) high++
      if (Math.abs(delta + 12) < 0.75) low++
    }
    if (Math.min(high, low) < 6) return
    const parts: Onset[] = []
    let start = n.start
    for (const at of cuts) {
      const time = at / 100
      if (!near(time - start)) return
      const lower = keyEvidence(map, key - 12, time - 0.08, time + 0.08)
      const upper = keyEvidence(map, key, time - 0.08, time + 0.08)
      if (!lower || !upper || Math.min(lower.mean, upper.mean) < 0.35) return
      if ((vowelBoundary(pcm, key, at)?.change ?? 0) < 0.22) return
      parts.push({ ...n, start, end: time })
      start = time
    }
    if (near(n.end - start)) return [...parts, { ...n, start }]
  }

  function pair(n: Onset, next: Onset, after?: Onset) {
    if (!possibleDisplacement(n, next, step)) return
    const first = keyEvidence(map, n.midi, n.start, n.end)
    const key = next.midi
    const middle = keyEvidence(map, key, next.start, Math.min(next.end, next.start + 0.15))
    if (!first || !middle) return
    const a = tick(n.start),
      at = tick(next.start),
      b = tick(next.end)
    // 上方和声和主音同时响起。主音在换键前后都在，切回去没有
    // 独立起音。连成一次持键，不能把和声误写成弦乐的滑音。
    if (
      n.midi > key &&
      next.start - n.end <= 0.02 &&
      next.end - next.start > 1.8 * (n.end - n.start) &&
      middle.peak > 0.45 &&
      middle.onset < 0.63
    ) {
      const under = keyEvidence(map, key, n.start, n.end)
      if (
        under &&
        under.mean > Math.max(0.48, first.mean - 0.1) &&
        under.onset > Math.max(0.68, middle.onset + 0.21) &&
        count(at, Math.min(at + 14, b), key) >= 5
      ) {
        for (let i = a; i < at; i++) if (Math.abs(pitch[i]! - key) > 1.5) pitch[i] = 0
        return [{ ...next, start: n.start }]
      }
    }
    // 弱滑入后实际唱了两个音。前一键没有站稳，后一个音在原切分
    // 末尾已有独立起音和连续基频。把两次落键一起移回元音，不加键。
    if (
      !after ||
      key <= n.midi ||
      first.peak >= 0.32 ||
      first.onset > 0.56 ||
      middle.mean < 0.46 ||
      middle.onset < 0.62 ||
      count(a, tick(n.end), n.midi) >= 5 ||
      Math.abs(after.midi - key) < 2 ||
      Math.abs(after.midi - key) > 5 ||
      after.start - next.end > step ||
      b - at > 36
    )
      return
    for (let i = at + 11; i <= b - 5; i++) {
      if (!near(i, after.midi) || count(i, b, after.midi) < 4 || count(at, i, key) < 7) continue
      const edge = Math.max(at + 9, i - 2)
      const last = keyEvidence(map, after.midi, edge / 100, next.end)
      const before = keyEvidence(map, after.midi, next.start, (edge - 3) / 100)
      if (!last || !before || last.mean < 0.48 || last.onset < 0.74 || before.peak > 0.36) return
      const split = Math.min(edge, b - 8)
      return [
        { midi: key, start: Math.max(n.start, (at - 4) / 100), end: split / 100 },
        { midi: after.midi, start: split / 100, end: next.end },
      ]
    }
  }

  // 大跳后人声可能先越过长音，再向回走半音。分音容易把这两处
  // 都定成长音所在的键。只在滑动方向、两套检测和落点都支持时改键。
  function resolveLeap(prev: Onset, n: Onset, next?: Onset) {
    const leap = prev.midi - n.midi
    if (Math.abs(leap) < 4 || n.start - prev.end > 0.025) return
    const a = tick(n.start)
    const b = tick(n.end)
    if (a < 3 || b - a < 13) return
    const direction = Math.sign(leap)
    let before = 0
    for (let i = a - 3; i < a; i++) {
      if (confidence(i) > 0.52 && Math.abs(raw(i) - prev.midi) < 1.6) before++
    }
    if (before < 2) return
    // 还在前一个音附近时不抢先按下远处的琴键。跨过中点才换指。
    let at = a
    while (
      at < Math.min(a + 9, b - 8) &&
      confidence(at) > 0.5 &&
      (raw(at) - n.midi) * direction > Math.abs(leap) / 2 &&
      (at === a || (raw(at) - raw(at - 1)) * direction <= 0.3)
    )
      at++
    if (at - a < 2 || confidence(at) < 0.5 || (raw(at) - n.midi) * direction > Math.abs(leap) / 2)
      return
    if (prev.end === n.start) prev.end = at / 100
    n.start = at / 100
    const key = n.midi - direction
    if (
      !next ||
      next.midi !== n.midi ||
      next.start - n.end >= 0.05 ||
      next.end - next.start < 0.33 ||
      b - a > 42 ||
      scale(key) < 0.3
    )
      return
    const from = Math.max(at, a + 6)
    const to = b - 5
    const start = tick(next.start)
    if (to - from < 6 || count(start, start + 24, next.midi) < 13) return
    let support = 0,
      original = 0,
      voiced = 0
    for (let i = from; i < to; i++) {
      if (confidence(i) <= 0.65) continue
      voiced++
      if (Math.abs(raw(i) - key) < 0.45) support++
      if (Math.abs(raw(i) - n.midi) < 0.3) original++
    }
    if (support < Math.max(6, voiced * 0.4) || original > voiced * 0.25) return
    const other = keyEvidence(map, key, from / 100, to / 100)
    const current = keyEvidence(map, n.midi, from / 100, to / 100)
    if (other && current && other.mean > Math.max(0.35, current.mean + 0.025)) n.midi = key
  }

  // 前一个字仍在原键上唱，后一个长元音的落点却被提前写在滑音起点。
  // 只有持续音、起音和实测基频都支持同一次移动才改时值，不增加按键。
  function delayedStep(prev: Onset, n: Onset) {
    if (n.start !== prev.end || Math.abs(n.midi - prev.midi) !== 2 || n.end - n.start < 0.32) return
    const start = tick(n.start)
    const early = keyEvidence(map, prev.midi, n.start, n.start + 0.09)
    const target = keyEvidence(map, n.midi, n.start, n.start + 0.09)
    if (!early || !target || early.mean < 0.4 || target.peak > 0.32 || target.onset > 0.42) return
    const end = Math.min(start + 20, tick(n.end) - 15)
    for (let at = start + 9; at <= end; at++) {
      if (!near(at, n.midi) || count(at, at + 12, n.midi) < 9) continue
      if (count(start, at, prev.midi) < (at - start) * 0.55) return
      const time = (at - 2) / 100
      const landing = keyEvidence(map, n.midi, time, time + 0.12)
      const prior = keyEvidence(map, prev.midi, time, time + 0.12)
      if (landing && landing.onset > 0.6 && landing.mean > 0.54 && (prior?.mean ?? 0) < 0.32) {
        prev.end = time
        n.start = time
      }
      return
    }
  }

  // 长音后的下行短字容易被旧声部的尾音拉回原键。下一字仅提供
  // 待核对的音高，本字必须有独立起音和两个实测谱峰。保留真正的再击。
  function fallingEntry(prev: Onset, n: Onset, next: Onset) {
    const span = n.end - n.start
    const jump = n.midi - next.midi
    if (
      prev.midi !== n.midi ||
      jump < 4 ||
      jump > 9 ||
      n.start - prev.end > 0.025 ||
      next.start - n.end > 0.025 ||
      span < 0.15 ||
      span > 1.35 * step ||
      prev.end - prev.start < 2 * span
    )
      return
    const echo = keyEvidence(map, n.midi, n.start, n.start + 0.08)
    const attack = keyEvidence(map, next.midi, n.start, n.start + 0.08)
    const landing = keyEvidence(map, next.midi, next.start, Math.min(next.end, next.start + 0.13))
    if (
      !echo ||
      echo.mean > 0.32 ||
      echo.onset > 0.42 ||
      !attack ||
      attack.onset < Math.max(0.45, echo.onset + 0.1) ||
      !landing ||
      landing.onset < 0.64 ||
      landing.mean < 0.48 ||
      count(tick(next.start), tick(next.end), next.midi) < 8
    )
      return
    if (strongerEntry(pcm, tick(n.start), n.midi, next.midi)) n.midi = next.midi
  }

  // 伴唱从下方进入，基频可能跳到低声部，或把主唱的短尾音吞进长键。
  // 只认本次录音中刚起声、且基音与倍频同时占优的上方短音。
  function layeredEnd(n: Onset, prev?: Onset) {
    const span = n.end - n.start
    const limit = Math.min(0.26, 1.25 * step)
    if (span < 0.12 || span > 2 * limit) return
    const split = span > limit
    const head = split ? n : prev
    if (!head || n.start - head.end > 0.035) return
    const high = head.midi
    const from = tick(head.start)
    const a = tick(n.start)
    const b = tick(n.end)
    const first = split ? Math.max(a + 13, b - tick(limit)) : a
    const last = split ? b - 12 : a
    for (let at = first; at <= last; at++) {
      if (split && (near(at, high) || !near(at - 1, high))) continue
      const low = split ? Math.round(raw(at + 4)) : n.midi
      if (high - low < 4 || high - low > 8 || count(at, at + 10, low) < 5) continue
      if (count(Math.max(from, at - 12), at, high) < 7) continue
      const time = at / 100
      const bass = keyEvidence(map, low, time, time + 0.08)
      const held = keyEvidence(map, high, time - 0.1, time - 0.03)
      if (!bass || bass.peak > 0.42 || !held || held.mean < 0.5) continue
      for (let key = high - 1; key >= Math.max(high - 3, low + 2); key--) {
        const lead = keyEvidence(map, key, time, time + 0.08)
        if (
          !lead ||
          lead.onset < Math.max(0.75, bass.onset + 0.16) ||
          lead.mean < Math.max(0.4, bass.mean + 0.1)
        )
          continue
        const before = keyEvidence(map, key, time - 0.1, time - 0.03)
        if (
          (before?.peak ?? 0) > 0.3 ||
          !strongerEntry(pcm, at, low, key) ||
          !strongerEntry(pcm, at, high, key)
        )
          continue
        // 伴唱的音高不能作为这个键的弯音。
        for (let t = at; t < b; t++) if (Math.abs(pitch[t]! - key) > 1.2) pitch[t] = 0
        const tail = { ...n, start: time, midi: key }
        return split ? [{ ...n, end: time }, tail] : [tail]
      }
    }
  }

  const output: Onset[] = []
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]!,
      next = notes[i + 1]
    const replacement = next && pair(n, next, notes[i + 2])
    if (replacement) {
      output.push(...replacement)
      i++
    } else {
      const end = layeredEnd(n, notes[i - 1])
      if (end) {
        output.push(...end)
        continue
      }
      const split = linked(n)
      if (split)
        output.push({ ...n, midi: split.first, end: split.time }, { ...n, start: split.time })
      else {
        const parts = unison(n, notes[i - 1], next)
        if (parts) output.push(...parts)
        else output.push({ ...landing(n) })
      }
    }
  }
  for (let i = 1; i < output.length; i++) {
    const prev = output[i - 1]!,
      n = output[i]!,
      next = output[i + 1]
    resolveLeap(prev, n, next)
    delayedStep(prev, n)
    if (next) fallingEntry(prev, n, next)
  }
  return output
}
