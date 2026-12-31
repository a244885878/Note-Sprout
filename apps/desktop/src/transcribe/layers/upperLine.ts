import type { keyEvidence } from '../pitch/keyEvidence'

type Evidence = (slot: number, midi: number) => ReturnType<typeof keyEvidence>
type Key = { slot: number; midi: number; velocity: number }
type Path = { slot: number; midi: number; score: number; previous?: Path }

// 分解和弦上方的独立琴键有自己的起音。减去前两格尚未消失的余振，
// 并检查同一时刻低八度、十二度等较低基音，避免把和弦泛音认作高音键。
function attack(frames: Float64Array[], slot: number, reference: number, before?: Float64Array) {
  const frame = frames[slot]!
  const rise = (k: number) => {
    const last = (frames[slot - 1] ?? before)?.[k] ?? 0
    const earlier = last < reference * 0.065 ? 0 : (frames[slot - 2]?.[k] ?? 0) * 0.8
    return Math.max(0, frame[k]! - Math.max(last, earlier))
  }
  let best = 0,
    key = 0
  for (let k = 48; k <= 93; k++) {
    const value = frame[k]!
    const change = rise(k)
    if (change < value * 0.21 || value < frame[k - 1]! || value < frame[k + 1]!) continue
    const lower = Math.max(
      rise(k - 12) * 1.17,
      rise(k - 19) * 0.78,
      rise(k - 24) * 0.63,
      rise(k - 28) * 0.32,
    )
    if (change < lower * 0.79) continue
    const body = change - lower * 0.74 + Math.min(change, rise(k + 12)) * 0.53
    if (body < reference * 0.126) continue
    const strength = body * Math.min(2.75, 2 ** ((k - 60) / 16))
    if (strength > best) {
      best = strength
      key = k
    }
  }
  if (best > reference * 0.2)
    return { midi: key, level: frame[key]! / reference, rise: rise(key) / reference }
}

// 低音与琴键同时进入时，听下一格能分清二者。低音已收而八度上方
// 反而在增强，或中间有独立的级进，才把它当作被遮住的旋律。
function answer(frames: Float64Array[], reference: number, from: Key, to: Key) {
  let best = 0
  let note: Key | undefined
  for (let slot = from.slot + 2; slot < to.slot; slot++) {
    const frame = frames[slot]!
    if (frame[from.midi]! > reference * 0.22) continue
    const after = frames[slot + 1]!
    for (let midi = Math.max(60, from.midi - 12); midi <= Math.min(93, from.midi + 12); midi++) {
      if (midi === from.midi || midi === to.midi) continue
      const value = frame[midi]!
      if (value <= frame[midi - 1]! || value <= frame[midi + 1]!) continue
      const rise = (value - frames[slot - 1]![midi]!) / reference
      const held = after[midi]! / reference
      const jump = Math.abs(to.midi - midi)
      const between = (from.midi - midi) * (to.midi - midi) < 0
      const step = between && jump <= 4 && Math.abs(from.midi - midi) <= 4
      if (step) {
        if (held < 0.13 || rise < 0.2 || value < 0.28 * reference) continue
      } else if (
        slot + 2 > to.slot ||
        jump > 12 ||
        rise < 0.3 ||
        held < 0.44 ||
        after[midi]! < value
      )
        continue
      if (
        [12, 19, 24].some(
          (n) =>
            frame[midi - n]! - frames[slot - 1]![midi - n]! >= rise * reference &&
            after[midi - n]! >= after[midi]!,
        )
      )
        continue
      const score = rise + Math.min(held, 0.6) + (step ? 0.35 : 0)
      if (score > best) {
        best = score
        note = { slot, midi, velocity: Math.round(35 + 11 * Math.min(1, rise)) }
      }
    }
  }
  return note
}

// 弦乐等持续声部叠上来后，单帧最响的音经常是低音或内声部。
// 合奏里几个和弦音能同时带出高八度的泛音。按整句统计高音区独立的
// 谱峰。只有零星高峰时，让中声部的旋律更容易被选中，避免每一拍跳换声部。
function middleWeight(frames: Float64Array[], start: number, end: number, reference: number) {
  if (end - start < 8) return 0
  let treble = 0
  for (let i = start; i < end; i++) {
    const frame = frames[i]!
    for (let k = 76; k <= 93; k++) {
      const level = frame[k]!
      if (
        level > reference * 0.3 &&
        level > frame[k - 12]! * 1.3 &&
        level > frame[k - 1]! &&
        level > frame[k + 1]!
      ) {
        treble++
        break
      }
    }
  }
  return Math.min(1, Math.max(0, (0.45 - treble / (end - start)) * 5))
}

// 低音和旋律同拍起奏，低音稍响时，检查有独立增长且持续到下一格的
// 上方谱峰。低音的二至五次泛音不算另一个声部。
function sustainedHits(
  attacks: ReturnType<typeof attack>[],
  frames: Float64Array[],
  start: number,
  end: number,
  reference: number,
) {
  const hits = attacks.slice()
  for (let i = start; i < end; i++) {
    const hit = attacks[i]
    if (!hit || hit.midi >= 67) continue
    const frame = frames[i]!
    let threshold = Math.max(0.32, hit.rise * 0.65)
    for (let midi = 67; midi <= 93; midi++) {
      const level = frame[midi]! / reference
      const rise = level - (frames[i - 1]?.[midi] ?? 0) / reference
      if (
        rise < threshold ||
        level < 0.36 ||
        frame[midi]! <= Math.max(frame[midi - 1]!, frame[midi + 1]!) ||
        (frames[i + 1]?.[midi] ?? 0) < reference * 0.27 ||
        [12, 19, 24, 28].includes(midi - hit.midi)
      )
        continue
      threshold = rise
      hits[i] = { midi, level, rise }
    }
  }
  return hits
}

// 在一整段上选有持续支持的旋律路径，只在换音时落键。
function sustainedLine(
  frames: Float64Array[],
  peaks: number[],
  start: number,
  end: number,
  reference: number,
  attacks: ReturnType<typeof attack>[],
  evidence?: Evidence,
) {
  const middle = middleWeight(frames, start, end, reference)
  // 在这一组起音中选择声部，原始测量留给相邻乐段判断交界。
  const hits = middle > 0.5 ? sustainedHits(attacks, frames, start, end, reference) : attacks
  const center = 70 - 7 * middle
  let paths: Path[] = []
  for (let slot = start; slot < end; slot++) {
    const frame = frames[slot]!
    const next: Path[] = []
    for (let k = 60; k <= 93; k++) {
      const value = frame[k]!
      const harmonic = Math.min(value, frame[k + 12]! + (frame[k + 19] ?? 0) * 0.7)
      const lower = Math.min(1, 0.5 + (0.48 * value) / (frame[k - 12]! + 0.0001))
      const peak = value > frame[k - 1]! && value > frame[k + 1]! ? 1 : 0.35
      const held = Math.min(value, frames[slot + 1]?.[k] ?? 0)
      const change = Math.max(0, value - (frames[slot - 1]?.[k] ?? 0))
      const support = (value + harmonic * 0.65) * lower * peak + held * 0.6 + change * 0.2
      // 多个声部同时响起时，单个很响的和弦音不应压过前后都在唱的旋律。
      // 稀疏的收尾仍看实际强弱，让独立起音可以自然接过旋律。
      const level = peaks[slot]! >= 6 ? Math.min(0.6, support / reference) : support / reference
      // 弦乐铺底时优先跟随实际起奏并持续到下一格的上声部。
      // 仅凭一个很高的泛音，不应让旋律停在同一键好几拍。
      const hit = hits[slot]
      const onset =
        hit?.midi === k && k >= 67 && held > reference * 0.2 ? Math.min(1, hit.rise) * 0.75 : 0
      // 模型只辅助选择当前实测到的音，最多调整 15% 的权重。
      const prob = middle > 0 && value > 0 ? evidence?.(slot, k)?.mean : undefined
      const weight =
        prob === undefined ? 1 : 1 + middle * Math.max(-0.15, Math.min(0.15, (prob - 0.27) * 0.6))
      const register = 1 + Math.min(2.1, Math.max(0, k - center) * 0.15)
      const score = (Math.log1p(level) + onset) * register * weight
      let previous: Path | undefined,
        best = 0
      for (const prior of paths) {
        const jump = Math.abs(prior.midi - k)
        const leap = Math.max(0, jump - 5) * 0.12 * middle
        const continuity = prior.score - (jump ? 0.54 + jump * 0.043 + leap : 0)
        if (!previous || continuity > best) {
          best = continuity
          previous = prior
        }
      }
      next.push({ slot, midi: k, score: score + best, previous })
    }
    paths = next
  }
  const line: Path[] = []
  let path: Path | undefined = paths.reduce((a, b) => (a.score > b.score ? a : b))
  while (path) {
    line.push(path)
    path = path.previous
  }
  const keys: Key[] = []
  let sounding = 0
  for (const { midi, slot } of line.reverse()) {
    const level = frames[slot]![midi]! / reference
    const before = (frames[slot - 1]?.[midi] ?? 0) / reference
    const after = (frames[slot + 1]?.[midi] ?? 0) / reference
    // 渐强时第一次达到起音门限才落键。已发声后允许短时回落，
    // 除非有新的强起音或明确停顿，不因跨过同一门限再次敲键。
    if (level < 0.095) sounding = 0
    const swelling =
      level >= 0.095 &&
      level > before * 1.15 &&
      after > 0.28 &&
      (middle < 0.5 || after < level * 3.5)
    const renewed = before < 0.2 && level > 0.43 && keys.at(-1)?.slot !== slot - 1
    if ((level >= 0.2 || swelling) && (sounding !== midi || renewed)) {
      const strength = Math.min(1, Math.max(level, after * 0.85))
      keys.push({ midi, slot, velocity: Math.round(47 + 15 * strength) })
      sounding = midi
    }
  }
  // 持续弦乐盖住换气间的钢琴时，旋律路径会连续几拍停在同一键。
  // 只接入原分轨里有独立起音、下一格仍在响的琴键。前后各留一格，
  // 不把一个和弦的几个泛音拆成跑动，也不跨过安静的休止。
  // 合奏结束的最后一格也可能有收束音。只有独立起音、持续音都明确，
  // 且还能向后核对一格时，才保留这个位置。
  const terminal = hits[end - 1]
  const landing = terminal && evidence?.(end - 1, terminal.midi)
  const closing = landing && landing.onset > 0.7 && landing.mean > 0.48 && end < frames.length
  const result: Key[] = []
  for (const [i, note] of keys.entries()) {
    result.push(note)
    const until = keys[i + 1]?.slot ?? (closing ? end + 1 : end)
    for (let slot = note.slot + 2; slot <= until - 2; slot++) {
      const hit = hits[slot]
      if (!hit || hit.midi < 60 || hit.midi === result.at(-1)!.midi) continue
      const held = frames[slot]![note.midi]! / reference
      if (
        hit.level < 0.36 ||
        hit.rise < Math.max(0.28, held * 0.85) ||
        hit.rise < hit.level * 0.5 ||
        frames[slot + 1]![hit.midi]! < reference * 0.18
      )
        continue
      result.push({ slot, midi: hit.midi, velocity: Math.round(34 + 11 * Math.min(1, hit.rise)) })
      slot++
    }
    const next = keys[i + 1]
    if (next && until - note.slot >= 6 && result.at(-1) === note) {
      const response = answer(frames, reference, note, next)
      if (response) result.push(response)
    }
  }
  return result
}

// 先保留听得到的起奏时刻，再判断是否误跟了泛音。不能在寻找整句旋律时
// 直接给某一帧减分，否则跟踪器会绕开真实的短音，连后面的起拍也会丢失。
function resolveOctaves(keys: Key[], frames: Float64Array[], evidence: Evidence) {
  let paths: Path[] = []
  for (const [i, n] of keys.entries()) {
    const { slot, midi } = n
    const candidates = [{ midi, merit: 0 }]
    const frame = frames[slot]!
    const strength = frame[midi - 12]! / Math.max(1e-8, frame[midi]!)
    const high = evidence(slot, midi)
    if (high && high.mean < 0.3 && midi >= 60 && strength > 0.36) {
      const root = evidence(slot, midi - 12)
      // 低音区需要独立的起音。高声部还可以用连续几个相邻键判断音区，
      // 但低八度必须在原始频谱和音符模型里都存在。
      if (
        root &&
        ((root.mean > 0.45 && root.onset > 0.7 && high.peak < 0.3) ||
          (midi >= 72 && root.mean > 0.25 && root.mean - high.mean > 0.12 && strength > 0.56))
      ) {
        const merit = (root.mean - high.mean) * 2 + 0.22 * Math.log2(strength) - 0.63
        candidates.push({ midi: midi - 12, merit })
      }
    }
    const linked = i && slot - keys[i - 1]!.slot <= 5
    paths = candidates.map(({ midi: key, merit }) => {
      let previous: Path | undefined,
        best = 0
      for (const prior of paths) {
        const span = Math.abs(key - prior.midi)
        // 八度之间的交替可能是两条独立的声部。修正后若变成连续同键，
        // 第二下也应能听见新的起音，不能把低声部的延音又敲一次。
        const repeats = linked && !span && midi !== keys[i - 1]!.midi
        const penalty = repeats && (evidence(slot, key)?.onset ?? 0) < 0.5 ? 1.6 : 0
        const value = prior.score - penalty - (linked ? Math.max(0, span - 5) * 0.1 : 0)
        if (!previous || value > best) {
          best = value
          previous = prior
        }
      }
      return { midi: key, slot, score: best + merit, previous }
    })
  }
  if (!paths.length) return
  let path: Path | undefined = paths.reduce((a, b) => (a.score >= b.score ? a : b))
  for (let i = keys.length - 1; path; i--, path = path.previous) keys[i]!.midi = path.midi
}

export function upperLine(
  slots: number,
  spectrum: (slot: number, detune: number) => Float64Array,
  before?: Float64Array,
  evidence?: Evidence,
) {
  const frames = Array.from({ length: slots }, (_, i) => spectrum(i, 0))
  const peaks = frames.map((frame) => Math.max(...frame.subarray(48, 94))).sort((a, b) => a - b)
  const reference = Math.max(
    0.0001,
    peaks[Math.floor(peaks.length * 0.8)] ?? 0,
    (peaks.at(-1) ?? 0) * 0.12,
  )
  const hits = frames.map((_, slot) => attack(frames, slot, reference, before))
  const high = hits.filter((n) => n && n.midi >= 76 && n.level > 0.4 && n.rise > 0.31)
  // 零星高频泛音不足以认定有独立高声部，交回原来的拨弦和人声应答处理。
  if (high.length < 3 || new Set(high.map((n) => n!.midi)).size < 2) return
  // 高音每个半音间隔几十赫兹，弦乐颤音会离开窄窗。确认有高声部后
  // 再补听中心频率两侧，避免只因振动偏离十二平均律便误判为休止。
  for (const [i, frame] of frames.entries()) {
    const left = spectrum(i, -0.185)
    const right = spectrum(i, 0.185)
    for (let k = 60; k < frame.length; k++)
      frame[k] = Math.max(frame[k]!, left[k]! * 0.94, right[k]! * 0.94)
  }
  const crowded = frames.map((frame) => {
    let peaks = 0
    for (let k = 48; k <= 105; k++)
      if (frame[k]! > reference * 0.22 && frame[k]! > frame[k - 1]! && frame[k]! > frame[k + 1]!)
        peaks++
    return peaks
  })
  const dense = (i: number) =>
    crowded.slice(Math.max(0, i - 5), i + 6).filter((n) => n >= 5).length >= 5
  const keys: Key[] = []
  for (let i = 0; i < frames.length; i++) {
    if (dense(i)) {
      const start = i
      while (i + 1 < frames.length && dense(i + 1)) i++
      const sustained = sustainedLine(frames, crowded, start, i + 1, reference, hits, evidence)
      const first = sustained[0]
      const prior = keys.at(-1)
      // 独奏进入合奏的第一格，跟踪器可能立即转向同一根弦的高八度。
      // 原键仍在变强且没有独立高音起奏时，让原键自然延续。
      if (
        first &&
        prior &&
        first.slot === prior.slot + 1 &&
        first.midi === prior.midi + 12 &&
        hits[first.slot]?.midi === prior.midi &&
        frames[first.slot]![prior.midi]! > 2 * frames[first.slot]![first.midi]!
      ) {
        sustained.shift()
      }
      keys.push(...sustained)
      continue
    }
    const hit = hits[i]
    if (!hit) continue
    const midi = hit.midi
    const prev = keys.at(-1)
    if (
      prev &&
      prev.midi === midi &&
      i - prev.slot <= 3 &&
      frames[i - 1]![midi]! > reference * 0.065 &&
      (hit.rise < 0.31 || hit.level < 0.86)
    )
      continue
    // 独奏段的低音分解和弦不宜与上方旋律等响。同样的起音频谱，
    // 音区越高的弦衰减越快，给它留出由弱起到落脚的力度范围。
    const treble = Math.max(0, Math.min(1, (midi - 71) / 7))
    const lower = 17 + 17 * Math.sqrt(Math.min(1.6, hit.level))
    const upper = 24 + 29 * Math.min(1.28, hit.level)
    keys.push({
      slot: i,
      midi,
      velocity: Math.round(lower + (upper - lower) * treble),
    })
  }
  if (evidence) resolveOctaves(keys, frames, evidence)
  const bars = Array.from({ length: frames.length / 8 }, () => ({
    strum: Array<number>(8).fill(0),
    pattern: Array<number>(8).fill(0),
    carry: 0,
  }))
  for (const [index, note] of keys.entries()) {
    const { slot, midi, velocity } = note
    const bar = bars[Math.floor(slot / 8)]!
    bar.pattern[slot % 8] = midi
    bar.strum[slot % 8] = velocity
    // 起拍格必须能单独定位，跨线时记录原音还在响的格数。
    // 不把下一小节改成另一次击键，也不能因跨线提前制音。
    const edge = slot - (slot % 8) + 8
    const end = Math.min(keys[index + 1]?.slot ?? frames.length, edge + 8)
    for (let j = slot + 1; j < end; j++) {
      if (frames[j]![midi]! < reference * 0.055) break
      if (j < edge) bar.strum[j % 8] = -1
      else bar.carry++
    }
  }
  return bars
}
