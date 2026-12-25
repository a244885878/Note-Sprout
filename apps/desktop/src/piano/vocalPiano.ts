import type { DemoEvent } from '../library/phrasing'
import type { Expression } from '../library/expression'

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
  const silence = next ? Math.max(0, next.start - note.start - note.seconds) : Infinity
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
  return {
    seconds: note.seconds,
    repeatTouch: recorded ? note.repeatTouch : undefined,
    legatoTouch: recorded ? note.legatoTouch : undefined,
    restrike: recorded ? note.restrike : undefined,
    repeatRelease: recordedNext && repeat && gap < 0.025 ? next?.restrike?.release : undefined,
    recordedNext,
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
export function breathLift(gap: number, speed: number) {
  const amount = Math.max(0, Math.min(1, (gap - 0.08) / 0.05, (0.25 - gap) / 0.065))
  return (0.052 * amount) / Math.max(0.8, speed)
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
    colorShift = 0
  const width = Math.round(0.04 / step)
  const middle = Math.round(0.06 / step)
  const end = Math.min(brightness.length, Math.round(0.12 / step))
  if (width >= 2 && end >= middle + width) {
    const head = measure(0, width)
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
  return {
    cutoff: cutoff * 2 ** shade,
    // 滤波补偿与滤波器一起使用，避免转谱时再次把它算进相邻键的重音。
    filterTrimDb: -1.6 * shade,
    gainDb: 1.2 - 0.1 * hammerDb + accent + 1.6 * backing * reply,
    shelfDb: backing ? Math.min(1, backing * 2) * (-3.2 + 0.76 * backing + 0.45 * reply) : 0,
    rise: 0.002 * entry,
    hammerDb: hammerDb * (1 + 0.22 * backing),
    colorShift,
  }
}

// 一个短音只取字头、音身和字尾三处能量，避免把原唱的颤动变成反复触键。
// 返回原速秒数上的分贝折点，续播、变速都可从当前进度接上。
export function pianoContour(
  curve: Expression,
  join: ReturnType<typeof pianoJoin>,
  ending?: ReturnType<typeof pianoEnding>,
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
  const taper = ending ? clamp(-20 * Math.log10(ending.gain), 0, 5) : 0
  const tail = open ? clamp((power(0.68, 0.94) - body + 0.65) * 0.8 + taper * 0.55, -5, 1) : 0
  // 慢句的琴弦在换键前已经自然衰减。只在实测元音仍连续时托住末端，
  // 快句减少托音，避免经过音和下一键叠在一起。
  const support = 1.65 + 2.3 * clamp((seconds - 0.2) / 0.24, 0, 1)
  // 早已收声的音只托住余响，不能在下一击之前又升回原来的强度。
  const link = ending?.early
    ? (join.repeatRelease ? 1 : 0.55) * support * clamp(1 - (dip ?? 0) / 2, 0, 1)
    : dip === undefined
      ? 0
      : support * clamp(1 - dip / 1.8, 0, 1) - 1.5 * clamp((dip - 6) / 5, 0, 1)
  if (Math.max(Math.abs(head), Math.abs(tail), Math.abs(link)) < 0.05) return
  // 用三段的大致时长做功率补偿，让轻重变化尽量留在本键内部。
  const trim = -10 * Math.log10(0.28 * 10 ** (head / 10) + 0.43 + 0.29 * 10 ** (tail / 10))
  const points = [
    { time: 0.1 * seconds, db: trim + head },
    { time: 0.4 * seconds, db: trim },
    { time: (open ? 0.58 : 0.81) * seconds, db: trim },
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
  if (release && seconds >= 0.27 && seconds <= 0.65 && release.duration >= 0.09) {
    const original = current ? -20 * Math.log10(current.gain) : 0
    const target = Math.min(12, (release.dropDb - 1.6) * 1.18)
    if (target > original) {
      return {
        from: seconds - Math.min(seconds * 0.58, release.duration + 0.045),
        end: seconds - Math.min(0.135, release.duration * 0.73),
        gain: 10 ** (-Math.min(target, original + 6) / 20),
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
  const lift = leap ? 2 : repeat ? 2.4 : 1.2
  // 直接放轻制音器，不在制音之后拉回音量。至少保留一半的收声。
  const depth = Math.max(0, Math.min(13.5, (dip - lift) * 1.4))
  const drop = depth - Math.min(depth * 0.5, 1.7 * join.vowelDb)
  const gain = 10 ** (-drop / 20)
  if (gain >= (current?.gain ?? 1)) return current
  const span = Math.min(0.065 + Math.max(0, Math.min(0.035, (fall - 2) * 0.005)), seconds * 0.54)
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
