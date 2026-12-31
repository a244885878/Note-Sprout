import { tonalPrior } from '../arrangement/harmony'
import type { Onset } from '../pitch/pitch'
import { vowelBoundary } from '../vocal/vowel'
import { holdsLead, upperVoice } from '../layers/unison'

const tick = (t: number) => Math.round(t * 100)
const model = (i: number) => 2 * Math.round((10 * i + 5) / 16)

function power(levels: Float32Array, from: number, to: number) {
  let sum = 0
  for (let i = from; i < to; i++) sum += levels[i]! ** 2
  return sum / Math.max(1, to - from)
}

// 混响仍能给出很稳定的音高。最近两次发声的同音残留若比原音
// 低约 12 dB，且从上一键开始衰减、没有新的起音，不要重新击弦。
function fadingEcho(n: Onset, notes: Onset[], levels: Float32Array, detected: Float32Array) {
  const prior = notes.at(-1)?.midi === n.midi ? notes.at(-1) : notes.at(-2)
  if (!prior || prior.midi !== n.midi || n.start - prior.end > 0.32) return false
  const start = tick(n.start),
    end = tick(n.end)
  if (start < 3 || end - start < 6) return false
  const initial = levels[start]!
  // 收声后有时只剩平坦的混响底，落键偏移几十毫秒就看不到原来的
  // 下降沿。只滤掉前一键后极弱、没有重新起振、模型也不支持的短尾。
  if (
    prior === notes.at(-1) &&
    end - start <= 20 &&
    initial < levels[start - 3]! * 0.52 &&
    Math.min(levels[start - 1]!, levels[start - 2]!) >= initial * 0.7
  ) {
    const peak = Math.max(...levels.subarray(start, end))
    const before = Math.max(
      ...levels.subarray(Math.max(start - 23, tick(prior.start)), tick(prior.end)),
    )
    if (peak < before * 0.17 && peak < 1.6 * initial) {
      for (let i = start; i < end; i++) if ((detected[model(i) + 1] ?? 0) > 0.72) return false
      return true
    }
  }
  return (
    initial < levels[start - 1]! &&
    initial < levels[start - 3]! &&
    Math.max(...levels.subarray(start + 3, end)) < initial * 0.8 &&
    power(levels, start, end) < 0.0625 * power(levels, tick(prior.start), tick(prior.end))
  )
}

// 一路滑过中间键时，基频一直在移动。停稳过的倚音、清晰的换字
// 和有回转的装饰音应保留，不能只按时值裁剪快音。
function slidesThrough(n: Onset, pitch: Float32Array, levels: Float32Array, direction: number) {
  const start = tick(n.start),
    end = tick(n.end)
  if (start < 2 || end + 2 >= pitch.length) return false
  const region = levels.subarray(start - 2, end + 3)
  if (Math.min(...region) < Math.max(...region) * 0.48) return false
  let moving = 0
  for (let i = start - 1; i <= end + 2; i++) {
    const diff = (pitch[i]! - pitch[i - 1]!) * direction
    if (diff < -0.06 || diff > 0.7) return false
    if (diff >= 0.065) moving++
  }
  return moving >= (end - start + 4) * 0.84
}

// 音高跟踪器会沿着滑音经过多个琴键。落键看元音里停住的部分，
// 保留原始的逐帧曲线给能连续变音的乐器，不为每个过渡都重新击弦。
export function sustain(
  input: Onset[],
  bpm: number,
  pcm: Float32Array,
  levels: Float32Array,
  pitch: Float32Array,
  detected: Float32Array,
) {
  const scale = tonalPrior(input)
  const step = Math.min(0.26, Math.max(0.16, 30 / bpm))
  const span = new Float64Array(128)
  for (const n of input) span[n.midi]! += Math.min(0.6, n.end - n.start)
  function evidence(n: Onset) {
    const start = tick(n.start),
      end = tick(n.end)
    const level = Math.max(...levels.subarray(start, end))
    const clear: number[] = []
    let run = 0,
      stable = 0,
      confidenceSum = 0,
      sum = 0,
      weight = 0
    for (let j = start; j < end; j++) {
      const at = model(j)
      const confidence = detected[at + 1] ?? 0
      confidenceSum += confidence
      const d = pitch[j]! - n.midi
      if (
        levels[j]! > level * 0.3 &&
        confidence > 0.58 &&
        Math.abs(detected[at]! - pitch[j]!) < 0.72
      )
        clear.push(pitch[j]!)
      if (
        levels[j]! > level * 0.3 &&
        confidence > 0.65 &&
        Math.abs(d) < 0.46 &&
        Math.abs(detected[at]! - n.midi) < 0.53
      ) {
        stable = Math.max(stable, ++run)
      } else run = 0
      if (Math.abs(d) > 1.5) continue
      const w = confidence * levels[j]!
      sum += d * w
      weight += w
    }
    return {
      stable,
      drift: weight ? sum / weight : 0,
      clear,
      certainty: confidenceSum / (end - start),
    }
  }
  // 识别相邻音之间有没有重新发声。三个连续窗兼顾声带振动的
  // 波峰波谷，不能因为某一个采样窗恰好安静就判成新字。
  function connected(n: Onset, prev: Onset, change = 0.36) {
    const at = tick(n.start)
    if (n.start - prev.end > 0.04 || at < 12 || at + 12 >= levels.length) return false
    const shoulder = Math.min(
      Math.max(...levels.subarray(at - 11, at - 3)),
      Math.max(...levels.subarray(at + 3, at + 11)),
    )
    if (!shoulder) return false
    for (let j = at - 4; j <= at + 4; j++) {
      const e = (levels[j - 1]! + 2 * levels[j]! + levels[j + 1]!) / 4
      if (e < shoulder * 0.58 || (detected[model(j) + 1] ?? 0) < 0.35) return false
    }
    return (vowelBoundary(pcm, n.midi, at)?.change ?? 1) < change
  }

  // 短暂的调外半音可能只是元音滑向落点的字头。要求两种基频估计
  // 都支持连续上滑，并在落点停稳。明确的阶跃和有重音的半音保留。
  function slidesUp(n: Onset, next: Onset) {
    const at = tick(next.start)
    if (
      next.midi !== n.midi + 1 ||
      at - tick(n.start) < 6 ||
      tick(next.end) - at < 9 ||
      pitch[at + 4]! - pitch[at - 5]! < 0.8 ||
      Math.abs(pitch[at + 4]! - next.midi) > 0.4
    )
      return false
    for (let j = at - 4; j <= at + 4; j++) {
      const k = model(j)
      const delta = pitch[j]! - pitch[j - 1]!
      if (
        delta < -0.12 ||
        delta > 0.5 ||
        (detected[k + 1] ?? 0) < 0.75 ||
        Math.abs(detected[k]! - pitch[j]!) > 0.55
      )
        return false
    }
    return connected(next, n, 0.5) && evidence(next).stable >= 6
  }

  // 同音字也会连续唱在同一个键上。只有前后约四分之一秒
  // 基频几乎不动、音量未收住且元音相近时才撤掉拍点上的重击。
  function unbroken(n: Onset) {
    const at = tick(n.start)
    let sum = 0,
      power = 0
    for (let j = at - 12; j <= at + 12; j++) {
      const k = model(j)
      const value = detected[k]! - n.midi
      if ((detected[k + 1] ?? 0) < 0.78 || Math.abs(value) > 0.4) return false
      sum += value
      power += value * value
    }
    return power / 25 - (sum / 25) ** 2 < 0.07 ** 2
  }

  const notes: Onset[] = []
  let rearticulated: Onset | undefined
  for (let i = 0; i < input.length; i++) {
    const n = input[i]!
    const prev = notes.at(-1)
    const next = input[i + 1]
    const duration = n.end - n.start
    const gap = (next?.start ?? Infinity) - n.end
    const joined = prev && n.start - prev.end <= 0.05
    const start = tick(n.start),
      end = tick(n.end)
    if (joined && duration < step * 1.2 && fadingEcho(n, notes, levels, detected)) continue
    // 两个人一起收音时，跟踪器也会在下一字之前暂时跟到上方和声。
    // 只检查短暂衰减的音，仍须从频谱确认前一个键还在唱。
    const fading =
      joined &&
      end - start >= 6 &&
      duration < step * 0.85 &&
      n.midi > prev.midi &&
      power(levels, end - 4, end) < 0.36 * power(levels, start, start + 4)
    if (
      joined &&
      Math.abs(n.midi - prev.midi) >= 3 &&
      Math.abs(n.midi - prev.midi) <= 8 &&
      (fading ||
        (next?.midi === prev.midi && gap < 0.06) ||
        (gap > 0.18 && duration < step * 1.5)) &&
      holdsLead(pcm, start, end, prev.midi, n.midi)
    ) {
      // 不能把和声的弯音交给主唱的演奏轨，原键处仍有的细微变化可以保留。
      n.midi = prev.midi
      for (let j = start; j < end; j++) if (Math.abs(pitch[j]! - n.midi) > 1.5) pitch[j] = n.midi
      if (fading || connected(n, prev, 0.45) || gap > 0.18) {
        prev.end = n.end
        if (
          next &&
          next.midi === prev.midi &&
          next.end - next.start < step * 0.85 &&
          connected(next, n, 0.55)
        ) {
          prev.end = next.end
          i++
        }
        continue
      }
    }
    if (duration < step * 1.3) {
      const { stable, drift, clear, certainty } = evidence(n)
      // 快速旋律可能整颗音都短于常规的稳定窗。只要两个音高估计
      // 在多数帧上贴着这个键，就不能按绝对时长吞掉独立的音。
      const settled = stable >= 4 && stable * 3 >= (end - start) * 2 && Math.abs(drift) < 0.22
      if (joined && next && gap < 0.04 && duration < step * 1.15 && stable < 4) {
        const ceiling = Math.min(prev.midi, next.midi)
        const before = power(levels, Math.max(tick(prev.start), start - 12), tick(prev.end))
        const after = power(levels, tick(next.start), Math.min(tick(next.end), end + 12))
        const relativePower = power(levels, start, end) / Math.max(1e-8, Math.min(before, after))
        const quiet = relativePower < 0.26
        // 没有稳定音高的微弱擦音留出真实的气隙。
        if (quiet && duration < step * 0.85 && !clear.length && certainty < 0.52) continue
        // 前一字收声后再向上跳进时，喉音会短暂落到两音下方。
        // 只有中间比两边都弱、又没有稳定基频时才收掉。若仍是
        // 紧贴原音的弱尾音，延长上一键，保留向上起唱前的连贯性。
        if (n.midi < ceiling && stable < 3 && certainty < 0.64) {
          if (
            relativePower < 0.65 &&
            prev.midi - n.midi <= 2 &&
            next.midi - prev.midi >= 7 &&
            duration < prev.end - prev.start &&
            certainty < 0.5
          ) {
            prev.end = n.end
            continue
          }
          if (quiet) continue
        }
        // 字头先从很低处带气滑入。静弱处下探，随后音量和基频一起
        // 攀升到下一字时，留出换气时间，不把几帧喉音当成大跳的弱起。
        if (
          duration < step * 0.85 &&
          prev.midi - n.midi >= 8 &&
          next.midi - n.midi >= 5 &&
          certainty < 0.72 &&
          end - start >= 6 &&
          end + 4 < levels.length &&
          pitch[end + 3]! >= n.midi + 2 &&
          pitch[end - 1]! > pitch[start + 4]! + 0.7 &&
          power(levels, start, start + 4) < 0.36 * power(levels, end, end + 4)
        )
          continue
        if (
          duration < step * 0.85 &&
          ceiling - n.midi >= 3 &&
          ceiling - n.midi <= 7 &&
          certainty < 0.75
        ) {
          const higher = upperVoice(pcm, start, end, n.midi, ceiling - 1)
          if (higher > n.midi && scale(higher)) {
            n.midi = higher
            for (let j = start; j < end; j++)
              if (pitch[j] && pitch[j]! < higher - 1.5) pitch[j] = higher
          }
        }
      }
      const pickup = !prev || n.start - prev.end > 0.1
      // 气口后第一个元音从低处滑入时，擦音和最初几十毫秒的基频
      // 可能被单列为一个很短的键。两者连续、低音没有站稳且落点
      // 确实唱稳，才用同一次触键。保留真正的弱起和独立倚音。
      if (
        pickup &&
        next &&
        gap < 0.02 &&
        duration <= step * 0.9 &&
        next.midi > n.midi &&
        next.midi - n.midi <= 4 &&
        stable < 4 &&
        (clear.length >= 3 || next.midi - n.midi === 1) &&
        clear.filter((p) => Math.abs(p - n.midi) < 0.7).length < 4 &&
        evidence(next).stable >= 6
      ) {
        const at = tick(next.start)
        const level = Math.max(...levels.subarray(start, at))
        const entry = levels.subarray(start, at).findIndex((x) => x >= 0.5 * level)
        if (entry >= 2 && Math.min(...levels.subarray(at - 3, at + 3)) > level * 0.42) {
          next.start = (start + entry) / 100
          continue
        }
      }
      // 换气后的短弱起容易被后半段的滑音带到终点。用两种估计一致的
      // 元音帧找音高中心，只有新键显著更贴近整段且在调内时才换键。
      if (pickup && stable < 8 && clear.length >= 7) {
        clear.sort((a, b) => a - b)
        const middle = Math.round(clear[clear.length >> 1]!)
        const error = (key: number) =>
          clear.reduce((sum, p) => sum + Math.min(2.2, Math.abs(p - key)), 0)
        if (
          Math.abs(middle - n.midi) <= 3 &&
          scale(middle) &&
          clear.filter((p) => Math.abs(p - middle) < 0.7).length >= 6 &&
          error(middle) < error(n.midi) * 0.76
        )
          n.midi = middle
      }
      // 混声的共同周期或喉音会在两个清晰元音之间产生孤立的低音。
      // 邻音必须在高区，整曲罕见且这里没有持续基音，才放掉这一键。
      const low =
        prev && next && Math.min(prev.midi, next.midi) - n.midi >= 9 && (joined || gap < 0.06)
      if (low && span[n.midi]! < 0.8 && stable < 7 && !settled) {
        if (joined) prev.end = n.end
        continue
      }

      // 句尾沿一个方向滑下来的半音台阶只收一次，独立击发的字尾照常弹。
      const left = prev && joined ? prev.midi - n.midi : 0
      const right = next && gap < 0.05 ? next.midi - n.midi : 0
      if (
        prev &&
        next &&
        left * right < 0 &&
        Math.abs(left - right) <= 5 &&
        duration < step * 0.78 &&
        slidesThrough(n, pitch, levels, Math.sign(right))
      ) {
        const split = Math.round((start + end) / 2) / 100
        prev.end = next.start = split
        continue
      }
      const falling =
        right < 0 &&
        right >= -2 &&
        next &&
        next.end - n.start < step * 2 &&
        (input[i + 2]?.start ?? Infinity) - next.end > 0.2
      if (
        prev &&
        left > 0 &&
        left <= 4 &&
        prev.end - prev.start > step * 1.4 &&
        !settled &&
        ((gap > 0.2 && duration < step * 0.9 && (stable < 8 || duration < step * 0.7)) ||
          (falling && left === 1)) &&
        connected(n, prev)
      ) {
        prev.end = n.end
        if (falling && next && connected(next, n) && evidence(next).stable < 7) {
          prev.end = next.end
          i++
        }
        continue
      }
      const outside = !scale(n.midi) && scale(n.midi - 1) && scale(n.midi + 1)
      // 调外音仅在短而摇摆时向已听到的邻音靠拢。持续变化音、半音阶不改。
      if (
        outside &&
        next &&
        Math.abs(right) === 1 &&
        duration < step * 1.1 &&
        ((!settled && gap < 0.03 && slidesUp(n, next)) ||
          (right !== -left &&
            next.end - next.start > duration * 1.45 &&
            (!settled || (pickup && drift * right > 0.16)) &&
            (stable < 10 || drift * right > 0.16) &&
            connected(next, n, 0.46)))
      ) {
        // 若上一键与落音相同，没有独立换字就把这段滑动保留为延音。
        if (prev && left === right && connected(n, prev)) {
          prev.end = next.end
          i++
        } else {
          // 滑入前已确认换字。移走经过音后，即使前后落在同一琴键，
          // 也不能再按新键的谐波比例复判一次，把两个字吞成一个长音。
          if (prev && left === right) rearticulated = next
          next.start = n.start
        }
        continue
      }
      // 同一个元音中短暂偏离后立刻返回。若中间的音确实唱稳，
      // 或有辅音、明显收音、新的元音，仍作为回转音或独立咬字。
      if (
        prev &&
        next &&
        left &&
        left === right &&
        Math.abs(left) <= 3 &&
        duration < step * 0.78 &&
        stable < 8 &&
        !settled &&
        connected(n, prev) &&
        connected(next, n)
      ) {
        next.start = prev.start
        notes.pop()
        continue
      }
    }
    if (prev && prev.midi === n.midi) {
      // 前一句混响偶尔在停顿里留下不足半拍的独立小峰。只排除
      // 前后都有明显停顿、相对上一声极弱并且没有后续节奏的尾音。
      const pause = n.start - prev.end
      if (
        pause > 0.06 &&
        pause < 0.25 &&
        gap > 0.45 &&
        duration < step * 0.6 &&
        Math.max(...levels.subarray(tick(n.start), tick(n.end))) <
          Math.max(...levels.subarray(tick(prev.start), tick(prev.end))) * 0.25
      )
        continue
      const sustained = unbroken(n) || prev.end - prev.start + duration > step * 2.6
      // 长音的字头从下方滑入时，跟踪器可能把刚到音高中心的那一帧
      // 再标成一次同音。只放宽连续上滑且前段尚未唱稳的元音判断。
      const at = tick(n.start)
      const rising =
        joined &&
        duration > step * 2 &&
        prev.end - prev.start < step * 1.25 &&
        at >= 10 &&
        pitch[at - 7]! < n.midi - 0.6 &&
        pitch[at - 7]! > n.midi - 2 &&
        Math.abs(pitch[at]! - n.midi) < 0.36 &&
        evidence(prev).stable < 4
      if (
        joined &&
        n !== rearticulated &&
        connected(n, prev, rising ? 0.4 : sustained ? 0.34 : 0.14)
      ) {
        prev.end = n.end
        continue
      }
    }
    notes.push(n)
  }
  alignChanges(notes, pitch, levels, detected)
  return notes
}

// 拍点是候选位置。两个元音连唱时，以实际进入新音的位置决定按键，
// 既不能提前弹到滑音终点，也不能把下一字的起音留在上一键里。
function alignChanges(
  notes: Onset[],
  pitch: Float32Array,
  levels: Float32Array,
  detected: Float32Array,
) {
  for (let i = 1; i < notes.length; i++) {
    const prev = notes[i - 1]!,
      next = notes[i]!
    const distance = Math.abs(prev.midi - next.midi)
    if (!distance || distance > 7 || next.start - prev.end > 0.02) continue
    const at = tick(next.start)
    let best = 0,
      target = at
    for (const sign of [-1, 1]) {
      const hold = sign > 0 ? prev : next
      const other = sign > 0 ? next : prev
      let gain = 0
      for (let j = 1; j <= 7; j++) {
        const edge = at + sign * j
        if (edge < tick(prev.start) + 9 || edge > tick(next.end) - 9) break
        const t = edge - Number(sign > 0)
        const k = model(t)
        const q = detected[k + 1] ?? 0
        if (levels[t]! < 0.012 || q < 0.43 || Math.abs(pitch[t]! - detected[k]!) > 0.75) break
        const f = pitch[t]!
        const closer = Math.abs(f - other.midi) - Math.abs(f - hold.midi)
        if (closer < -0.2 || Math.abs(f - hold.midi) > 1.5) break
        gain += Math.min(1, closer) * q - 0.22
        if (gain > best && Math.abs(f - hold.midi) < 0.7) {
          best = gain
          target = edge
        }
      }
    }
    if (best > 0.82) prev.end = next.start = target / 100
  }
}
