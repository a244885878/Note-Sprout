type Key = { slot: number; midi: number; velocity: number }
type Path = { slot: number; midi: number; score: number; previous?: Path }

// 分解和弦上方的独立琴键有自己的起音。减去前两格尚未消失的余振，
// 并检查同一时刻低八度、十二度等较低基音，避免把和弦泛音认作高音键。
function attack(frames: Float64Array[], slot: number, reference: number) {
  const frame = frames[slot]!
  const rise = (k: number) => {
    const last = frames[slot - 1]?.[k] ?? 0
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

// 弦乐等持续声部叠上来后，单帧最响的音经常是低音或内声部。
// 在一整段上选有持续支持的旋律路径，只在换音时落键。
function sustainedLine(
  frames: Float64Array[],
  peaks: number[],
  start: number,
  end: number,
  reference: number,
  hits: ReturnType<typeof attack>[],
) {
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
      const score = Math.log1p(level) * (1 + Math.min(2.35, Math.max(0, k - 70) * 0.15))
      let previous: Path | undefined,
        best = 0
      for (const prior of paths) {
        const jump = Math.abs(prior.midi - k)
        const continuity = prior.score - (jump ? 0.54 + jump * 0.043 : 0)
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
    const swelling = level >= 0.095 && level > before * 1.15 && after > 0.28
    if ((level >= 0.2 || swelling) && (sounding !== midi || (before < 0.2 && level > 0.43))) {
      const strength = Math.min(1, Math.max(level, after * 0.85))
      keys.push({ midi, slot, velocity: Math.round(47 + 15 * strength) })
      sounding = midi
    }
  }
  // 持续弦乐盖住换气间的钢琴时，旋律路径会连续几拍停在同一键。
  // 只接入原分轨里有独立起音、下一格仍在响的琴键。前后各留一格，
  // 不把一个和弦的几个泛音拆成跑动，也不跨过安静的休止。
  const result: Key[] = []
  for (const [i, note] of keys.entries()) {
    result.push(note)
    const until = keys[i + 1]?.slot ?? end
    for (let slot = note.slot + 2; slot <= until - 2; slot++) {
      const hit = hits[slot]
      if (!hit || hit.midi < 60 || hit.midi === result.at(-1)!.midi) continue
      const held = frames[slot]![note.midi]! / reference
      if (
        hit.level < 0.5 ||
        hit.rise < Math.max(0.3, held * 1.3) ||
        hit.rise < hit.level * 0.5 ||
        frames[slot + 1]![hit.midi]! < reference * 0.18
      )
        continue
      result.push({ slot, midi: hit.midi, velocity: Math.round(34 + 11 * Math.min(1, hit.rise)) })
      slot++
    }
  }
  return result
}

export function upperLine(slots: number, spectrum: (slot: number, detune: number) => Float64Array) {
  const frames = Array.from({ length: slots }, (_, i) => spectrum(i, 0))
  const peaks = frames.map((frame) => Math.max(...frame.subarray(48, 94))).sort((a, b) => a - b)
  const reference = Math.max(
    0.0001,
    peaks[Math.floor(peaks.length * 0.8)] ?? 0,
    (peaks.at(-1) ?? 0) * 0.12,
  )
  const hits = frames.map((_, slot) => attack(frames, slot, reference))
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
      keys.push(...sustainedLine(frames, crowded, start, i + 1, reference, hits))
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
    // 高音区的弱起和落脚音差距明显，不给所有高音同样的重击。
    const weight = midi >= 70 ? 36 : 31
    keys.push({
      slot: i,
      midi,
      velocity: Math.round(
        midi >= 76
          ? 32 + 17 * Math.min(1.32, hit.level)
          : weight + 9 * Math.min(1.2, Math.sqrt(hit.level)),
      ),
    })
  }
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
