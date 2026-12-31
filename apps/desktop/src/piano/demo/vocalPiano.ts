import { noteGap, type DemoEvent } from '../../library/score/phrasing'
import type { Expression } from '../../library/score/expression'
import type { articulation, phraseTouch } from './articulation'

// 录音的疏密只作缓和补偿。伴奏变响时托住轻声的音身，保留槌击的明暗差。
// 分析与实际演奏共用同一组数值，原伴奏增益保持不变。
export function pianoPresence(velocity: number, backingDb?: number) {
  if (backingDb === undefined) return { presence: 0, bodyLift: 0 }
  const presence = Math.min(2.5, Math.max(-0.45, (backingDb + 30) * 0.3))
  const bodyLift =
    1.7 *
    Math.max(0, Math.min(1, (76 - velocity) / 24)) *
    Math.max(0, Math.min(1, (backingDb + 31) / 5))
  return { presence, bodyLift }
}

// 同键连唱时，比较收尾 40 ms 和前面 60 ms 的相对响度。轻声唱稳也能
// 连起来。中间明显收声、只在最后一帧重新变响时给下一字留出抬指时间。
export function pianoLink(current: Expression, next: Expression, repeat: boolean) {
  const { levels, step } = current
  const end = levels.length
  const tail = levels[end - 1] ?? 0
  const entry = next.levels[0] ?? 0
  const near = Math.round(0.04 / step)
  const span = Math.round(0.1 / step)
  const unit = (value: number) => Math.min(1, Math.max(0, value))
  if (!repeat || !current.brightness || near < 2 || end < span)
    return unit((Math.min(tail, entry) - 0.16) / 0.66)

  let low = 1.2
  let high = 0.16
  for (let i = end - near; i < end; i++) low = Math.min(low, levels[i]!)
  for (let i = end - span; i < end - near; i++) high = Math.max(high, levels[i]!)
  return unit((tail - 0.1) / 0.16) * unit((entry - 0.15) / 0.47) * unit((low / high - 0.14) / 0.56)
}

// 很短的元音可能在 140 ms 的力度窗里已经收声。比较前 60 ms 与整窗，
// 只补回提前收声丢掉的力度，避免随后的制音又把短音压轻一遍。
function shortVowel(curve: Expression, seconds: number, dip: number) {
  const { step, levels, backingDb } = curve
  if (step > 0.02 || seconds >= 0.26 || dip <= 5 || backingDb === undefined) return 0
  function energy(span: number) {
    const count = Math.min(levels.length, Math.round(span / step))
    let total = 0
    for (let i = 0; i < count; i++) total += levels[i]! ** 2
    return Math.max(0.025, total / Math.max(1, count))
  }
  const loss = 10 * Math.log10(energy(0.06) / energy(0.14))
  const unit = (value: number) => Math.min(1, Math.max(0, value))
  // 密集乐队已有轻声补偿，避免叠加。稳定元音不需要再托起。
  const amount = unit((0.26 - seconds) / 0.08) * unit((dip - 5) / 5) * unit((-21 - backingDb) / 6)
  return amount * Math.min(2.6, Math.max(0, (loss - 0.6) * 1.65))
}

export function pianoJoin(note: DemoEvent, next?: DemoEvent, instrumental = false) {
  const silence = next ? Math.max(0, noteGap(note, next)) : Infinity
  // 器乐没有清辅音。只衔接数帧内的换指，明确的短休止及时收弦。
  const gap = instrumental && silence >= 0.055 ? Infinity : silence
  // 句内保持琴弦共鸣。三度下行接到轻音时，旧弦过响会盖过新音的
  // 基频。人声旋律按两键的力度差收短余响，器乐保留原来的踏板。
  const interval = next ? Math.abs(next.midi - note.midi) : 0
  const sung = !instrumental && note.expression?.brightness && next?.expression?.brightness
  const third = sung
    ? Math.max(0.052, 0.09 - 0.003 * Math.max(0, note.velocity - next.velocity - 10))
    : 0.21
  // 四五度两根弦同时全响会听成更低的虚拟基音。单声部跳进
  // 在换指前先放掉旧弦的主音，只让短余响衔接，保留真实起拍。
  const leap = interval >= 5
  const resonance = leap ? 0.046 : interval >= 3 ? third : interval === 2 ? 0.078 : 0.035
  const overlap = !next || next.midi === note.midi ? 0 : Math.min(next.seconds * 0.76, resonance)
  // 同键、大跳和级进都跟着原唱收放。有连续的声音才贴键换指，
  // 换气和清辅音处提前收弦。音量包络比单看音程更能区分两种奏法。
  const repeat = next?.midi === note.midi
  let link =
    note.expression && next?.expression && gap < 0.05
      ? pianoLink(note.expression, next.expression, repeat)
      : 0
  // 只在两侧仍有原人声曲线时使用实测收声。人工改写音符或
  // 留出休止后，不把旧的换气方式套在新旋律上。
  const dip =
    sung && gap < 0.025 && note.seconds >= 0.12 && next.seconds >= 0.11
      ? note.expression?.pianoDipDb
      : undefined
  if (dip !== undefined) link = Math.max(link, Math.min(0.94, (4.6 - dip) * 0.32))

  // 大跳仍快速制音以免两弦相撞。原唱没有停顿时，只推迟抬指，
  // 不把余音延伸到下一颗音里。衰减满 2.5 dB 就保留原有的提前量。
  const leapLift = leap && dip !== undefined ? Math.min(1, Math.max(0, (dip - 0.5) / 2)) : 1

  const support =
    !instrumental && gap <= 0.025 && interval > 0 && interval <= 4 && note.seconds >= 0.26
      ? next?.expression?.pianoJoinDb
      : undefined
  const run = instrumental ? undefined : note.run
  const recorded = !instrumental && note.expression?.backingDb !== undefined
  const recordedNext = recorded && next?.expression?.backingDb !== undefined
  const nextStrike = recordedNext && repeat && gap < 0.025 ? next?.restrike : undefined
  return {
    start: note.start,
    seconds: note.seconds,
    repeatTouch: recorded ? note.repeatTouch : undefined,
    legatoTouch: recorded ? note.legatoTouch : undefined,
    restrike: recorded ? note.restrike : undefined,
    repeatRelease: nextStrike?.release,
    nextStrike,
    // 只有交界和前一字尾都没有收声，才让前一根弦托住下一次槌击。
    repeatCarry: nextStrike && !nextStrike.release && dip !== undefined ? Math.max(0, 1 - dip) : 0,
    recordedNext,
    interval,
    gap,
    overlap,
    leap,
    repeat,
    link,
    support,
    dip,
    vowelDb:
      dip !== undefined && note.expression ? shortVowel(note.expression, note.seconds, dip) : 0,
    leapLift,
    run,
    recorded,
  }
}

// 短辅音仍由前一键连住。约一两百毫秒的气口让制音器提前落下，
// 而更长的停顿已有自然释放。变速时留住琴弦自身的衰减时间。
export function breathLift(gap: number, speed: number, seconds = 0.2, room = 1) {
  const amount = Math.max(0, Math.min(1, (gap - 0.08) / 0.05, (0.25 - gap) / 0.065))
  // 经过音很短时，不能用踏板把后面的气口也全部填满。
  const short = Math.min(1, Math.max(0, (0.2 - seconds) / 0.08))
  return ((0.052 + 0.056 * short * room) * amount) / Math.max(0.8, speed)
}

// 用开头 140 ms 定整颗音的音色。另取字头和元音的相对强弱、明暗，
// 只管一次触键，不随原唱的颤音反复敲键。低精度谱沿用整颗音的触键。
export function vocalTouch(curve: Expression, velocity: number, entry: number, presence: number) {
  const { brightness, levels, step, backingDb } = curve
  if (!brightness?.length) return
  const measure = (from: number, to: number) => {
    let energy = 0,
      color = 0
    for (let i = from; i < to; i++) {
      const weight = levels[i]! ** 2
      energy += weight
      color += weight * brightness[i]!
    }
    return { power: energy / (to - from), light: color / Math.max(1e-6, 100 * energy) }
  }
  const { power, light } = measure(0, Math.min(brightness.length, Math.ceil(140 / (step * 1000))))
  if (!power) return
  let hammerDb = 0,
    colorShift = 0,
    headLight = light
  const width = Math.round(0.04 / step)
  const middle = Math.round(0.06 / step)
  const end = Math.min(brightness.length, Math.round(0.12 / step))
  if (width >= 2 && end >= middle + width) {
    const head = measure(0, width)
    headLight = head.light
    const vowel = measure(middle, end)
    const change = 10 * Math.log10((head.power + 0.01) / (vowel.power + 0.01))
    hammerDb = Math.max(-3.7, Math.min(3, 0.95 * change))
    // 清辅音起始的高频不能把弱起变成重锤。限制滤波变化，避免噪声放大。
    const tilt = 2.5 * (head.light - vowel.light)
    colorShift = Math.max(-0.68, Math.min(0.4, tilt)) * Math.min(1, head.power / 0.35)
  }
  // 伴奏稀疏时收住连续敲键的高次泛音，乐队变响时让琴声更清晰。
  const density = Math.min(1, Math.max(0, ((backingDb ?? -27) + 30) / 8))
  const cutoff =
    1130 +
    1320 * (velocity / 110) ** 2 * (1 - 0.31 * entry) +
    2360 * (light - 0.35) +
    72 * presence +
    640 * density ** 1.4
  // 乐队中的中频峰值增益会让连续的琴槌发出鼻音。改用缓降的高频
  // 搁架，保留基音，轻声应答稍微多留些泛音。
  const backing = Math.min(1, Math.max(0, ((backingDb ?? -39) + 39) / 16))
  const weak = Math.min(1, Math.max(0, (50 - velocity) / 18))
  const reply = weak * Math.min(1, Math.max(0, (light - 0.25) / 0.45))
  // 起音相对整颗音的强弱，不能由伴奏决定。用这一键的平均能量
  // 做小幅修正，避免把逐帧颤动或很短的辅音当成新的重音。
  const accent =
    backingDb === undefined ? 0 : Math.max(-1.1, Math.min(1.2, 4 * (Math.sqrt(power) - 1)))
  // 乐队较响时，统一提亮会让同键连击几乎同色。按元音能量加权的
  // 明暗拉开滤波差异，同时补偿开合滤波器带来的响度变化。
  const pressure = Math.min(1, Math.max(0, ((backingDb ?? -29) + 29) / 8))
  const shade = 1.5 * pressure * Math.min(0.3, Math.max(-0.28, light - 0.32))
  const strikeDb = hammerDb * (1 + 0.22 * backing)
  const unit = (v: number) => Math.max(0, Math.min(1, v))
  // 实录钢琴本身已有槌击。弱音在密集伴奏里另有音身补偿，短元音的
  // 字头若又被当成强击，会显得突兀。只扣去过强的起音，保留后续力度。
  const detailed = backingDb !== undefined && step <= 0.02
  const hammerTrimDb = detailed
    ? 2.7 * unit((strikeDb - 1.2) / 2.1) * unit((70 - velocity) / 14) * unit((backingDb + 28) / 6)
    : 0
  // 分别观察字头和整个元音。弱起已经放轻，避免在入音处再次削弱。
  const shadeAmount = detailed ? unit(1 + strikeDb / 4.5) : 0
  return {
    hammerTrimDb,
    headShade: shadeAmount * unit((0.38 - headLight) / 0.23),
    bodyShade: shadeAmount * unit((0.41 - light) / 0.23),
    cutoff: cutoff * 2 ** shade,
    // 滤波补偿与滤波器一起使用，避免转谱时再次把它算进相邻键的重音。
    filterTrimDb: -1.6 * shade,
    gainDb: 1.2 - 0.1 * hammerDb + accent + 1.6 * backing * reply,
    shelfDb: backing ? Math.min(1, backing * 2) * (-3.2 + 0.76 * backing + 0.45 * reply) : 0,
    rise: 0.002 * entry,
    hammerDb: strikeDb,
    colorShift,
  }
}

// 一个短音只取字头、音身和字尾三处能量，避免把原唱的颤动变成反复触键。
// 返回原速秒数上的分贝折点，续播、变速都可从当前进度接上。
export function pianoContour(
  curve: Expression,
  join: ReturnType<typeof pianoJoin>,
  ending?: ReturnType<typeof pianoEnding>,
  gesture?: Pick<ReturnType<typeof articulation>, 'motion' | 'pedal'> & {
    lift?: number
    phrase?: ReturnType<typeof phraseTouch>
  },
  resumed = false,
  decay?: { early: number; fall: number; pulse?: number },
) {
  const pedal = gesture?.pedal ?? 0
  let motion = gesture?.motion
  let contour = vowelContour(curve, join, ending, gesture?.lift)
  // 将同键接续的部分力道留到音身，按实录本身的衰减校正。
  // 中途续播不重放槌音，余振与抬指仍沿用本键的时间轴。
  const line = gesture?.phrase
  if (line?.room && join.seconds > 0.11) {
    const { room, flow, opening, strongReturn } = line
    const { early = 0, fall = 0, pulse = 0 } = decay ?? {}
    // 把音身的部分力道放回触键阶段。清辅音后的重新起音已有重音，
    // 短音也要留出足够的音身，避免变成一次短促的敲击。
    const attack = pulse * (1 - 0.58 * line.restart)
    // 前一字确实收声时，琴槌随下一字重新落下。连续的元音不触发。
    const force = Math.min(1, Math.max(0, ((curve.levels[0] ?? 0) - 0.68) / 0.52))
    const restart = line.restart * (2.25 + 1.58 * force) * (1 - 0.38 * line.short)
    // 短句里连续回到同一键时，强音由琴身接住。换气后的重新起音
    // 和轻触不重复减弱，余音仍按实际抬指时间制音。
    const hand = strongReturn * (1 - line.restart)
    const first = 0.56 * attack - 0.78 * flow - 1.13 * room - opening - 3.2 * hand
    const later = attack - 0.45 * flow - 0.16 * room - 0.92 * opening - 2.85 * hand
    const shape = [
      { time: 0.01, db: first + restart },
      // 保留原始两点间的斜率，避免刚检测到辅音就在 19 ms 处多敲一下。
      ...(restart
        ? [{ time: 0.019, db: first + ((later - first) * 9) / 25 + 0.82 * restart }]
        : []),
      { time: 0.035, db: later + 0.64 * restart },
      {
        time: 0.077,
        db:
          0.23 * attack +
          0.47 * flow +
          0.14 * room -
          0.09 * opening -
          0.08 * early -
          0.3 * line.restart -
          0.6 * hand,
      },
      {
        time: 0.14,
        db:
          0.34 * room +
          0.32 * opening +
          0.8 * early +
          0.64 * hand -
          0.7 * attack * (1 - 0.86 * line.short),
      },
      { time: 0.3, db: 0.66 * room + fall - 0.85 * attack },
      { time: 0.55, db: 0.66 * room + 0.7 * fall - 0.55 * attack },
      { time: 0.92, db: 0.66 * room },
    ]
    // 很短的音没有足够的音身来承接重心，逐渐加入这层力度。
    const depth = Math.min(1, (join.seconds - 0.11) / 0.04)
    if (depth < 1) for (const point of shape) point.db *= depth
    const release = join.repeatRelease
    if (line.stop && release && join.seconds < 0.34) {
      const unit = (x: number) => Math.min(1, Math.max(0, x))
      // 短音里的元音有时只占前半截。把力道放回这几十毫秒，
      // 避免中间的轻字从头到尾都被前一键盖住。
      const voiced = join.seconds - release.duration
      const short = unit((0.34 - join.seconds) / 0.114) * unit((0.11 - voiced) / 0.033)
      const quiet = unit((0.3 - join.seconds) / 0.14) * unit((release.duration - 0.065) / 0.046)
      const amount = line.stop * Math.max(short, 0.63 * quiet)
      if (amount) {
        const pulse =
          line.stop *
          line.light *
          force *
          unit((0.123 - voiced) / 0.044) *
          unit(1 - (curve.pianoBalanceDb ?? 0) / 2.5)
        const peak = Math.max(0.048, Math.min(0.098, voiced - 0.028)) - 0.013 * pulse
        const rise = 4.42 * pulse + 4.2 * amount * (0.53 + 0.47 * (join.restrike?.softer ?? 0))
        const finger = [
          { time: 0.006, db: (0.45 + 0.16 * pulse) * rise },
          { time: peak, db: rise },
          { time: peak + 0.022, db: (0.61 + 0.11 * pulse) * rise },
          {
            time: Math.min(peak + 0.083 - 0.021 * pulse, join.seconds - 0.012),
            db: -9.2 * amount - 4 * pulse,
          },
        ]
        motion = motion?.length ? addContour(motion, finger) : finger
      }
    }
    if (line.yieldToNext) {
      const close = join.seconds
      const low = 4.91 * line.yieldToNext
      const taper = [
        { time: 0.52 * close, db: 0 },
        { time: close - 0.012, db: -0.87 * low },
        { time: close, db: -low },
      ]
      motion = motion?.length ? addContour(motion, taper) : taper
    }
    motion = motion?.length ? addContour(motion, shape) : shape
  }
  if (resumed && motion?.length) {
    const tail = motion.filter((point) => point.time > 0.1)
    // 短元音可能已经在 100 ms 前收声。续播跳过槌头的加重，
    // 但不能重新托起已抬指的弦。更早切入时从原收声位置渐落。
    const db = Math.min(0, levelAt(motion, 0.1))
    const release = db < 0 && line?.stop ? [{ time: 0.06, db: 0 }] : []
    motion = tail.length ? [...release, { time: 0.1, db }, ...tail] : undefined
  }
  if (motion?.length) contour = contour ? addContour(contour, motion) : motion
  // 原唱滑出或辅音已经收声时，不能因交界两边都很轻再反向放大余音。
  const damp = curve.pianoDampDb ?? 0
  const lifted = damp < 0 && ending && ending.gain < 1 ? (gesture?.lift ?? 0) : 0
  const drop = damp * (1 - 0.7 * pedal) * (1 - 0.6 * lifted)
  if (!drop || !join.recordedNext || join.gap > 0.1 || join.seconds < 0.04) return contour
  // 实测余音和声学制音共用一条增益曲线，续播、换速时也只衰减一次。
  const end = Math.max(join.seconds * 0.76, join.seconds + Math.min(0.02, join.gap) - 0.02)
  const begin = Math.max(join.seconds * 0.36, end - 0.052)
  return addContour(contour ?? [{ time: 0, db: 0 }], [
    { time: begin, db: 0 },
    { time: end, db: -drop },
  ])
}

// 按原速时间合并两条分贝曲线，保留任意一侧的折点。抬键、变速和
// 中途续播都沿用同一个增益节点，避免两段包络先后写入相互覆盖。
type Contour = { time: number; db: number }[]
function levelAt(points: Contour, time: number) {
  const i = points.findIndex((point) => point.time >= time)
  if (i < 0) return points.at(-1)!.db
  if (i === 0) return points[0]!.db
  const a = points[i - 1]!,
    b = points[i]!
  return a.db + ((b.db - a.db) * (time - a.time)) / (b.time - a.time)
}

export function addContour(left: Contour, right: Contour) {
  const times = new Set([...left, ...right].map((point) => point.time))
  return [...times]
    .sort((a, b) => a - b)
    .map((time) => ({ time, db: levelAt(left, time) + levelAt(right, time) }))
}

function vowelContour(
  curve: Expression,
  join: ReturnType<typeof pianoJoin>,
  ending?: ReturnType<typeof pianoEnding>,
  released = 0,
) {
  const { seconds, recorded, gap, dip } = join
  const { levels, step } = curve
  if (!recorded || seconds < 0.12 || seconds > 0.85 || step > 0.02 || levels.length < 6) return
  // 长音只在接续元音时托尾，原本的衰减和换气由琴弦与制音器完成。
  const sustained = seconds > 0.55
  if (sustained && (dip === undefined || dip >= 1.8)) return
  if (dip === undefined && levels.every((v) => v === levels[0])) return
  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
  function power(from: number, to: number) {
    const a = Math.round(levels.length * from)
    const b = Math.round(levels.length * to)
    let total = 0
    for (let i = a; i < b; i++) total += levels[i]! ** 2
    return 10 * Math.log10(Math.max(0.025, total / (b - a)))
  }
  const body = power(0.28, 0.65)
  const head = !sustained && seconds >= 0.18 ? clamp((power(0, 0.26) - body) * 0.64, -3, 1.2) : 0
  const open = gap > 0.12
  // 句末扣掉琴弦自然衰减和已有制音。连唱只在交界前按实测换气
  // 轻托或收弦，不延长音符，也不改动下一次击键的时间。
  const drop = ending ? -20 * Math.log10(ending.gain) : 0
  const taper = clamp(drop, 0, 5)
  const tail = open ? clamp((power(0.68, 0.94) - body + 0.65) * 0.8 + taper * 0.55, -5, 1) : 0
  // 慢句的琴弦在换键前已经自然衰减。只在实测元音仍连续时托住末端，
  // 快句减少托音，避免经过音和下一键叠在一起。
  const support = 1.65 + 2.3 * clamp((seconds - 0.2) / 0.24, 0, 1)
  // 早已收声的音只托住余响，不能在下一击之前又升回原来的强度。
  const recovery = join.repeatRelease
    ? 1 + 0.55 * clamp((join.repeatRelease.duration - 0.1) / 0.03, 0, 1)
    : 0.55
  const lift = join.repeatRelease
    ? Math.min(recovery * support, Math.max(0, drop - 0.8)) * (1 - 0.72 * released)
    : recovery * support * (1 - 0.7 * released)
  const supportDb = ending?.early
    ? lift * clamp(1 - (dip ?? 0) / 2, 0, 1)
    : dip === undefined
      ? 0
      : support * clamp(1 - dip / 1.8, 0, 1) - 1.5 * clamp((dip - 6) / 5, 0, 1)
  // 连着唱的同键慢音有时先放轻再接上重音，避免从音身一路平推到字尾。
  const slope =
    join.repeatCarry && !ending?.early && seconds >= 0.26
      ? clamp((power(0.59, 0.82) - body) * 0.62, -3, 1.8)
      : 0
  // 三次以上同键，只有中间的慢音再看一次元音的走势。保留起音和
  // 收弦的时刻，渐弱之后不把托音全部补回来，以免吞掉下一击。
  const middle =
    join.restrike && join.nextStrike
      ? clamp(Math.min((seconds - 0.25) / 0.08, (0.6 - seconds) / 0.08), 0, 1)
      : 0
  const change = middle
    ? middle * clamp((power(0.43, 0.64) - power(0.06, 0.31)) * 1.16, -3.5, 1.4)
    : 0
  const link =
    change < 0 && supportDb > 0 && !ending?.early
      ? Math.max(0, supportDb + 0.5 * change)
      : supportDb
  if (
    Math.max(Math.abs(head), Math.abs(tail), Math.abs(link), Math.abs(slope), Math.abs(change)) <
    0.05
  )
    return
  // 用三段的大致时长做功率补偿，让轻重变化尽量留在本键内部。
  const trim = -10 * Math.log10(0.28 * 10 ** (head / 10) + 0.43 + 0.29 * 10 ** (tail / 10))
  const points = [
    { time: 0.1 * seconds, db: trim + head },
    { time: 0.4 * seconds, db: trim },
    ...(change ? [{ time: 0.575 * seconds, db: trim + change }] : []),
    { time: (open ? 0.58 : slope ? 0.71 : 0.81) * seconds, db: trim + slope },
    { time: (open ? 0.93 : 0.98) * seconds, db: open ? trim + tail : link },
  ]
  if (!open && link > 0) points.push({ time: seconds + 0.06, db: 0 })
  return points
}

// 找到末尾真正的收声，不随颤音逐帧改钢琴音量。持续按键仍由手指释放。
export function pianoEnding(
  curve: Expression,
  join?: ReturnType<typeof pianoJoin>,
): { from: number; end: number; gain: number; early?: boolean } | undefined {
  const current = shortEnding(curve, join)
  if (!join?.recorded || join.support || join.seconds < 0.12 || curve.step > 0.02) return current
  const { seconds, dip, leap, repeat } = join
  const { levels, step } = curve
  const width = Math.round(0.04 / step)
  if (levels.length < width * 3) return current

  // 从末尾向前按 40 ms 分窗。各次估计只用一条制音曲线。
  function power(back: number) {
    const end = levels.length - back * width
    let energy = 0
    for (let i = end - width; i < end; i++) energy += levels[i]! ** 2
    return energy / width
  }
  // 同键再击前，辅音有时占了整个交界窗，两侧都很轻。按前一段
  // 元音的实际结束位置松键，给下一击留出空间。沿用一条制音曲线。
  const release = join.repeatRelease
  if (release && seconds >= 0.19 && seconds <= 0.85 && release.duration >= 0.09) {
    const { duration, dropDb } = release
    const original = current ? -20 * Math.log10(current.gain) : 0
    const vowel = seconds - duration
    const unit = (x: number) => Math.min(1, Math.max(0, x))
    // 交界窗已落在气口里时，从元音结束的位置算收弦。前后都轻的长
    // 辅音不能当成连唱。短音仍留出音身，最后的余响由轮廓轻托。
    const breath =
      (dip ?? 0) < 1.5
        ? unit((duration - 0.1) / 0.03) * unit((dropDb - 5) / 4) * unit((vowel - 0.075) / 0.055)
        : 0
    const from = seconds - Math.min(seconds * 0.62, duration + 0.035)
    // 凹口在交界处仍很清晰时，等到临近下一击再收完。提前收完会
    // 把两个音之间的换气压平，听不出重新咬字。
    if (dip !== undefined && dip >= 4.5 && seconds >= 0.27) {
      const depth = Math.max(original, Math.min(13, (dropDb - 1) * 1.4))
      return { from, end: seconds - 0.025, gain: 10 ** (-depth / 20), early: true }
    }
    // 只有几十毫秒的元音经不起第二次强制音，否则上一个音的余响
    // 会盖住当前的基音。按有效元音长度限制额外衰减。
    const target = Math.min(
      12 + 4 * unit((duration - 0.12) / 0.03),
      (dropDb - 1.6) * 1.18 + 5 * breath,
      original + 6 * unit((vowel - 0.05) / 0.08) + 5 * breath,
    )
    if (target > original && (breath > 0 || (seconds >= 0.27 && seconds <= 0.65))) {
      return {
        from: breath ? from : seconds - Math.min(seconds * 0.58, duration + 0.045),
        end:
          seconds -
          (breath
            ? Math.min(seconds * 0.48, 0.14, duration * 0.81)
            : Math.min(0.135, duration * 0.73)),
        gain: 10 ** (-target / 20),
        early: true,
      }
    }
  }
  const tail = power(0)
  // 若元音早已结束，交界两侧可能都在气口里，单看交界会误判为连唱。
  // 末尾两个窗都很弱才提前抬指，短凹口、重新开口和手工改谱照旧。
  if (
    join.recordedNext &&
    !leap &&
    join.gap < 0.025 &&
    (dip ?? 0) < 2 &&
    seconds >= 0.24 &&
    levels.length >= width * 5
  ) {
    const peak = Math.max(power(3), power(4))
    const closed = Math.max(tail, power(1))
    const reduction = 10 * Math.log10(Math.max(0.01, peak) / Math.max(0.01, closed))
    if (peak > 0.45 && reduction > 6 && closed < 0.32) {
      let last = levels.length - width
      while (last > 0 && levels[last - 1]! < 0.62) last--
      const from = Math.max(0.085, last * step - 0.07)
      const end = Math.max(from + 0.04, seconds - 0.095)
      const drop = Math.min(10, (reduction - 3) * 0.84)
      return { from, end, gain: 10 ** (-drop / 20), early: true }
    }
  }
  if (current && current.end < seconds - 0.06) return current
  const fall = 10 * Math.log10(Math.max(0.05, power(1), power(2)) / Math.max(0.01, tail))
  if (dip === undefined) {
    if (join.gap < 0.04 || fall < 4 || tail > 0.25) return current
    const gain = 10 ** (-Math.min(9, 0.72 * (fall - 2)) / 20)
    if (gain >= (current?.gain ?? 1)) return current
    return { from: seconds - Math.min(0.114, seconds * 0.56), end: seconds - 0.012, gain }
  }
  // 同键抬指与大跳本身已有制音。为室内余响留出余量，短音至少保留
  // 前半个音身，换气再深也不切成静音。
  // 下一字明显更轻时，减少旧弦遮盖。很深的短气口要收得更快，
  // 不能把前一字的有效元音也一起压低。
  const deep = join.nextStrike ? Math.max(0, Math.min(1, (dip - 11) / 3)) : 0
  const softer = (join.nextStrike?.softer ?? 0) * Math.max(0, Math.min(1, (dip - 3) / 2))
  const lift = leap ? 2 : repeat ? 2.4 - 1.7 * softer - 1.6 * deep : 1.2
  // 直接放轻制音器，不在制音之后拉回音量。至少保留一半的收声。
  const depth = Math.max(0, Math.min(13.5 + 3 * deep, (dip - lift) * 1.4))
  const drop = depth - Math.min(depth * 0.5, 1.7 * join.vowelDb)
  const gain = 10 ** (-drop / 20)
  if (gain >= (current?.gain ?? 1)) return current
  const span = Math.min(
    0.065 - 0.016 * deep + Math.max(0, Math.min(0.035, (fall - 2) * 0.005)),
    seconds * 0.54,
  )
  return { from: seconds - span, end: seconds - 0.02, gain }
}

function shortEnding(curve: Expression, join?: ReturnType<typeof pianoJoin>) {
  const original = measuredEnding(curve, join)
  if (!join?.run || join.support || join.leap || join.seconds > 0.46 || curve.step > 0.02)
    return original
  // 快句的元音可能在按键结束前就开始收束。按本键长度观察尾部，
  // 只做一次下行渐弱，避开换字中间的短凹口和重新张开的元音。
  const { levels, step } = curve
  if (levels.length < 6) return original
  const width = Math.min(Math.round(0.04 / step), Math.floor(levels.length / 4))
  const last = levels.length - width
  let tail = 0
  for (let i = last; i < levels.length; i++) tail += levels[i]!
  tail /= width
  if (tail >= 0.76 || levels.at(-1)! > 0.82) return original
  let high = last - 1
  while (high >= 0 && levels[high]! < 0.88) high--
  if (high < 1) return original
  const { density } = join.run
  const drop = Math.min(8, 11 * (0.76 - tail)) * density
  const gain = 10 ** (-drop / 20)
  if (gain >= (original?.gain ?? 1) || drop < 0.5) return original
  const from = Math.max(join.seconds * 0.38, high * step - 0.022)
  return { from, end: join.seconds - width * step * 0.45, gain }
}

function measuredEnding(curve: Expression, join?: ReturnType<typeof pianoJoin>) {
  const ending = naturalEnding(curve, join)
  if (
    join?.dip === undefined ||
    join.leap ||
    join.support ||
    (ending && ending.end < join.seconds - 0.04)
  )
    return ending
  // 同键再击比换键多一次抬指。扣掉已有的衰减，在下一击前的
  // 45 ms 内收弦，保留连滑、自然长换气和下一字的起音。
  const gain = ending?.gain ?? 1
  const baseline = (join.repeat ? 3.5 : 1.7) + Math.max(0, 1 - gain) * 6
  const drop = Math.min(join.repeat ? 4.2 : 4.6, (join.repeat ? 0.76 : 0.8) * (join.dip - baseline))
  if (drop < 0.1) return ending
  return { from: join.seconds - 0.055, end: join.seconds - 0.01, gain: gain * 10 ** (-drop / 20) }
}

function naturalEnding(curve: Expression, join?: ReturnType<typeof pianoJoin>) {
  const { levels, step } = curve
  const size = Math.round(0.075 / step)
  const end = levels.length * step
  if (size < 2 || end < 0.18 || levels.length < 2 * size) return carry()
  function carry() {
    if (!join?.support) return
    // 提前轻托原弦，另一半由新键减轻槌击。确有收声时仍优先换气。
    return {
      from: Math.min(0.16, join.seconds * 0.4),
      end: join.seconds - 0.03,
      gain: 10 ** (join.support / 40),
    }
  }
  function energy(until: number) {
    let total = 0
    for (let i = until - size; i < until; i++) total += levels[i]! ** 2
    return total
  }
  // 最后两个窗可能都落在呼吸里。向前找到最后清晰的元音，保留琴弦自然
  // 衰减的时间。只在持续收声时提前放轻，中途的低谷和重新开口都略过。
  let last = levels.length
  while (last > 0 && levels[last - 1]! < 0.59) last--
  const tail = (levels.length - last) * step
  const final = energy(levels.length)
  if (tail >= 0.1 && last >= size && energy(last) > 0.5 * size) {
    const ratio = Math.sqrt(final / energy(last))
    if (ratio < 0.58) {
      const from = Math.max(0.095, last * step - 0.032)
      const gain = 1 - 0.58 * (1 - ratio) * Math.min(1, tail / 0.18)
      return { from, end: Math.min(end, from + 0.256), gain }
    }
  }
  const ratio = Math.sqrt(final / Math.max(0.01, energy(levels.length - size)))
  if (ratio >= 0.72) return carry()
  return { from: Math.max(0.095, end - 0.135), end, gain: 1 - (0.72 - ratio) * 0.8 }
}
