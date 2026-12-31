import { tonalPrior } from '../arrangement/harmony'
import { joinRepeatedTakes, repeatedAttack } from '../layers/repeatedTake'
import { alignEntries } from './entries'
import { reviewVoice } from './reviewVoice'
import type { Onset } from '../pitch/pitch'
import { peak } from '../layers/unison'
import { vowelBoundary } from './vowel'

const tick = (t: number) => Math.round(t * 100)
const model = (i: number) => 2 * Math.round((10 * i + 5) / 16)

// 连续几个字可能落在同一个键上。只取长音内最明确的一次重新开口，
// 两边都要有唱稳的元音，单有音量起伏或口形变化都不算换字。
function reattack(
  key: number,
  a: number,
  b: number,
  step: number,
  levels: Float32Array,
  pitch: Float32Array,
  pcm: Float32Array,
  q: (i: number) => number,
) {
  function rms(from: number, n: number) {
    let sum = 0
    for (let i = from; i < from + n; i++) sum += levels[i]! ** 2
    return Math.sqrt(sum / n)
  }
  function stable(from: number, until: number) {
    let count = 0
    for (let i = from; i < until; i++) if (Math.abs(pitch[i]! - key) < 0.74) count++
    return count >= 8
  }
  function root(i: number) {
    return Math.abs(peak(pcm, i, Math.max(36, key - 5), Math.min(87, key + 5), 0.16) - key) < 0.55
  }
  const head = rms(a + 3, 16)
  let best = 0,
    at = 0
  for (let i = a + 20; i < b - 16; i++) {
    const left = rms(i - 16, 10),
      right = rms(i + 3, 12),
      dip = rms(i - 5, 5)
    if (left < 0.015 || right < Math.max(0.025, head * 0.8) || right < dip * 1.3) continue
    // 下一句之前的回声也可能有周期性和元音变化，只比较同一口气的主体。
    if (right < 0.3 * Math.max(...levels.subarray(i - 20, i + 40))) continue
    const phase = Math.abs((i - a) / step - Math.round((i - a) / step))
    const change = vowelBoundary(pcm, key, i)?.change ?? 0
    if (change < 0.25) continue
    let confidence = 1
    for (let j = i - 13; j <= i; j++) confidence = Math.min(confidence, q(j))
    const separate = confidence < 0.42 && right > dip * 1.55
    const linked = phase < 0.24 && right > left * 1.2 && change > 0.35 && right > dip * 1.34
    const clear = (separate || linked) && stable(i - 20, i - 4) && stable(i + 2, i + 16)
    // 双声部收尾，基频跟踪器可能一直跟着和声。这里直接验证主音在
    // 换字前后都持续存在，避免为了补一个字又跳到另一个人。
    if (
      !clear &&
      !(
        right > left * 1.4 &&
        right > dip * 1.38 &&
        phase < 0.25 &&
        i - a > 1.75 * step &&
        b - i > 2.5 * step &&
        root(i - 10) &&
        root(i + 9) &&
        root(i + 25)
      )
    )
      continue
    const score =
      change *
      Math.min(4, right / Math.max(0.01, dip)) *
      Math.min(1.5, right / left) *
      (1 - 0.35 * phase)
    if (score > best) {
      best = score
      at = i
    }
  }
  return at
}

// 只比较目标字前后的旋律。当前字不参与计分，改唱、转调、仅有相同
// 和弦的段落不能互相投票。所有查询均基于原始序列，避免一次误判传给整曲。
function phrases(notes: Onset[], step: number) {
  const bar = 8 * step
  const bucket = (t: number) => Math.round((2 * t) / step) % 16
  const positions = Array.from({ length: 16 }, () => [] as number[])
  notes.forEach((n, i) => positions[bucket(n.start)]!.push(i))
  function similarity(i: number, j: number, shift: number) {
    let total = 0,
      sum = 0,
      matches = 0,
      close = 0
    for (let k = Math.max(0, i - 7); k <= i + 7 && k < notes.length; k++) {
      if (k === i) continue
      const local = notes[k]!
      const distance = Math.abs(local.start - notes[i]!.start) / bar
      if (distance > 1.35) continue
      const weight = 1 / (1 + distance)
      total += weight
      let best = 0
      const from = k < i ? Math.max(0, j - 9) : j + 1
      const to = k < i ? j : Math.min(notes.length, j + 10)
      for (let r = from; r < to; r++) {
        const other = notes[r]!
        const delta = (other.start + shift - local.start) / step
        if (delta > 0.55) break
        if (delta < -0.55) continue
        const difference = Math.abs(local.midi - other.midi)
        if (difference > 1) continue
        best = Math.max(best, Math.min(1, 1.1 - Math.abs(delta)) * (difference ? 0.48 : 1))
      }
      sum += weight * best
      if (best > 0.58) {
        matches++
        if (distance < 0.4) close++
      }
    }
    return matches >= 3 && close ? sum / Math.max(3, total) : 0
  }
  return (i: number, t: number) => {
    const anchors: { j: number; score: number }[] = []
    const slot = bucket(t)
    for (const delta of [-1, 0, 1]) {
      for (const j of positions[(slot + 16 + delta) % 16]!) {
        const gap = t - notes[j]!.start
        const bars = Math.round(gap / bar)
        if (Math.abs(bars) < 2 || Math.abs(bars) > 128 || Math.abs(gap - bars * bar) > step * 0.49)
          continue
        const score = similarity(i, j, bars * bar)
        if (score >= 0.52) anchors.push({ j, score })
      }
    }
    return anchors.sort((a, b) => b.score - a.score).slice(0, 5)
  }
}

// 判断钢琴该落在哪个键。元音最有能量、音高停稳的部分权重大，
// 咬字和滑尾只作旁证。始终保留演唱的原始时间与连续音高轨。
export function settleVowels(
  input: Onset[],
  bpm: number,
  pcm: Float32Array,
  levels: Float32Array,
  pitch: Float32Array,
  detected: Float32Array,
  voiceModel?: Uint8Array,
) {
  const step = 30 / bpm
  const scale = tonalPrior(input)
  const analogues = phrases(input, step)
  const q = (i: number) => detected[model(i) + 1] ?? 0
  const level = (j: number) =>
    ((levels[j - 1] ?? 0) + 2 * (levels[j] ?? 0) + (levels[j + 1] ?? 0)) / 4
  const stats = input.map((n) => {
    const a = Math.max(0, tick(n.start)),
      b = Math.min(levels.length, tick(n.end))
    let loud = 0.012
    for (let i = a; i < b; i++) loud = Math.max(loud, levels[i]!)
    let weight = 0,
      mean = 0,
      voiced = 0,
      run = 0,
      stable = 0
    const mass = [0, 0, 0]
    for (let i = a; i < b; i++) {
      const p = pitch[i]!,
        strength = level(i) / loud,
        confidence = q(i),
        raw = detected[model(i)]!
      if (!p || confidence < 0.35 || strength < 0.23 || Math.abs(p - raw) > 0.84) {
        run = 0
        continue
      }
      const d = p - n.midi
      if (Math.abs(d) < 0.38 && Math.abs(raw - n.midi) < 0.5) stable = Math.max(stable, ++run)
      else run = 0
      const slope = Math.abs((pitch[i - 2] || p) - (pitch[i + 2] || p))
      const w =
        (0.48 + 0.52 / (1 + 2 * slope)) *
        Math.sqrt(strength) *
        confidence *
        (1 - 1.9 * ((i - a + 0.5) / (b - a) - 0.43) ** 2)
      mean += w * Math.max(-1.7, Math.min(1.7, d))
      for (let k = -1; k <= 1; k++) mass[k + 1]! += w * Math.exp(-((d - k) ** 2) / 0.48)
      weight += w
      voiced++
    }
    return {
      a,
      b,
      voiced,
      stable,
      mean: mean / (weight || 1),
      mass: mass.map((x) => x / (weight || 1)),
    }
  })
  const review =
    voiceModel && reviewVoice(voiceModel, (i) => detected[model(i)]!, q, level, edge, step)
  const notes = input.map((n, i) => {
    const { a, b, stable, voiced, mean, mass } = stats[i]!
    if (b - a > Math.max(70, 300 * step) || stable >= 12) return { ...n }
    const key = n.midi
    if (review && (input[i - 1]?.midi === key || input[i + 1]?.midi === key)) {
      const center = review.center(key, a, b)
      if (center !== key && scale(center)) return { ...n, midi: center }
    }
    // 句末短滑尾的末几帧往往只剩混响。沿原本的方向检查唱稳的落点，
    // 保护换气后的新字、已站稳的原键和向反方向回转的装饰音。
    const prev = input[i - 1]
    if (
      review &&
      prev &&
      stable < 5 &&
      b - a <= Math.min(28, step * 100 + 2) &&
      n.start - prev.end < 0.03 &&
      (input[i + 1]?.start ?? Infinity) - n.end > 0.14 &&
      level(b - 2) < 0.5 * level(a)
    ) {
      const center = review.center(key, a, b, true)
      if ((center - key) * (key - prev.midi) > 0 && scale(center)) return { ...n, midi: center }
    }
    if (voiced < 5) return { ...n }
    const offset = mean > 0 ? 1 : -1
    const target = key + offset
    const rare = !scale(key) && scale(target)
    if (Math.abs(mean) < 0.22 && !rare) return { ...n }
    const near = analogues(i, n.start)
    const votes = (m: number) =>
      near.reduce(
        (sum, { j, score }) =>
          sum + (input[j]!.midi === m ? score * (stats[j]!.stable >= 5 ? 1 : 0.58) : 0),
        0,
      )
    if (near.some(({ j, score }) => score > 0.95 && input[j]!.midi === key)) return { ...n }
    const support = votes(target) - votes(key)
    // 另一次同句仅作佐证，必须有本次元音中听得到的目标音。尤其保护
    // 有清楚中心的变化音，不能因为调外就吸附到音阶。
    const plausible =
      Math.abs(mean) > 0.35 && mass[1 + offset]! > 0.38 && mass[1 + offset]! > mass[1]! * 0.78
    // 两次同键之间，前一个字如果大部分都唱在邻键，不能被重复的
    // 句型拉回去。调外音也可以保留，但必须在本次演唱中持续成立。
    if (
      input[i + 1]?.midi === key &&
      voiced >= 14 &&
      Math.abs(mean) > 0.65 &&
      mass[1 + offset]! > 0.56 &&
      mass[1]! < 0.41
    )
      return { ...n, midi: target }
    if (
      scale(target) &&
      stable < 10 &&
      plausible &&
      (support > 0.38 || (rare && stable < 6 && support >= 0))
    )
      return { ...n, midi: target }
    // 叠唱时两种基频估计可能一起落到下方声部。只有实际频谱在
    // 对应时间连续出现上方主音时才改，不能凭相邻句复制音符。
    if (stable < 6 && b - a >= 10 && b - a <= 35) {
      for (const { j } of near) {
        const m = input[j]!.midi
        if (m - key < 2 || m - key > 12 || votes(m) < 0.67 || !scale(m)) continue
        const upper: [number, number][] = []
        for (let t = a + 2; t < b - 2; t += 2) {
          const f = peak(pcm, t, Math.max(36, key - 3), Math.min(87, m + 3), 0.1)
          if (Math.abs(f - m) < 0.68) upper.push([t, f])
        }
        if (upper.length >= 3 && upper.length * 4 >= b - a - 4) {
          for (let t = a; t < b; t++) if (Math.abs(pitch[t]! - m) > 1.5) pitch[t] = 0
          for (const [t, f] of upper) pitch[t] = f
          return { ...n, midi: m }
        }
      }
    }
    return { ...n }
  })
  // 判断边界两侧是否有独立的开口。短窗口取平滑后的峰和谷，
  // 不把声带振动造成的单帧起伏当作停顿。
  function edge(t: number, key: number) {
    let left = 0,
      right = 0,
      dip = Infinity,
      at = t,
      conf = 1
    for (let i = -11; i <= 11; i++) {
      const e = level(t + i)
      if (i <= -4) left = Math.max(left, e)
      if (i >= 4) right = Math.max(right, e)
      if (Math.abs(i) <= 4) {
        conf = Math.min(conf, q(t + i))
        if (e < dip) {
          dip = e
          at = t + i
        }
      }
    }
    const vowel = vowelBoundary(pcm, key, t)
    return {
      dip: dip / Math.max(0.001, Math.min(left, right)),
      at,
      ratio: right / Math.max(0.001, left),
      conf,
      change: vowel?.change ?? 0,
    }
  }
  // 两个相邻的字都滑向同一主音。半音交界处没有重新开口，但两个字
  // 之间有清楚的辅音或音量谷时，每个字只弹一次。稳定的半音往返保留。
  function slidesInto(j: number) {
    const n = notes[j]!,
      goal = notes[j + 1]!
    const { a, b, stable } = stats[j]!
    if (
      goal.start - n.end > 0.025 ||
      n.end - n.start > step * 1.8 ||
      stable > (b - a) * 0.7 ||
      stats[j + 1]!.stable < 9
    )
      return false
    const join = edge(b, goal.midi)
    return join.dip > 0.64 && join.conf > 0.65 && join.change < 0.41
  }
  const output: Onset[] = []
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]!
    const prev = output.at(-1)
    const next = notes[i + 1]
    const { a, b, stable, mean } = stats[i]!
    const duration = n.end - n.start
    const gap = next ? next.start - n.end : Infinity
    if (
      next &&
      review?.glide(n, next, pcm, () =>
        analogues(i, n.start).some(
          ({ j }) =>
            stats[j]!.stable >= 10 &&
            input[j + 1]?.midi === next.midi &&
            repeatedAttack(pcm, n, input[j]!, step),
        ),
      )
    ) {
      output.push({ ...next, start: n.start })
      i++
      continue
    }
    if (prev && next && !scale(n.midi) && scale(prev.midi) && review?.fadingTurn(prev, n, next)) {
      prev.end = next.end
      i++
      continue
    }
    if (prev && next && review?.crossing(prev, n, next)) {
      prev.end = next.end
      // 另一声部的音高不写入本键的滑音曲线。
      for (let j = a; j < b; j++) {
        if (Math.abs(pitch[j]! - prev.midi) > 1) pitch[j] = 0
      }
      i++
      continue
    }
    if (
      review &&
      prev &&
      next &&
      stable < 6 &&
      review.scoop(prev, n, next, a, b) &&
      analogues(i, n.start).some(({ j }) => input[j]!.midi === next.midi && stats[j]!.stable >= 6)
    ) {
      next.start = n.start
      continue
    }
    if (prev && review?.echo(prev, n, a, b)) {
      if (next && review.echo({ ...prev, end: n.end }, next, stats[i + 1]!.a, stats[i + 1]!.b)) {
        const turn = review.turn(prev, next.end)
        if (turn) {
          prev.end = turn.middle.start
          output.push(turn.middle, turn.returned)
          for (let j = tick(turn.middle.start); j < tick(turn.middle.end); j++) {
            const raw = detected[model(j)]!
            pitch[j] = Math.abs(raw - turn.middle.midi) < 0.6 ? raw : 0
          }
          i++
          continue
        }
      }
      prev.end = n.end
      continue
    }
    if (review && duration <= step && stable < 6) {
      const join = review.slide(prev, n, next, a, b, stats[i + 1]?.stable ?? 0)
      if (join === 'before' && prev) {
        prev.end = n.end
        continue
      }
      if (join === 'after' && next) {
        next.start = Math.max(n.start, next.start - 0.03)
        continue
      }
      if (join === 'vowel' && next) {
        next.start = n.start
        continue
      }
    }
    if (
      next &&
      !scale(n.midi) &&
      scale(next.midi) &&
      Math.abs(n.midi - next.midi) === 1 &&
      notes[i + 2]?.midi === n.midi &&
      notes[i + 3]?.midi === next.midi &&
      notes[i + 2]!.start - next.end <= 0.06 &&
      slidesInto(i) &&
      slidesInto(i + 2)
    ) {
      const boundary = stats[i + 2]!.a
      const word = edge(boundary, n.midi)
      if (word.dip < 0.5 || word.conf < 0.45) {
        let onset = boundary
        while (onset < boundary + 10 && q(onset + 2) < 0.55) onset++
        const time = Math.max(notes[i + 2]!.start, Math.min(onset / 100, notes[i + 2]!.end - 0.04))
        output.push({ ...next, start: n.start }, { ...notes[i + 3]!, start: time })
        i += 3
        continue
      }
    }
    if (
      prev &&
      n.start - prev.end <= 0.04 &&
      Math.abs(prev.midi - n.midi) <= 1 &&
      duration < step * 1.45 &&
      prev.end - prev.start > step * 1.1
    ) {
      const e = edge(a, n.midi)
      // 句尾滑落时保留余韵，不能在即将换气时又敲一次琴键。
      const fade =
        gap > 0.095 && e.change < 0.28 && e.ratio < 0.89 && level(b - 3) < 0.62 * level(a - 5)
      const slide =
        next &&
        gap < 0.04 &&
        duration < step * 0.72 &&
        stable < 3 &&
        Math.abs(mean) > 0.48 &&
        Math.abs(next.midi - prev.midi) >= 2 &&
        e.change < 0.39 &&
        e.ratio < 1.08
      if (e.dip > 0.6 && (fade || slide)) {
        // 句尾颤音在两个邻键之间摆动时，参考同句其他演唱的重心。
        if (
          fade &&
          prev.midi !== n.midi &&
          scale(n.midi) &&
          stable >= 8 &&
          Math.abs(stats[i - 1]!.mean + prev.midi - n.midi) < 0.75 &&
          stats[i - 1]!.mass[n.midi - prev.midi + 1]! > 0.36 &&
          analogues(i - 1, prev.start).filter(({ j }) => input[j]!.midi === n.midi).length >= 2
        )
          prev.midi = n.midi
        prev.end = n.end
        continue
      }
    }
    // 邻近的调外半音沿同一元音滑向长音。将键位落在唱稳的主音，
    // 保留原有换字位置，避免在一个字的半途再弹一次。
    if (
      next &&
      gap < 0.03 &&
      duration < step * 1.35 &&
      !scale(n.midi) &&
      scale(next.midi) &&
      Math.abs(n.midi - next.midi) === 1 &&
      next.end - next.start > step * 2.25 &&
      Math.abs(mean) > 0.17 &&
      stable < 0.53 * (b - a) &&
      stats[i + 1]!.stable >= 10
    ) {
      const e = edge(b, next.midi)
      if (e.dip > 0.72 && e.conf > 0.54 && e.change < 0.4) {
        output.push({ ...next, start: n.start })
        i++
        continue
      }
    }
    if (duration >= step * 2.65) {
      const at = reattack(n.midi, a, b, step * 100, levels, pitch, pcm, q)
      if (at) {
        output.push({ ...n, end: at / 100 }, { ...n, start: at / 100 })
        continue
      }
    }
    // 连唱同音时两次咬字可能共用一段连续的基频。仅在同一旋律里
    // 也有相同的分字、两侧各自唱稳且当前录音确有音色变化时再按一次。
    if (
      duration > step * 1.62 &&
      duration < step * 2.32 &&
      b - a >= 30 &&
      prev &&
      n.start - prev.end < 0.08
    ) {
      const center = Math.round((a + b) / 2)
      const e = edge(center, n.midi)
      if (e.change > 0.265 && e.dip < 0.9 && e.ratio > 0.57 && e.ratio < 1.8) {
        const at = e.dip < 0.7 ? e.at : center
        const support = analogues(i, at / 100).filter(({ j }) => {
          const other = input[j]!,
            prior = input[j - 1]
          return (
            prior &&
            prior.midi === n.midi &&
            other.midi === n.midi &&
            other.start - prior.end < 0.09 &&
            Math.abs(other.start - prior.start - step) < 0.4 * step
          )
        })
        const voiced = (start: number, end: number) => {
          let count = 0
          for (let j = start; j < end; j++)
            if (q(j) > 0.55 && Math.abs(pitch[j]! - n.midi) < 0.72) count++
          return count
        }
        const agree = support.reduce((s, x) => s + x.score, 0)
        const attack = e.dip < 0.6 && e.conf < 0.8
        if (agree > (attack ? 0.62 : 1.65) && voiced(a, at) >= 8 && voiced(at, b) >= 8) {
          output.push({ ...n, end: at / 100 }, { ...n, start: at / 100 })
          continue
        }
      }
    }
    output.push(n)
  }
  if (!voiceModel) return output
  const raw = (i: number) => detected[model(i)]!
  const joined = joinRepeatedTakes(output, step, pcm, voiceModel, raw, q, pitch)
  return alignEntries(joined, step, voiceModel, raw, q, pitch, pcm, scale)
}
