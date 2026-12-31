import { noteGap, type DemoEvent } from '../../../src/library/score/phrasing'
import { finishRelease, shapeTransition, phraseRelease } from './phraseRelease'
import { vocalLine } from './vocalLine'
import { breathLink, contact, strikeTouch } from '../piano/touch'
import { dampStrings } from '../piano/stringDamping'
import { expressionOffset } from './vocalTiming'
import type { Tone } from '../../../src/piano/tones/timbres'
import { demoBackingGain, type Breath, type LeadContour, type LeadLine } from '../../host/bridge'
import { backingLevel, leadTarget, phraseTarget, windowLevel } from '../playback/demoMix'

const unit = (value: number) => Math.max(0, Math.min(1, value))

// 用伴奏的目标电平估计句内变化，保留原谱力度和采样层。只平滑紧密相连的落键，
// 休止、明显收声和孤立重音仍按各自的伴奏播放。
function balance(
  prev: DemoEvent | undefined,
  note: DemoEvent,
  next: DemoEvent | undefined,
  head: number,
  pcm?: DataView,
) {
  if (!pcm) return { support: 0, gain: 1, drop: 0 }
  const rise = (db: number) => 20 * Math.log10(leadTarget(db, 70) / leadTarget(head, 70))
  const following =
    next?.expression?.backingDb !== undefined && noteGap(note, next) < 0.45
      ? rise(backingLevel(next, pcm))
      : 0
  const share = (delta: number, weight: number) =>
    Math.sign(delta) * Math.max(0, Math.abs(delta) - 2.5) * weight * 0.3
  const incoming = prev ? contact(prev, note) * unit((0.55 - prev.seconds) / 0.2) : 0
  const outgoing = contact(note, next) * unit((0.55 - note.seconds) / 0.2)
  const previous = incoming && prev ? rise(backingLevel(prev, pcm)) : 0
  const smooth = share(following, outgoing) + share(previous, incoming)

  // 弱起后乐队持续进入，只有琴身和下一键都确认时，才把部分补偿分摊到整颗音。
  let increase = 0
  let confirmation = following
  if (note.seconds > 0.3) {
    const start = Math.round((note.start + 0.14) * 22050)
    const end = Math.round((note.start + Math.min(1.6, note.seconds)) * 22050)
    const body = windowLevel(pcm, start, end)
    if (body !== undefined) increase = Math.max(0, rise(body)) * unit((note.seconds - 0.3) / 0.15)
    // 句末可能没有下一键。长音中段和尾段分别确认，避免孤立的鼓点把整颗音抬高。
    if (note.seconds >= 1 && increase > 2) {
      const middle = Math.round((start + end) * 0.5)
      const first = windowLevel(pcm, start, middle)
      const last = windowLevel(pcm, middle, end)
      if (first !== undefined && last !== undefined)
        confirmation = Math.max(confirmation, Math.min(rise(first), rise(last)))
    }
  }
  const sustained = increase > 2 && confirmation > 0 ? 0.56 * Math.min(increase, confirmation) : 0
  const shift = Math.min(
    4.5,
    sustained ? Math.max(sustained, smooth) : Math.max(-1.25, Math.min(2.7, smooth)),
  )
  const join = note.seconds > 0.25 ? contact(note, next) * (next?.expression?.pianoJoinDb ?? 0) : 0
  return {
    support: Math.max(0, Math.min(6, increase - Math.max(0, shift) + join)),
    gain: 10 ** (shift / 20),
    drop: unit((previous - 3) / 5),
  }
}

// 同一对音的出音和接音共享交接时间，在快句里最多占下一音的三分之一。
function handover(left: DemoEvent | undefined, right: DemoEvent | undefined, speed: number) {
  const separate = { entry: 0, attack: 0.005, before: 0, after: 0.085 }
  if (
    !left ||
    !right ||
    left.expression?.backingDb === undefined ||
    right.expression?.backingDb === undefined
  )
    return separate
  const gap = Math.max(0, noteGap(left, right) / speed)
  if (gap >= 0.08) return separate
  const amount = contact(left, right)
  const repeat = left.midi === right.midi
  const width = Math.max(0.008, Math.min(repeat ? 0.019 : 0.032, right.seconds / speed / 3))
  const entry = amount > 0.12 ? 0.072 + 0.05 * amount : 0
  const before = Math.min((left.seconds / speed) * 0.2, 0.014 * (1 - amount) + (repeat ? 0.005 : 0))
  const attack = entry ? width : 0.005
  const after = Math.min(0.1, Math.max(0.01, width + 0.012 * (1 - amount) + Math.min(gap, 0.052)))
  return { entry, attack, before, after }
}

// 提取持续音前后两段的平均强弱，忽略瞬时抖动。只取轻微的渐强、渐弱，不复刻人声的音高摆动。
function phraseEnd(n: DemoEvent) {
  if (!n.expression || n.seconds < 0.15) return 0
  const { levels } = n.expression
  const count = Math.floor(levels.length / 3)
  if (!count) return 0
  let first = 0,
    last = 0
  for (let i = 0; i < count; ++i) {
    first += levels[i]! ** 2
    last += levels[levels.length - 1 - i]! ** 2
  }
  const change = 10 * Math.log10((last + 0.01) / (first + 0.01))
  return Math.max(-3.5, Math.min(1.5, 0.45 * change)) * unit((n.seconds - 0.15) / 0.24)
}

type LeadPlan = {
  damp: (tone: string, shape: LeadContour) => LeadContour
  ending: ReturnType<typeof phraseRelease>
  contour: LeadContour
  piano: LeadContour
  line: (tone: Tone) => LeadLine
  gain: number
  target?: number
  speed: number
  changeGap?: number
}

// 曲谱会把字尾清辅音也算在前一个音里。只在元音之后连续收声、没有重新
// 开口时提前放松。按末尾数帧测量深度，不能因为一个很低的点就断开整句。
function breathAtEnd(
  note: DemoEvent,
  next: DemoEvent | undefined,
  speed: number,
): Breath | undefined {
  const c = note.expression
  if (
    !c?.brightness ||
    c.step > 0.02 ||
    !next ||
    next.expression?.backingDb === undefined ||
    expressionOffset(next) !== 0
  )
    return
  // 已按原声把清辅音从前音中分离。保留测到的衰减，不能因为
  // 交界不在力度曲线内部就让上一音的余响重新填满气口。
  const gap = noteGap(note, next)
  if (gap > 0.025) {
    const loss = c.pianoDipDb ?? 0
    if (loss < 8 || gap > 0.2 || note.seconds < 0.09) return
    return {
      seconds: Math.min(0.32, Math.min(0.06, note.seconds * 0.36) / speed),
      dropDb: Math.min(9, (loss - 5) * 0.85),
    }
  }
  if (note.seconds < 0.15) return
  const { levels, step } = c
  let last = levels.length
  while (last > 0 && levels[last - 1]! < 0.75) last--
  const quiet = (levels.length - last) * step
  const width = Math.ceil(0.05 / step)
  if (quiet < 0.03 || last < width) return
  function power(from: number, to: number, values = levels) {
    let sum = 0
    for (let i = from; i < to; ++i) sum += values[i]! ** 2
    return sum / (to - from)
  }
  const voiced = power(last - width, last)
  if (voiced < 0.5) return
  const low = power(Math.max(last, levels.length - width), levels.length)
  const loss = 10 * Math.log10(voiced / low)
  if (loss <= 3.5) return
  // 字头强弱和最后几十毫秒的制音已有独立控制。只调整两者之间的收气。
  const seconds = Math.min(
    0.32,
    Math.min(quiet + 0.042, 0.21, note.seconds * 0.56, note.seconds - 0.12) / speed,
  )
  // 字尾相对整音的强弱和交界处相对两侧的低谷是两种量度。长音已经持续
  // 渐弱、换字时没有再收气时，减轻额外制音。两者都明显时才留出更深的气口。
  const deep = unit((c.pianoDipDb ?? 3) / 6)
  const gradual = unit((quiet - 0.07) / 0.09) * unit((note.seconds - 0.25) / 0.2) * (1 - deep)
  // 若半颗音都已是低电平，字尾相对元音的落差会夸大真实停顿。
  const extended = unit((quiet / note.seconds - 0.44) / 0.18) * (1 - 0.85 * deep)
  const right = next.expression
  const start = power(0, Math.min(right.levels.length, Math.ceil(0.04 / right.step)), right.levels)
  // 弱起时要留一点余响，尤其是两字都轻、原声交接处没有明显低谷的地方。
  const opening = Math.max(
    unit((0.75 - Math.sqrt(start)) / 0.4),
    unit((note.velocity - next.velocity - 3) / 14),
  )
  const separation = 1 - Math.max(0.6 * gradual, 0.82 * extended, 0.52 * opening * (1 - deep))
  const dropDb =
    Math.min(9, 0.71 * (loss - 2) + 2.3 * deep) * unit((note.seconds - 0.125) / 0.075) * separation
  return { seconds, dropDb }
}

// 连唱时，拨弦录音可能已经衰减，下一键就像重新起了一句。按元音尾段
// 和交界处的实测低谷决定支撑量，实际补多少由每个采样的自然衰减决定。
function joinedBody(note: DemoEvent, next: DemoEvent | undefined, speed: number) {
  const c = note.expression
  if (
    !c?.brightness ||
    c.step > 0.02 ||
    !next?.expression?.brightness ||
    next.expression.backingDb === undefined ||
    noteGap(note, next) > 0.025
  )
    return 0
  const duration = unit((note.seconds / speed - 0.13) / 0.1)
  const link = 1 - unit(((c.pianoDipDb ?? 3) - 1.5) / 4.5) ** 2
  const tail = c.levels.slice(-Math.ceil(0.05 / c.step))
  const rms = Math.sqrt(tail.reduce((s, x) => s + x * x, 0) / tail.length)
  return 6 * duration * link * unit((rms - 0.58) / 0.26)
}

function lighter(breath: Breath | undefined, scale: number) {
  return breath && { ...breath, dropDb: breath.dropDb * scale }
}

// 拨弦和敲击都有自己的瞬态。木质、弦类留住拨弦声，金属簧片保留更清楚的敲击和稍长的尾音。
export function struckContour(tone: string, plan: LeadPlan): LeadContour {
  return plan.damp(tone, touchShape(tone, plan))
}

function touchShape(tone: string, plan: LeadPlan): LeadContour {
  const base = plan.contour
  if (tone === 'piano') return finishRelease(tone, plan.piano, plan.ending)
  if (tone === 'epiano') return finishRelease(tone, base, plan.ending)
  const ringing = tone === 'box' || tone === 'vibraphone'
  // 金属余响在不同音高之间容易盖住新音，已有空隙不计入叠音。重复或句尾保留余响。
  const gap = ringing ? plan.changeGap : undefined
  const limit = gap === undefined ? 0.11 : Math.min(0.11, gap + 0.048)
  const amount = ringing ? 0.14 : tone === 'marimba' ? 0.48 : 0.8
  return finishRelease(
    tone,
    {
      ...base,
      breath: lighter(base.breath, tone === 'marimba' ? 0.52 : ringing ? 0.9 : 0.76),
      warmth:
        base.warmth === undefined
          ? undefined
          : base.warmth * (ringing ? 0.52 : tone === 'marimba' ? 0.72 : 0.86),
      softness: base.softness * amount,
      before: gap === undefined ? base.before * (ringing ? 0.5 : 0.85) : 0,
      after: Math.min(limit, base.after + (ringing ? 0.032 : 0.009)),
    },
    plan.ending,
  )
}

// 同键交界已为辅音留下空隙，原来的抬指只扣除一半。
// 两遍实测仍提示钢琴制音过重时，可再扣除剩余的一部分。
// 更短的音已在转谱时扣过空隙，明确的换气也保留原抬指。
function repeatRelease(n: DemoEvent, next: DemoEvent | undefined, speed: number) {
  const dip = n.expression?.pianoDipDb
  const damp = n.expression?.pianoDampDb
  if (
    !next ||
    n.midi !== next.midi ||
    n.seconds < 0.12 ||
    next.seconds < 0.11 ||
    dip === undefined ||
    damp === undefined ||
    damp >= 0
  )
    return 0
  const rest = noteGap(n, next)
  if (rest <= 0 || rest >= 0.02) return 0
  const depth = unit(dip / 6) * unit((10 - dip) / 4)
  return (
    Math.min(0.009, (rest * 0.5) / speed) * unit((0.02 - rest) / 0.005) * unit(-damp / 2.5) * depth
  )
}

export function leadTouch(
  track: readonly DemoEvent[],
  index: number,
  head: number,
  speed: number,
  pcm?: DataView,
  boostDb = 0,
): LeadPlan | undefined {
  const n = track[index]!
  const curve = n.expression
  if (curve?.backingDb === undefined) return
  const prev = track[index - 1]
  const next = track[index + 1]
  const { link, touch, warmth } = strikeTouch(track, index)
  const breath = breathAtEnd(n, next, speed)
  const ending = phraseRelease(n, next, speed)
  const light = prev ? unit(0.5 + (prev.velocity - n.velocity) / 28) : 0
  const softness = link * unit(0.28 + 0.4 * light + 0.38 * touch + 0.22 * (n.run?.density ?? 0))
  const { support: masked, gain, drop } = balance(prev, n, next, head, pcm)
  const support = Math.max(masked, breath ? 0 : joinedBody(n, next, speed))
  const target = phraseTarget(track, index, head, pcm)
  // 用最终主奏目标和伴奏实际增益估计余量。接近遮蔽或乐队在长音中途
  // 持续进入时，不再给句中的长音加深收声。
  const margin = target
    ? Math.min(20 * Math.log10(0.18), 20 * Math.log10(target) + boostDb) -
      head -
      20 * Math.log10(demoBackingGain)
    : 0
  const room = unit((margin + 5.5) / 2) * (1 - unit((masked - 2) / 2))
  const incoming = handover(prev, n, speed)
  const outgoing = handover(n, next, speed)
  const line = {
    breath,
    entry: incoming.entry,
    attack: incoming.attack,
    before: outgoing.before,
    after: outgoing.after,
    endDb: phraseEnd(n),
  }
  // 前一键按半音关系收短时，避免在伴奏骤弱的地方再次压低新键。
  const ease = prev && Math.abs(prev.midi - n.midi) === 1 ? drop : 0
  const result = (before: number, after: number, pianoAfter = after, changeGap?: number) => ({
    changeGap,
    damp: (tone: string, shape: LeadContour) =>
      shapeTransition(
        tone,
        dampStrings(shape, n, next, speed, ending?.steep),
        n,
        next,
        speed,
        room,
      ),
    ending,
    piano: {
      breath: lighter(breath, 0.86),
      warmth,
      softness: softness * (1 - 0.75 * ease),
      before: Math.max(0, before - repeatRelease(n, next, speed)) * (pianoAfter / after) ** 2,
      after: pianoAfter,
      support,
    },
    gain: target === undefined ? gain : 10 ** (boostDb / 20),
    target,
    speed,
    line: (tone: Tone) => {
      const shaped = vocalLine(tone, n, line, breathLink(prev, n), breathLink(n, next), masked)
      return shapeTransition(tone, finishRelease(tone, shaped, ending), n, next, speed, room)
    },
    contour: { breath, warmth, softness, before, after, support },
  })
  // 句尾沿用原来的自然制音；短休止和换指保留各自的抬指空间。
  if (!next || next.expression?.backingDb === undefined || noteGap(n, next) >= 0.11)
    return result(0, 0.11)
  const connected = contact(n, next)
  const repeat = n.midi === next.midi
  const weak = unit((n.velocity - next.velocity) / 25)
  const gap = Math.max(0, noteGap(n, next) / speed)
  const span = n.seconds / speed
  const tail = repeat ? 0.016 + 0.016 * connected : 0.025 + 0.044 * connected - 0.009 * weak
  const lift = repeat ? 0.03 - 0.014 * connected : 0.026 - 0.017 * connected + 0.008 * weak
  const before = Math.min(span * 0.25, Math.max(0, lift - gap * 0.5))
  const after = Math.max(
    0.012,
    Math.min(0.11, (next.seconds / speed) * 0.38 + gap, tail + gap * 0.55),
  )
  // 钢琴半音相邻时，旧弦和新弦的基频靠得很近。给新键让出起音，已有间隔不再扣除。
  const adjacent = Math.abs(n.midi - next.midi) === 1 ? unit((0.8 - span) / 0.28) : 0
  return result(
    before,
    after,
    after - adjacent * Math.max(0, after - gap - 0.04),
    repeat ? undefined : gap,
  )
}
