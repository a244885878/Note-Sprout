import { bowChange, renewedTone, repeatedBows, semitoneSteps, shortTurn } from './instrumentLegato'
import { analysisRate, type Onset } from '../pitch/pitch'
import { pulse } from '../rhythm/pulse'
import { restruck } from './restrike'
import { estimateTempo } from '../rhythm/tempo'

export type Played = Onset & { velocity: number }
const hop = 256 / 22050
const keys = 88
const gap = keys
const states = gap + 1

// 比较瞬时音高与多音检测。分析帧都从原录音零点换算，不能把
// 16 ms 的基频和 11.61 ms 的琴键概率按相同帧号相加。
function tracked(pcm: Float32Array, map: Uint8Array, detected: Float32Array) {
  const length = map.length / 2 / keys
  const links = new Uint8Array(length * states)
  let cost = new Float64Array(states).fill(-5),
    next = new Float64Array(states)
  const rms = new Float32Array(length)
  for (let t = 0; t < length; t++) {
    const a = Math.round(t * hop * analysisRate)
    let level = 0
    for (let j = Math.max(0, a - 96); j < Math.min(a + 96, pcm.length); j++) level += pcm[j]! ** 2
    rms[t] = Math.sqrt(level / 192)
  }
  const typical = rms.slice().sort()[Math.floor(length * 0.77)] ?? 0.04
  let sliding = 0,
    stable = 0
  for (let i = 0; i < detected.length; i += 2)
    if (detected[i + 1]! > 0.65) {
      stable++
      if (Math.abs(detected[i]! - Math.round(detected[i]!)) > 0.2) sliding++
    }
  const flexible = sliding > 0.23 * stable
  let sounding = 0,
    clear = 0
  // 用动态规划跟踪一条连续的主线，另设休止状态。起音、转音和
  // 持续的代价不同；有明显滑音的声部经过半音时尤其不应反复按键。
  cost[gap] = 0
  for (let t = 0; t < length; t++) {
    const at = t * keys
    const model = 2 * Math.round((t * hop) / 0.016)
    const midi = detected[model] ?? 0
    const q = Math.min(1, Math.max(0, ((detected[model + 1] ?? 0) - 0.2) * 1.35))
    let high = 0,
      winner = 0
    for (let k = 0; k < keys; k++) {
      if (cost[k]! > cost[winner]!) winner = k
      if (map[at + k]! > high) high = map[at + k]!
    }
    const offset = states * t
    const silent = cost[gap]! >= cost[winner]! - 1.6 ? gap : winner
    links[offset + gap] = silent
    next[gap] = cost[silent]! - (silent === gap ? 0 : 1.6)
    const level = Math.min(1.3, rms[t]! / Math.max(typical, 0.001))
    if (level > 0.26) {
      sounding++
      if (q > 0.52) clear++
    }
    for (let k = 0; k < keys; k++) {
      const a = map[at + k]! / 255
      const delta = Math.abs(k + 21 - midi)
      const same = delta < 1.6 ? Math.exp(-(flexible ? 0.72 : 1.3) * delta * delta) : 0
      if (a < 0.18 && same * q < 0.22) {
        next[k] = next[gap]! - 11
        links[offset + k] = gap
        continue
      }
      const hint = at + k + map.length / 2
      let peak = 0
      for (let i = -Math.min(4, t); i < 3; i++) peak = Math.max(peak, map[hint + keys * i] ?? 0)
      const attack = Math.max(0, peak / 255 - 0.46) * 5.6
      const bass = Math.min(0.36, Math.max(0, 50 - k - 21) * 0.023)
      const observation =
        (flexible ? 0.8 : 1.37) * (a - 0.614) +
        q * (1.77 * same - 0.53) +
        0.3 * (a - high / 255) +
        0.44 * (level - 0.5) -
        bass -
        0.04
      let prev = k,
        value = cost[k]!
      const start = cost[gap]! - (flexible ? 7 : 4.7) + attack
      if (start > value) {
        value = start
        prev = gap
      }
      if (cost[winner]! - 5 + attack > value) {
        for (let j = 0; j < keys; j++) {
          const dist = Math.abs(k - j)
          const prior =
            cost[j]! -
            5.6 -
            (dist === 1 && flexible ? 6.8 : 0) -
            Math.min(3.6, Math.max(0, dist - 3) * 0.37) +
            attack
          if (prior > value) {
            value = prior
            prev = j
          }
        }
      }
      next[k] = value + observation
      links[offset + k] = prev
    }
    const tmp = cost
    cost = next
    next = tmp
  }
  let key = cost.indexOf(Math.max(...cost))
  const line = new Uint8Array(length)
  for (let t = length - 1; t >= 0; t--) {
    line[t] = key
    key = links[t * states + key]!
  }
  return { line, rms, typical, flexible, distinct: clear >= sounding * 0.34 && clear * hop > 0.44 }
}

// 只有起音指向同一键、后续音高也站稳时才检查余音。附近已有更强的
// 起音就保留原落点，和弦里其他乐器的强拍不能把持续的主奏切开。
function sameKeyStrike(
  pcm: Float32Array,
  map: Uint8Array,
  detected: Float32Array,
  t: number,
  k: number,
) {
  const onset = map.length / 2 + t * keys
  const strength = map[onset + k]!
  if (strength < 0.46 * 255) return false
  for (let i = 2; i <= 4; i++) {
    if (map[onset + i * keys + k]! > strength || map[onset - i * keys + k]! >= strength)
      return false
  }
  const strongest = Math.max(...map.subarray(onset - keys, onset + 2 * keys))
  if (strength * 1.5 < strongest) return false
  let note = 0
  for (let i = t + 1; i <= t + 5; i++) note = Math.max(note, map[i * keys + k]!)
  if (note < 0.6 * 255) return false
  const time = t * hop
  const end = Math.round((time + 0.08) / 0.016)
  let stable = 0
  for (let i = Math.round((time + 0.02) / 0.016); i < end; i++) {
    if (Math.abs(detected[2 * i]! - (k + 21)) < 0.6 && detected[2 * i + 1]! > 0.45) stable++
  }
  return stable >= 2 && restruck(pcm, Math.round(time * analysisRate), k + 21)
}

// 连奏中逐帧认出的同音只需落一次键。再次出现起音峰并伴随
// 响度或音高概率恢复，才拆成两次。保留真实休止和谱面毫秒精度。
export function principal(
  pcm: Float32Array,
  map: Uint8Array,
  detected: Float32Array,
  ensemble?: { mix: Float32Array; foreground: Float32Array },
) {
  const { line, rms, typical, flexible, distinct } = tracked(pcm, map, detected)
  const notes: Played[] = []
  const read = (t: number, k: number) => map[(t + line.length) * keys + k]! / 255
  const velocity = (first: number, last: number) => {
    let top = 0
    for (let f = first; f < Math.min(last, first + 15); f++) top = Math.max(top, rms[f]!)
    return Math.round(39 + Math.min(59, 33 * Math.sqrt(top / Math.max(0.001, typical))))
  }
  for (let a = 0; a < line.length;) {
    const k = line[a]!
    let b = a + 1
    while (b < line.length && line[b] === k) b++
    if (k !== gap && b - a >= (flexible ? 7 : 5)) {
      let best = a
      for (let t = Math.max(0, a - (flexible ? 10 : 5)); t < Math.min(a + 5, b); t++)
        if (read(t, k) > read(best, k)) best = t
      // 连弓和气声在基频唱稳前已经起音，取起音峰前两帧。
      // 拨弦、击弦仍跟随清晰的瞬态，不统一提前整首。
      const peak = read(best, k) > 0.42
      const boundary = peak ? best : a
      let first = Math.max(0, boundary + (flexible ? -2 : peak ? 1 : 0))
      if (flexible && b - a >= 10) {
        const tail = notes.at(-1),
          prev = notes.at(-2)
        if (
          tail &&
          prev &&
          tail.midi !== k + 21 &&
          prev.midi === tail.midi &&
          tail.start === prev.end &&
          tail.end - tail.start < 0.16 &&
          a * hop - tail.end < 0.02
        ) {
          const joint = bowChange(
            tail.midi,
            k + 21,
            Math.round(tail.start / hop),
            first,
            a,
            hop,
            read,
            detected,
          )
          if (joint !== undefined && joint * hop - prev.start >= 0.04) {
            first = joint
            prev.end = tail.end
            notes.pop()
          }
        }
      }
      const put = (last: number) => {
        if (last - first < 5) return
        const start = first * hop,
          end = Math.min(last * hop, pcm.length / analysisRate)
        if (end - start < 0.03) return
        const prior = notes.at(-1)
        if (prior && prior.end > start) {
          if (start - prior.start < 0.04) return
          prior.end = start
        }
        notes.push({ midi: k + 21, start, end, velocity: velocity(first, last) })
        first = last
      }
      for (let t = first + 9; t < b - 5; t++) {
        const attack = read(t, k)
        if (
          attack < (flexible ? 0.55 : 0.36) ||
          read(t - 1, k) >= attack ||
          read(t + 1, k) > attack
        )
          continue
        const before = map[(t - 5) * keys + k]! / 255,
          after = map[(t + 4) * keys + k]! / 255
        const loud = Math.max(...rms.subarray(t, t + 7))
        const quiet = Math.min(...rms.subarray(t - 6, t))
        if (
          flexible
            ? loud > quiet * 1.65 && after > before + 0.15 && after > 0.46
            : (attack > 0.76 ||
                loud > quiet * 1.58 ||
                after > before + 0.165 ||
                (attack > 0.55 && loud > quiet * 1.22)) &&
              after > 0.48
        ) {
          put(t + 1)
        } else if (
          flexible &&
          t - first >= 14 &&
          b - t >= 11 &&
          attack >= 0.65 &&
          after >= 0.38 &&
          after - before >= 0.025 &&
          renewedTone(t, k, hop, read, rms, detected)
        ) {
          // 连奏的气口通常略早于模型给出的峰值。
          put(t - 1)
        } else if (
          !flexible &&
          t - first >= 10 &&
          b - t >= 9 &&
          sameKeyStrike(pcm, map, detected, t, k)
        ) {
          // 已从实际振动确认起点，不再将第二击推迟一帧。
          put(t)
        }
      }
      put(b)
    }
    a = b
  }
  const separate = flexible ? semitoneSteps(notes, hop, read, detected) : undefined
  const clean: Played[] = []
  for (const [j, n] of notes.entries()) {
    const last = clean.at(-1),
      next = notes[j + 1]
    const duration = n.end - n.start
    const before = last ? n.start - last.end : 10
    const after = next ? next.start - n.end : 10
    if (
      last &&
      n.midi === last.midi &&
      before > 0.001 &&
      before < 0.092 &&
      (flexible || duration < 0.15)
    ) {
      last.end = n.end
      continue
    }
    if (
      flexible &&
      next &&
      duration < 0.164 &&
      after < 0.081 &&
      next.end - next.start > duration * 1.4 &&
      Math.abs(n.midi - next.midi) === 1 &&
      !separate?.(n, next)
    ) {
      next.start = n.start
      continue
    }
    if (
      flexible &&
      last &&
      before < 0.05 &&
      duration < 0.138 &&
      Math.abs(n.midi - last.midi) <= 2 &&
      (after > 0.045 || next?.midi === last.midi)
    ) {
      last.end = n.end
      continue
    }
    clean.push(n)
  }
  // 先根据整段声音判断主奏归属。切短后再判断，轻声换气前的半段
  // 可能被当成伴奏串音，导致本来正确的第一键消失。
  const lead = ensemble
    ? excludeBackingJumps(clean, pcm, ensemble.mix, flexible ? ensemble.foreground : undefined)
    : clean
  if (!flexible) return { notes: lead, flexible, distinct }
  const phrased: Played[] = []
  const body = (t: number, k: number) => map[t * keys + k]! / 255
  function append(note: Played) {
    const turn = shortTurn(note, hop, read, body, detected)
    if (!turn) {
      phrased.push(note)
      return
    }
    const { first, last, midi } = turn
    const start = first * hop,
      end = last * hop
    phrased.push(
      { ...note, end: start },
      { start, end, midi, velocity: velocity(first, last) },
      { ...note, start: end, velocity: velocity(last, Math.round(note.end / hop)) },
    )
  }
  for (const note of lead) {
    const changes = repeatedBows(note, hop, read, rms, detected)
    let current = note
    for (const [i, at] of changes.entries()) {
      const start = at * hop
      append({ ...current, end: start })
      const last = changes[i + 1] ?? Math.round(note.end / hop)
      current = { ...note, start, velocity: velocity(at, last) }
    }
    append(current)
  }
  return { notes: phrased, flexible, distinct }
}

function median(values: number[]) {
  values.sort((a, b) => a - b)
  return (values[(values.length - 1) >> 1]! + values[values.length >> 1]!) / 2
}

// 先确认主奏频繁出现在中央。前奏或过门中只听见两侧的和声时，识别器
// 可能在高低声部间交替跳进。保留同声像的弱奏和有连贯旋律的独立声部。
function distantPassages(notes: Played[], position: number[], energy: number[]) {
  const distant = new Set<number>()
  const count = notes.length
  if (count < 24) return distant
  const typical = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(count * 0.65)]!
  const center = typical(position)
  if (center < 0.68) return distant
  const level = typical(energy)
  const line: number[] = []
  for (let i = 0; i < count; i++) {
    if (position[i]! >= Math.max(0.5, center * 0.7) && energy[i]! >= level / 4) line.push(i)
  }
  if (line.length < count / 3 || level < 1e-8) return distant
  let first = 0
  for (const end of [...line, count]) {
    const start = first
    first = end + 1
    const length = end - start
    if (length < 6 || notes[end - 1]!.end - notes[start]!.start < 3.5) continue
    const span = position.slice(start, end)
    if (span.some((p) => p >= center)) continue
    if (median(span) > center / 2 || median(energy.slice(start, end)) > level / 8) continue
    let leaps = 0
    for (let i = start + 1; i < end; i++) {
      if (Math.abs(notes[i]!.midi - notes[i - 1]!.midi) > 7) leaps++
    }
    if (leaps < Math.max(2, (length - 1) / 5)) continue
    for (let i = start; i < end; i++) distant.add(i)
  }
  return distant
}

// 主奏歇下来的空隙里，低声部有时会短暂成为最响的音。只有前后都能
// 听见更集中的同一音区，且这一音明显偏弱、偏离声像时，才把它留给伴奏。
// 用于减去主奏的音符和谱面必须一致，不能先扣掉再从谱上删除。
export function excludeBackingJumps(
  notes: Played[],
  focus: Float32Array,
  mix: Float32Array,
  foreground?: Float32Array,
) {
  if (focus === mix || notes.length < 5) return notes
  const energy: number[] = []
  const share: number[] = []
  const concentration = notes.map(({ start, end }) => {
    const stop = Math.min(mix.length, Math.round(Math.min(end, start + 0.2) * analysisRate))
    let center = 0
    let total = 0,
      lead = 0
    const begin = Math.round(start * analysisRate)
    for (let i = begin; i < stop; i++) {
      center += focus[i]! ** 2
      total += mix[i]! ** 2
      if (foreground) lead += foreground[i]! ** 2
    }
    if (foreground) share.push(total > 1e-8 ? lead / total : 0)
    energy.push(center / Math.max(1, stop - begin))
    return total > 1e-8 ? Math.sqrt(center / total) : 1
  })
  const distant = distantPassages(notes, concentration, energy)
  // 分轨模型可能把吹奏、擦弦分到人声轨。只有大多数主奏都在该轨里，
  // 才把它的休止作为证据，排除分散在两侧的短促伴奏音。
  const centered =
    notes.length >= 24 && share.filter((r) => r >= 0.25).length >= notes.length * 0.65
  const edge = centered ? median([...concentration]) * 0.8 : 0
  return notes.filter((note, i) => {
    if (distant.has(i)) return false
    if (centered && share[i]! < 0.03 && concentration[i]! < edge && note.end - note.start <= 0.46)
      return false
    const strength = concentration[i]!
    // 同一声像内的弱音、完整的低声部乐句和长跳音照常保留。
    if (strength > 0.45 || note.end - note.start > 0.46) return true
    let count = 0
    const position: number[] = []
    const velocity: number[] = []
    for (const direction of [-1, 1]) {
      const before = position.length
      for (let j = i + direction; notes[j]; j += direction) {
        const other = notes[j]!
        if (Math.abs(other.start - note.start) >= 2.2) break
        count++
        if (other.midi < note.midi + 5) continue
        position.push(concentration[j]!)
        velocity.push(other.velocity)
      }
      if (position.length === before) return true
    }
    return (
      position.length < Math.max(4, count * 0.65) ||
      median(position) <= strength * 1.5 ||
      median(velocity) < note.velocity + 5
    )
  })
}

function power(pcm: Float32Array) {
  let total = 0
  for (let i = 0; i < pcm.length; i += 4) total += pcm[i]! ** 2
  return total
}

// 弦乐、钢琴合奏里可能没有鼓。很弱的串音也会给出确定的 BPM，
// 此时改听主奏与和声；差一倍且起音足够密时，优先保留能容纳它们的网格。
export function instrumentalTempo(pcm: Float32Array, rhythm: Float32Array, notes: Onset[]) {
  if (power(rhythm) > power(pcm) * 0.001) {
    const drums = pulse(rhythm)
    if (drums) return drums
  }
  const tempo = estimateTempo(notes)
  const beat = pulse(pcm)
  if (!beat || (notes.length >= 8 && Math.abs(beat * 2 - tempo) <= 3)) return tempo
  return beat
}

// 只有一个独奏声部时，没有可分离的乐队。单看鼓和贝斯会误判
// 弦乐二重奏，因此还需核对是否有持续的第二个独立音高。
export function isolatedInstrument(
  pcm: Float32Array,
  rhythm: Float32Array,
  bass: Float32Array,
  map: Uint8Array,
) {
  if (power(rhythm) + power(bass) > power(pcm) * 0.025) return false
  let active = 0,
    polyphony = 0
  for (let i = 0; i < map.length / 2; i += keys) {
    let count = 0
    for (let j = 0; j < keys; j++) if (map[i + j]! > 127) count++
    if (count) active++
    if (count > 1) polyphony++
  }
  return polyphony < 0.22 * active
}
