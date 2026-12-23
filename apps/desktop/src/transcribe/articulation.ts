import type { Onset } from './pitch'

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
