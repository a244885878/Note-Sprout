import { analysisRate, type Onset } from '../pitch/pitch'

// 上下两个八度在约一秒内都有多帧支持，才视作叠唱候选。
export function layeredVoice(detected: Float32Array, tick: number, midi: number) {
  let high = 0,
    low = 0
  const center = Math.round(tick / 1.6)
  for (let i = Math.max(0, center - 30); i <= center + 30 && 2 * i + 1 < detected.length; i++) {
    if (detected[i * 2 + 1]! < 0.32) continue
    const diff = detected[i * 2]! - midi
    if (Math.abs(diff) < 1.6) high++
    if (Math.abs(diff + 12) < 1.6) low++
  }
  return low >= 5 && high >= 5
}

// 叠唱一起开口时，稳定的音高可能到第二个字才出现。只向前延伸到同一段
// 连续的强字头，排除已有其他音高的滑入，以及高频为主的吸气声和擦音。
export function layeredEntries(
  notes: Onset[],
  pitch: Float32Array,
  levels: Float32Array,
  detected: Float32Array,
  pcm: Float32Array,
  bpm: number,
) {
  const step = Math.round(3000 / bpm)
  const frame = analysisRate / 100
  for (const [i, n] of notes.entries()) {
    if (n.start - (notes[i - 1]?.end ?? 0) < 0.28) continue
    const at = Math.round(n.start * 100)
    if (!layeredVoice(detected, at, n.midi)) continue
    const end = Math.min(at + 18, Math.round(n.end * 100))
    const peak = Math.max(...levels.subarray(at, end))
    if (peak < 0.05) continue
    let first = at,
      loud = 0
    while (first > at - 18 && levels[first - 1]! > peak * 0.22 && !pitch[first - 1]) {
      first--
      if (levels[first]! > peak * 0.46) loud++
    }
    if (loud < 6 || first === at - 18) continue
    while (first < at && levels[first]! < peak * 0.37) first++
    if (at - first < 6) continue
    let energy = 0,
      slope = 0
    for (let j = first * frame + 1; j < at * frame; j++) {
      energy += pcm[j]! ** 2
      slope += (pcm[j]! - pcm[j - 1]!) ** 2
    }
    if (!energy || slope > energy * 0.95) continue
    n.start = first / 100

    // 若原来的落键紧邻收音低谷，让第二键接在这次重新发声的地方。
    const next = notes[i + 1]
    if (
      !next ||
      next.start - n.end > 0.02 ||
      next.start - at / 100 > 0.17 ||
      Math.abs(next.midi - n.midi) > 2 ||
      at - first < 11
    )
      continue
    let dip = at
    for (let j = Math.max(first + 10, at - 3); j <= at + 2; j++)
      if (levels[j]! < levels[dip]!) dip = j
    if (
      levels[dip]! > peak * 0.34 ||
      Math.max(...levels.subarray(first, dip)) < peak * 0.7 ||
      next.end * 100 - dip < 9
    )
      continue
    n.end = next.start = (dip + 1) / 100
    // 第二键拉长后，只在能听见再次收音的同键内校正下个字，最多提前 120 ms。
    const tail = notes[i + 2]
    if (!tail || tail.midi !== next.midi || tail.start - next.end > 0.02) continue
    const until = Math.round(tail.start * 100)
    const span = until - dip - 1
    if (span < step * 1.35 || span > step * 2.2) continue
    const from = Math.max(dip + step, until - 13)
    let trough = from
    for (let j = from; j < until; j++) if (levels[j]! < levels[trough]!) trough = j
    const shoulder = Math.min(
      Math.max(...levels.subarray(trough - 7, trough)),
      Math.max(...levels.subarray(trough + 1, trough + 8)),
    )
    if (levels[trough]! < shoulder * 0.56) next.end = tail.start = (trough + 1) / 100
  }
}

// 双声部一同收尾时，末字可能只留下几帧主唱的基音。只续接同音，
// 需要新的响度台阶和该字头自己的基音，不能跨过换气复用上一个字。
export function recoverAccents(
  notes: Onset[],
  pitch: Float32Array,
  levels: Float32Array,
  detected: Float32Array,
) {
  const result: Onset[] = []
  for (const [i, n] of notes.entries()) {
    result.push(n)
    const next = notes[i + 1]
    if (!next || next.start - n.end < 0.28 || n.end - n.start < 0.13) continue
    const end = Math.round(n.end * 100)
    if (!layeredVoice(detected, end, n.midi)) continue
    const maximum = Math.max(...levels.subarray(Math.max(0, end - 22), end))
    let rise = end
    for (let j = end; j < end + 16; j++) if (levels[j]! > levels[rise]!) rise = j
    const loud = levels[rise]!
    if (rise - end < 5 || loud < maximum * 0.62 || loud < 0.04) continue
    const floor = Math.min(...levels.subarray(end, rise - 2))
    if (loud < floor * 2.2) continue
    const matching = pitch
      .subarray(rise - 4, rise + 5)
      .filter((value) => Math.abs(value - n.midi) < 1)
    if (matching.length < 3) continue
    let from = rise,
      to = rise
    while (from > end && levels[from - 1]! > loud * 0.44) from--
    const limit = Math.min(Math.round(next.start * 100), rise + 22)
    while (to < limit && levels[to]! > loud * 0.29) to++
    if (to - from >= 10) result.push({ midi: n.midi, start: from / 100, end: to / 100 })
  }
  return result
}

// 10 ms 的基频帧里，短促的清辅音可能没有音高。用两侧元音的响度和
// 模型置信度确认再起音；单纯的颤音、渐强、持续滑音不拆成一串新按键。
export function articulate(
  notes: Onset[],
  pitch: Float32Array,
  levels: Float32Array,
  detected: Float32Array,
) {
  const confidence = (i: number) => detected[2 * Math.round((i * 10 + 5) / 16) + 1] ?? 0
  const result: Onset[] = []
  const energy = (i: number) => (levels[i - 1]! + 2 * levels[i]! + levels[i + 1]!) / 4
  alignOctaves(notes, pitch, detected)
  const original = pitch.slice()
  for (let i = 2; i < original.length - 2; i++) {
    if (!original[i]) continue
    const nearby = original
      .slice(i - 2, i + 3)
      .filter(Boolean)
      .sort()
    const median = nearby[nearby.length >> 1]!
    if (nearby.length >= 3 && Math.abs(median - original[i]!) > 0.75) pitch[i] = median
  }
  for (const note of notes) {
    let start = Math.round(note.start * 100)
    const end = Math.round(note.end * 100)
    function emit(until: number) {
      // 用稳定元音找按键，连续的倚音和滑音仍保存在同一音的曲线上。
      let best = 0,
        key = note.midi
      for (let n = note.midi - 1; n <= note.midi + 1; n++) {
        let weight = 0
        for (let i = start; i < until; i++) {
          const diff = pitch[i]! - n
          weight += levels[i]! * (0.3 + confidence(i)) * Math.exp(-diff * diff * 2.5)
        }
        if (n === note.midi) weight *= 1.18
        if (weight > best) {
          best = weight
          key = n
        }
      }
      const previous = result.at(-1)
      // 换气前的清辅音偶尔被识别成远离元音的弱短音。保留有稳定依据的快速跳进。
      if (
        until - start <= 10 &&
        previous &&
        start / 100 - previous.end < 0.08 &&
        Math.abs(previous.midi - key) > 4 &&
        !Array.from({ length: until - start }, (_, i) => confidence(start + i)).some(
          (v) => v > 0.62,
        )
      ) {
        start = until
        return
      }
      if (
        previous &&
        previous.end === start / 100 &&
        until - start < 10 &&
        Math.abs(previous.midi - key) <= 1 &&
        best < 0.32
      ) {
        previous.end = until / 100
      } else result.push({ start: start / 100, end: until / 100, midi: key })
      start = until
    }
    for (let i = start + 11; i <= end - 11; i++) {
      const valley = energy(i)
      if (valley > energy(i - 1) || valley >= energy(i + 1)) continue
      const shoulder = Math.min(
        Math.max(...levels.subarray(i - 9, i - 3)),
        Math.max(...levels.subarray(i + 3, i + 10)),
      )
      if (valley > shoulder * 0.56 || shoulder < 0.01) continue
      if (valley > shoulder * 0.27 && confidence(i) > 0.4 && pitch[i]) continue
      if (!pitch[i - 6] || !pitch[i + 6]) continue
      emit(i)
      i += 10
    }
    emit(end)
  }
  return result
}

// 主唱与低八度伴唱叠在一起时，逐帧选择会使同一个字中途掉八度。
// 只在整段都偏低、且模型反复在两个八度间切换时，按乐句选取持续的主声部。
// 单独的低音、真正的换区以及模型始终只看到一个声部时，保留原判定。
function alignOctaves(notes: Onset[], pitch: Float32Array, detected: Float32Array) {
  const voiced = pitch.filter(Boolean).sort()
  const center = voiced[voiced.length >> 1] ?? 60
  let from = 0
  let layeredEnd = -Infinity
  while (from < notes.length) {
    const first = notes[from]!
    if (first.midi > center - 8) {
      from++
      continue
    }
    let end = from + 1
    while (
      end < notes.length &&
      notes[end]!.midi <= center - 8 &&
      notes[end]!.start - notes[end - 1]!.end < 0.55
    )
      end++
    const group = notes.slice(from, end)
    from = end
    // 短暂回到高声部也会把一句切成两组。低音组只有一个字时仍要核对
    // 两个八度的证据，否则一次切分就会丢掉后面整句的声部。
    const long = group.at(-1)!.end - first.start >= 0.55
    let low = 0,
      high = 0,
      changes = 0,
      last = 0
    for (const n of group) {
      let upper = 0,
        lower = 0
      for (let j = Math.ceil(n.start / 0.016); j < n.end / 0.016; j++) {
        if ((detected[j * 2 + 1] ?? 0) < 0.4) continue
        const diff = detected[j * 2]! - n.midi
        const voice = Math.abs(diff) < 1.6 ? 1 : Math.abs(diff - 12) < 1.6 ? 2 : 0
        if (!voice) continue
        if (last && last !== voice) changes++
        last = voice
        if (voice === 2) upper++
        else lower++
      }
      high += upper
      low += lower
    }
    const layered = long && changes >= 4 && low >= 4 && high >= low * 2
    const dominated = long && high >= 20 && high > low * 6 && low > 0
    // 重唱的下一句可能只是低声部略响。换气后若两个声部仍反复交替，
    // 沿用上一句选定的声部；独唱低音或真正的八度下行不满足交替条件。
    const continuation =
      first.start - layeredEnd < 1.5 && changes >= 2 && high >= 6 && high * 2 >= low
    if (!layered && !dominated && !continuation) continue
    layeredEnd = group.at(-1)!.end
    for (const n of group) {
      n.midi += 12
      for (let j = Math.round(n.start * 100); j < Math.round(n.end * 100); j++)
        if (pitch[j] && Math.abs(pitch[j]! + 12 - n.midi) < 4) pitch[j] = pitch[j]! + 12
    }
  }
}
