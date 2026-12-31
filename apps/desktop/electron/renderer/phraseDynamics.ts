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
const balanceSpan = 6.4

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
    residual: 0,
    extra: 0,
  }
}
type Stroke = ReturnType<typeof stroke>

// 以谱面时间取对称窗口。长音权重稍高，单个拖腔不能决定整句的力度。
function neighborhood(phrase: Stroke[], mode: 'trend' | 'balance') {
  const trend = mode === 'trend'
  const span = trend ? 1.6 : balanceSpan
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

// 伴奏渐强，主旋律却可能在回落。先比较附近几个音和长句各自还缺多少力度，
// 再对照字头，避免补偿时把原本的轻带抬成重音。已给弱音留出的支撑不回收。
function restoreDirection(phrase: Stroke[], bed: Float64Array, start: number, support: number) {
  const room = (n: Stroke) => Math.max(0, Math.min(maxShift, n.room - support) - n.shift)
  const accent = (n: Stroke) => n.value - n.level - n.shift
  let quiet = Infinity,
    loud = -Infinity
  for (const [j, n] of phrase.entries()) {
    // 两个连续音都感受到变化，才算伴奏的起伏。忽略单独的鼓点和短暂停顿。
    if (j > 0) {
      const a = bed[start + j - 1]!
      const b = bed[start + j]!
      quiet = Math.min(quiet, Math.max(a, b))
      loud = Math.max(loud, Math.min(a, b))
    }
    // offset 已扣除谱面上的乐句起伏。只抵消一小部分随伴奏变化的余量，
    // 静音、极响鼓点都不能继续放大这个修正。
    n.residual = -n.offset - n.shift - 0.1 * clamp(bed[start + j]!, -30, -12)
  }
  // 与字头校正使用相同的有效范围。极弱背景中的底噪变化不算渐强。
  const range = Math.min(-12, loud) - Math.max(-30, quiet)
  const movement = clamp((range - 0.5) / 2, 0, 1)
  if (!movement) return
  let first = 0
  for (const n of phrase) {
    while (n.note.start - phrase[first]!.note.start >= balanceSpan) first++
    let local = 0,
      localWeight = 0,
      full = 0,
      fullWeight = 0,
      emphasis = 0
    for (let i = first; i < phrase.length; i++) {
      const other = phrase[i]!
      const distance = Math.abs(n.note.start - other.note.start)
      if (distance >= balanceSpan) break
      const weight = other.weight * (1 - (distance / balanceSpan) ** 2)
      full += weight * other.residual
      fullWeight += weight
      if (distance >= 0.6) continue
      const near = other.weight * (1 - (distance / 0.6) ** 2)
      local += near * other.residual
      localWeight += near
      emphasis += near * accent(other)
    }
    const direction = local / localWeight - full / fullWeight
    const attack = accent(n) - emphasis / localWeight
    n.extra = clamp(0.7 * direction + 0.3 * attack, 0, Math.min(1, room(n)))
  }
  // 明确的强弱反转大于半分贝时，给重音补一点力度。
  neighbors(phrase, (n, near, gap) => {
    if (gap > 0.065) return
    const inverted = near.level + near.shift - (n.level + n.shift)
    if (inverted > 0.5 && n.value > near.value) {
      n.extra = Math.max(
        n.extra,
        Math.min(room(n), 0.5, (inverted - 0.5) * 0.6, n.value - near.value),
      )
    }
  })
  // 先算出两侧所需的力度，再同时服从两侧的余量，避免补偿造成跳变。
  neighbors(phrase, (n, near, gap) => {
    if (gap > 0.065) return
    const seconds = Math.abs(n.note.start - near.note.start)
    const contrast = 0.5 * Math.max(0, n.value - near.value)
    n.extra = Math.min(n.extra, room(near) + 0.65 * seconds + contrast)
  })
  for (const n of phrase) n.extra *= movement
}

export function shapePhrases(
  track: readonly DemoEvent[],
  targets: Float64Array,
  floor: Float64Array,
  boost: Float64Array,
  mix?: { pressure: Float64Array; bed?: Float64Array },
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
      if (mix) need = Math.max(need, mix.pressure[start + j]! - n.level - n.shift)
      room = Math.min(room, n.room - n.shift)
    }
    const support = Math.min(1, need, 0.8 * Math.max(0, room))
    if (mix?.bed) restoreDirection(phrase, mix.bed, start, support)
    for (const [j, n] of phrase.entries()) {
      if (n.extra >= 0.025) n.shift += n.extra
      if (support >= 0.025) n.shift += support
      if (!n.shift) continue
      const i = start + j
      boost[i] = boost[i]! + (n.level - n.raw) + n.shift
      shaped = true
    }
  }
  return shaped
}
