import { noteGap, type DemoEvent } from '../../src/library/phrasing'

const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value))

// 谱面力度记录整颗音的强弱，字头还可能是轻带、渐入或强调。
// 略去刚起音时的一帧，只用约 130 ms 的平均功率，不追逐瞬时峰值。
export function attackStrength(note: DemoEvent) {
  const { levels, step, pianoAccentDb } = note.expression!
  const end = Math.min(levels.length, Math.round(0.14 / step))
  let energy = 0
  for (let j = 1; j < end; j++) energy += levels[j]! ** 2
  const onset = end > 1 ? clamp(10 * Math.log10(energy / (end - 1)), -3, 1.5) : 0
  const accent = pianoAccentDb ?? 0
  const strength = 0.17 * (note.velocity - 70) + 0.62 * accent + 0.65 * onset
  return { strength, onset, accent, end }
}

function emphasis(note: DemoEvent, prev?: DemoEvent) {
  const { strength, onset, accent, end } = attackStrength(note)
  // 句首和同键连击在制谱时已有轻触。原声字头饱满时给回少量支撑，
  // 明确的弱起和轻带仍然收住。改谱或缺失曲线处不向前查找。
  const repeat = prev && prev.midi === note.midi && noteGap(prev, note) <= 0.065
  const support =
    end >= 4 && (!prev || repeat) ? 0.7 * clamp(1 + (onset + Math.min(0, accent)) / 3, 0, 1) : 0
  return {
    value: clamp(strength + support, -7, 5.5),
    measured: Math.abs(accent) > 0.05 || Math.abs(onset) > 0.25,
  }
}

// 保留伴奏决定的大致位置，让整句的走向由演奏本身决定。移除各音的
// 轻重后，剩下的音量差主要来自附近的伴奏。只平滑这一部分。
export function shapePhrases(
  track: readonly DemoEvent[],
  targets: Float64Array,
  floor: Float64Array,
  boost: Float64Array,
) {
  const ceiling = 20 * Math.log10(0.18)
  let shaped = false
  const radius = 3.6
  let until = 0
  while (until < track.length) {
    const start = until++
    if (!targets[start]) continue
    while (
      until < track.length &&
      targets[until] &&
      noteGap(track[until - 1]!, track[until]!) < 0.18
    )
      until++
    if (until - start < 4) continue
    const phrase = track.slice(start, until).map((note, j) => {
      const i = start + j
      const { value, measured } = emphasis(note, j ? track[i - 1] : undefined)
      const raw = 20 * Math.log10(targets[i]!) + boost[i]!
      const level = Math.min(ceiling, raw)
      return {
        at: note.start,
        weight: Math.sqrt(clamp(note.seconds, 0.125, 0.5)),
        offset: level - value,
        level,
        raw,
        shift: 0,
        reserve: 0,
        actual: 10 ** (level / 10),
        written: 10 ** (value / 10),
        measured,
      }
    })
    if (!phrase.some((n) => n.measured)) continue
    // 长句的中心随旋律缓慢移动，不在任意固定小节处重新起伏。
    let first = 0
    for (const n of phrase) {
      while (n.at - phrase[first]!.at >= radius) first++
      let offset = 0,
        mass = 0,
        actual = 0,
        written = 0
      for (let k = first; k < phrase.length; k++) {
        const other = phrase[k]!
        const time = (other.at - n.at) / radius
        if (time >= 1) break
        const w = other.weight * (1 - time * time)
        offset += w * other.offset
        actual += w * other.actual
        written += w * other.written
        mass += w
      }
      // 同时参考平均分贝和总功率，避免强音扩展开以后整段变响。
      const center = 0.5 * (offset / mass + 10 * Math.log10(actual / written))
      n.shift = clamp(0.92 * (center - n.offset), -2.25, 2.25)
      n.reserve = Math.max(0, n.level + n.shift - ceiling)
    }
    // 重音若顶到上限，前后连贯的音一起留出空间，避免把连续渐强削成等响。
    for (const direction of [1, -1]) {
      for (let k = 1; k < phrase.length; k++) {
        const j = direction > 0 ? k : phrase.length - 1 - k
        const n = phrase[j]!
        const near = phrase[j - direction]!
        n.reserve = Math.max(n.reserve, near.reserve - 0.65 * Math.abs(n.at - near.at))
      }
    }
    for (const [j, n] of phrase.entries()) {
      const i = start + j
      const guard = Math.max(-2.25, Math.min(0, floor[i]! - n.level))
      const shift = Math.max(
        guard,
        n.shift - n.reserve * clamp(1 + (n.level + n.shift - ceiling) / 3, 0, 1),
      )
      if (Math.abs(shift) < 0.025) continue
      boost[i] = boost[i]! + (n.level - n.raw) + shift
      shaped = true
    }
  }
  return shaped
}
