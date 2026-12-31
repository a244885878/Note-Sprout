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

// 收声和整句力度共用换气边界。
export const phrasePause = 0.165
const maxShift = 2.25

function stroke(note: DemoEvent, prev: DemoEvent | undefined, raw: number, ceiling: number) {
  const level = Math.min(ceiling, raw)
  return {
    ...emphasis(note, prev),
    note,
    weight: Math.sqrt(clamp(note.seconds, 0.125, 0.5)),
    level,
    raw,
    room: ceiling - level,
    actual: 10 ** (level / 10),
    offset: 0,
    written: 0,
    shift: 0,
    reserve: 0,
  }
}
type Stroke = ReturnType<typeof stroke>

// 以谱面时间取对称窗口。长音权重稍高，单个拖腔不能决定整句的力度。
function neighborhood(phrase: Stroke[], mode: 'trend' | 'balance') {
  const trend = mode === 'trend'
  const span = trend ? 1.6 : 6.4
  let first = 0
  for (const n of phrase) {
    while (n.note.start - phrase[first]!.note.start >= span) first++
    let sum = 0,
      mass = 0,
      actual = 0,
      written = 0
    for (let k = first; k < phrase.length; k++) {
      const other = phrase[k]!
      const time = (other.note.start - n.note.start) / span
      if (time >= 1) break
      const w = other.weight * (1 - time * time)
      sum += w * (trend ? other.value : other.offset)
      mass += w
      if (!trend) {
        actual += w * other.actual
        written += w * other.written
      }
    }
    if (trend) {
      // 连续几音共同的渐强、回落比单个字头多展开一半。
      const value = 0.9 * n.value + 0.6 * (sum / mass)
      n.offset = n.level - value
      n.written = 10 ** (value / 10)
    } else {
      // 只平滑拿掉轻重后剩余的伴奏影响。兼顾平均分贝和总功率。
      const center = 0.5 * (sum / mass + 10 * Math.log10(actual / written))
      n.shift = clamp(center - n.offset, -maxShift, maxShift)
      n.reserve = Math.max(0, n.shift - n.room)
    }
  }
}

// 两侧分别从远到近处理，位于乐句中段的重音可同时参考前后两侧。
function neighbors(phrase: Stroke[], apply: (n: Stroke, near: Stroke, gap: number) => void) {
  for (const direction of [1, -1]) {
    for (let k = 1; k < phrase.length; k++) {
      const j = direction > 0 ? k : phrase.length - 1 - k
      const n = phrase[j]!
      const near = phrase[j - direction]!
      const gap = direction > 0 ? noteGap(near.note, n.note) : noteGap(n.note, near.note)
      apply(n, near, gap)
    }
  }
}

function keepAccent(n: Stroke, near: Stroke, gap: number) {
  // 伴奏托起轻带音时，只在紧邻的重音还有余量时补回对比，不再压低弱音。
  if (gap > 0.065) return
  const contrast = clamp(0.6 * (n.value - near.value - 0.5), 0, 1.35)
  if (!contrast) return
  const missing = near.level + near.shift + contrast - (n.level + n.shift)
  if (missing > 0) n.shift = Math.min(maxShift, n.room, n.shift + Math.min(contrast, missing))
}

export function shapePhrases(
  track: readonly DemoEvent[],
  targets: Float64Array,
  floor: Float64Array,
  boost: Float64Array,
  pressure?: Float64Array,
) {
  const ceiling = 20 * Math.log10(0.18)
  let shaped = false
  let until = 0
  while (until < track.length) {
    const start = until++
    if (!targets[start]) continue
    while (
      until < track.length &&
      targets[until] &&
      noteGap(track[until - 1]!, track[until]!) < phrasePause
    )
      until++
    if (until - start < 4) continue
    const phrase = track.slice(start, until).map((note, j) => {
      const i = start + j
      const raw = 20 * Math.log10(targets[i]!) + boost[i]!
      return stroke(note, j ? track[i - 1] : undefined, raw, ceiling)
    })
    if (!phrase.some((n) => n.measured)) continue
    neighborhood(phrase, 'trend')
    neighborhood(phrase, 'balance')
    // 先给高点留出空间，再保护弱音不被乐队盖住。
    neighbors(phrase, (n, near) => {
      const distance = Math.abs(n.note.start - near.note.start)
      n.reserve = Math.max(n.reserve, near.reserve - 0.65 * distance)
    })
    for (const [j, n] of phrase.entries()) {
      const guard = clamp(floor[start + j]! - n.level, -maxShift, 0)
      n.shift = Math.max(guard, n.shift - n.reserve * clamp(1 + (n.shift - n.room) / 3, 0, 1))
    }
    neighbors(phrase, keepAccent)

    // 在重音和收声确定后再整体抬起。最弱音决定需要多少，最响音决定能给多少。
    // 最多增加 1 dB，并保留至少两成余量给不同采样的起音差异。
    let need = 0
    let room = Infinity
    for (const [j, n] of phrase.entries()) {
      if (Math.abs(n.shift) < 0.025) n.shift = 0
      if (pressure) need = Math.max(need, pressure[start + j]! - n.level - n.shift)
      room = Math.min(room, n.room - n.shift)
    }
    const support = Math.min(1, need, 0.8 * Math.max(0, room))
    for (const [j, n] of phrase.entries()) {
      if (support >= 0.025) n.shift += support
      if (!n.shift) continue
      const i = start + j
      boost[i] = boost[i]! + (n.level - n.raw) + n.shift
      shaped = true
    }
  }
  return shaped
}
