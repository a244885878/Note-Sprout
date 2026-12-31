import { noteGap, type DemoEvent } from '../../../src/library/score/phrasing'
import type { LeadContour, LeadLine } from '../../host/bridge'
import { expressionOffset } from './vocalTiming'
import { phrasePause } from './phraseDynamics'

const unit = (x: number) => Math.max(0, Math.min(1, x))

// 句间留白和连续换字分别处理。只读末尾的相对变化，整音较轻不等于正在收声。
export function phraseRelease(note: DemoEvent, next: DemoEvent | undefined, speed: number) {
  const curve = note.expression
  if (
    !curve?.brightness ||
    curve.step > 0.02 ||
    note.seconds < 0.18 ||
    (next &&
      (!next.expression?.brightness ||
        next.expression.backingDb === undefined ||
        noteGap(note, next) < phrasePause))
  )
    return
  const { levels, step } = curve
  if (levels.length * step < 0.16 || curve.brightness.length !== levels.length) return
  function db(from: number, to: number) {
    const start = levels.length - Math.round(from / step)
    const end = levels.length - Math.round(to / step)
    let power = 0
    for (let i = start; i < end; i++) power += levels[i]! ** 2
    return 10 * Math.log10(Math.max(1e-6, power / (end - start)))
  }
  const base = db(0.16, 0.09)
  const turn = db(0.09, 0.05)
  const drop = base - db(0.05, 0)
  const approach = db(0.05, 0.02)
  const last = db(0.02, 0)
  // 最后 50 ms 的前后都应变轻。只弱一两帧或末尾重新发声时留住原来的尾音。
  if (
    drop <= 1.65 ||
    approach > base - 1.1 ||
    last > base - 1.25 ||
    (last > turn + 1.25 && last > base - 4)
  )
    return

  // 转谱时已经压低无基频的清辅音。尾段很亮，且前面已经很轻或最后有回升时，
  // 少收一次。仍有明显元音的弱声则可以继续渐弱。
  const tail = curve.brightness.slice(-Math.round(0.05 / step))
  const brightness = tail.reduce((sum, value) => sum + value, 0) / tail.length
  const air = unit((brightness - 60) / 30)
  const quiet = unit((-base - 8) / 3)
  const hiss = air * Math.max(quiet, unit((last - approach - 1) / 3))
  const confidence = (1 - quiet * (0.3 + 0.55 * air)) * (1 - 0.5 * hiss)
  // 缓慢收束的长音要等到琴身站稳才加深制音。短音保留原来的起落。
  const held = unit((note.seconds - 0.25) / 0.25)
  const gentle = unit((drop - 1.65) / 1.25) * unit((5.5 - drop) / 1.5)
  // 连续两个时窗都收住才能加深制音。弱元音、末端才明显下降、
  // 接近谱面响度上限的强音可能重叠，只取一项，避免多次扣减。
  const closing = unit((base - Math.max(approach, last) - 1) / 0.85) * unit((drop - 1.65) / 0.8)
  const soft = unit((-base - 3) / 4) * (1 - 0.8 * air) * unit((drop - 1.65) / 1.8)
  const finalFall = unit((turn - last - 3) / 4)
  const crest = unit((base - 0.25) / 1.25)
  const follow =
    closing * (1 - hiss) * Math.max(0.7 * soft, 0.5 * finalFall, 0.75 * crest, 0.5 * gentle)
  const depth =
    confidence *
    unit((drop - 1.65 + 0.75 * held * gentle + follow) / 7) *
    unit((note.seconds - 0.15) / 0.08)
  const steep = unit((drop - 10) / 4) * depth * (1 - air)
  const early = unit((base - turn - 0.5) / 5)
  // 弱在最后 20 毫秒的音推迟收声，已经开始收束的音保持原来的起点。
  const late = unit((approach - last - 1) / 4) * (1 - early) * (1 - steep)
  const span = Math.min(note.seconds - 0.14, 0.08 + 0.04 * early + 0.015 * depth - 0.012 * late)
  return { depth, steep, held, seconds: Math.min(0.32, span / speed), duration: note.seconds }
}

// 比较前后测量窗口中心对应的弓压或气息。控制点交替存音分与分贝，
// 只扣除已有的收弱，大幅滑音和继续渐强都不能改变收声深度。
function existingDrop(motion: Float32Array, duration: number) {
  const last = motion.length / 2 - 1
  function level(before: number) {
    const index = last * (1 - before / duration)
    const i = Math.min(last - 1, Math.floor(index))
    const a = motion[i * 2 + 1]!
    return a + (motion[i * 2 + 3]! - a) * (index - i)
  }
  return Math.max(0, level(0.125) - level(0.0225))
}

// 木片和簧片有自己的衰减，额外制音要更轻。
function damping(tone: string, held = 0) {
  // 木片的瞬态自行衰减，只有进入稳定余振后才需要更明显的制音。
  if (tone === 'marimba') return 0.54 + 0.2 * held
  if (tone === 'box') return 0.72
  if (tone === 'acoustic' || tone === 'harp' || tone === 'guzheng') return 0.86
  if (tone === 'piano' || tone === 'electric' || tone === 'vibraphone') return 0.94
  if (tone === 'organ' || tone === 'epiano' || tone === 'bass') return 1
  return 0.77
}

function power(values: number[], start: number, end: number) {
  let sum = 0
  for (let i = start; i < end; i++) sum += values[i]! ** 2
  return sum / (end - start)
}

// 两个音连在一起而且元音仍在延续时，放缓木片、簧片与琴槌的制音。
// 只借用下一键开头的一小段，重复音仍需清晰地重新触键。
function carry<T extends LeadContour | LeadLine>(
  tone: string,
  shape: T,
  strength: number,
  nextDuration: number,
): T {
  if (shape.breath || 'entry' in shape || !strength) return shape
  const metal = tone === 'box' || tone === 'vibraphone'
  const amount = strength * (metal || tone === 'marimba' ? 1 : tone === 'piano' ? 0.4 : 0)
  if (!amount) return shape
  const room = Math.max(0, Math.min(0.11, 0.43 * nextDuration) - shape.after)
  return {
    ...shape,
    before: Math.max(0, shape.before - 0.009 * amount),
    after: shape.after + Math.min(room, (metal ? 0.012 : 0.006) * amount),
  }
}

// 弓弦和管乐按功率交接，敲击和拨弦按振幅交接。按原生包络估算已经收掉多少。
function fadeDb(shape: LeadContour | LeadLine, early = 0) {
  const u = unit((shape.after + early) / (shape.before + shape.after))
  return -('entry' in shape ? 10 : 20) * Math.log10(u * u * (3 - 2 * u))
}

// 一口气里的轻收。谱面交界相对两侧的低谷、前音末尾的回落和下一音的
// 元音都要有依据。只读 10 毫秒精度的原始曲线，不把单帧噪声当作抬指。
function lightRelease<T extends LeadContour | LeadLine>(
  tone: string,
  shape: T,
  note: DemoEvent,
  next: DemoEvent | undefined,
  speed: number,
): T {
  const c = note.expression
  const right = next?.expression
  if (
    c?.pianoDipDb === undefined ||
    !next ||
    !c.brightness ||
    !right?.brightness ||
    c.backingDb === undefined ||
    right.backingDb === undefined ||
    c.step !== 0.01 ||
    right.step !== 0.01 ||
    note.seconds < 0.125 ||
    next.seconds < 0.1 ||
    c.levels.length < 11 ||
    right.levels.length < 8
  )
    return shape
  const gap = noteGap(note, next)
  if (gap < 0 || gap > 0.02) return shape
  const { levels, pianoDipDb: dip } = c
  const n = levels.length
  const vowel = power(levels, n - 11, n - 5)
  const tail = power(levels, n - 3, n)
  const last = levels[n - 1]! ** 2
  const contact = power(right.levels, 3, 8)
  const end = power(levels, n - 5, n)
  const repeat = note.midi === next.midi
  if (dip < 1.2) {
    if (repeat || gap >= 0.01) return shape
    const link = unit((1.2 - dip) / 1.2) * unit((end - 0.68) / 0.24)
    const support = unit((tail - 0.52) / 0.24) * unit((contact - 0.4) / 0.4)
    // 快音尚未站稳，或下一键的字头已经饱满时，不加长上一个音。
    const body = unit((note.seconds / speed - 0.14) / 0.055)
    const entry = power(right.levels, 1, Math.min(14, right.levels.length))
    const room = unit((1.16 - entry) / 0.16)
    return carry(tone, shape, link * support * body * room, next.seconds / speed)
  }
  if (
    vowel < 0.35 ||
    contact < 0.36 ||
    last > 1.45 * tail ||
    last > 0.9 * vowel ||
    levels[n - 2]! ** 2 > 0.94 * vowel
  )
    return shape

  const fall = 10 * Math.log10(vowel / Math.max(tail, 0.01))
  const offset = expressionOffset(next)
  const timing = 1 - 0.65 * unit((Math.abs(offset) - 0.012) / 0.03)
  const attack = 1 - 0.56 * unit((next.velocity - note.velocity - 6) / 10)
  const held = 'entry' in shape
  // 持续的元音才适合松弓或收气，保留已有的换气深度和时段。
  let result = shape
  if (!shape.breath && note.seconds >= 0.155 && vowel >= 0.48 && contact >= 0.4) {
    const confidence = unit((fall - 0.3) / 1.1) * unit((note.seconds - 0.14) / 0.055)
    const depth = Math.min(3.6, 0.82 * (dip - 0.5) + 0.18 * Math.min(dip, fall))
    const early = held || tone === 'marimba' ? 0 : 0.004 * unit((shape.after - 0.025) / 0.02)
    const written = held ? 0 : (shape.damping?.at(-1) ?? 0)
    const target = depth * confidence * timing * attack * (held ? 1 : damping(tone))
    const dropDb = target - 0.53 * fadeDb(shape, early) - 0.42 * written
    const span = 0.044 + 0.011 * unit(fall / 4) + Math.min(0.008, offset * 0.25)
    const seconds = Math.min(0.32, Math.min(note.seconds - 0.12, span) / speed)
    if (dropDb >= 0.32 && seconds >= 0.005) result = { ...shape, breath: { seconds, dropDb } }
  }

  // 快句中短音可能还来不及收气。只在原来交接的低谷偏浅时略早松开，
  // 不移动下一音，也不改变前一音的终点。强弱差很大时保留原来的衔接。
  if (!held && repeat) return result
  const clear = unit((dip - 0.75) / 2.8) * unit((fall - 0.5) / 1.75)
  const light = unit((10 - fall) / 4) * unit((8 + 10 * Math.log10(end)) / 2)
  const even = unit((18 - Math.abs(next.velocity - note.velocity)) / 6)
  // 下一键起得轻时多让一点空间。短余音或制音已明显的乐器不额外预留衰减。
  const opening = unit((1.2 - 10 * Math.log10(power(right.levels, 0, 4))) / 3)
  const dry = tone === 'piano' || tone === 'box' || tone === 'marimba' || tone === 'guzheng'
  const loss = 0.85 * (result.breath?.dropDb ?? 0) + 0.7 * fadeDb(shape)
  const missing = unit((dip - loss + (held ? 1 : dry ? 0 : 0.45)) / 2.25)
  const fast = unit((0.235 - note.seconds) / 0.085)
  const span = held ? 0.021 + 0.009 * fast : 0.014 + 0.008 * fast
  const amount = clear * light * timing * attack * even * missing * (0.3 + 0.7 * opening)
  const ring = tone === 'box' || tone === 'vibraphone' ? unit((0.86 - end) / 0.3) : 1
  // 保护原谱的前 120 毫秒，变速时按同一位置换算。
  const room = Math.min(0.05, (note.seconds - 0.12) / speed) - shape.before
  const shift = Math.min(room, 0.018, amount * span * ring * (repeat ? 0.45 : 1))
  return shift > 0.0001 ? { ...result, before: shape.before + shift } : result
}

// 句中长音可能在交接前就已经显著变轻，最后一瞬却没有额外气口。
// 分三段验证持续回落，短暂低谷、重新起声、整颗弱音和句末换气维持原样。
function sustainedFall<T extends LeadContour | LeadLine>(
  tone: string,
  shape: T,
  note: DemoEvent,
  next: DemoEvent | undefined,
  speed: number,
  room: number,
): T {
  const c = note.expression
  if (
    !next?.expression?.brightness ||
    next.expression.backingDb === undefined ||
    !c?.brightness ||
    c.step !== 0.01 ||
    note.seconds < 0.28 ||
    c.backingDb === undefined ||
    c.levels.length < 27 ||
    c.brightness.length !== c.levels.length
  )
    return shape
  const gap = noteGap(note, next)
  if (gap < 0 || gap >= phrasePause) return shape
  const { levels, step } = c
  const head = power(levels, 1, 13)
  if (head < 0.42 || levels.at(-1)! ** 2 > 0.65 * head) return shape

  const span = Math.min(note.seconds * 0.32, 0.21)
  const edge = (t: number) => levels.length - Math.round(t / step)
  function drop(from: number, to: number) {
    const level = power(levels, edge(from), edge(to))
    return 10 * Math.log10((head + 0.01) / (level + 0.01))
  }
  const turn = unit((drop(span, 0.6 * span) - 4) / 6)
  const middle = unit((drop(0.6 * span, 0.2 * span) - 6) / 5)
  const tail = unit((drop(0.2 * span, 0) - 4) / 4)
  const strength = turn * middle * tail * unit((note.seconds - 0.28) / 0.14)
  if (!strength) return shape

  // 保留下一键的衔接。重复触键和自然衰减明显的乐器少做一次制音，
  // 强伴奏托住的琴身也保留支撑。已有的深收声不重复叠加。
  const held = 'entry' in shape
  const support = held ? 1 : 1 - 0.55 * unit((shape.support - 3) / 3)
  const link = unit(1 - gap / 0.065) * unit(1 - (c.pianoDipDb ?? 3) / 3)
  const dry =
    tone === 'piano' ||
    tone === 'box' ||
    tone === 'marimba' ||
    tone === 'guzheng' ||
    tone === 'acoustic'
  const retain = held ? 0.12 : dry || note.midi === next.midi ? 0.93 : 0.55
  const prior = shape.breath?.dropDb ?? 0
  const extra = 3.8 * room * strength * unit((7 - prior) / 4) * support * (1 - link * retain)
  if (extra <= 0.1) return shape

  const duration = Math.min(0.32, (span + 0.025) / speed)
  const start = shape.breath?.seconds ?? duration
  const seconds = Math.min(0.32, start + Math.max(0, duration - start) * unit(extra / 2.2))
  return { ...shape, breath: { seconds, dropDb: prior + extra } }
}

export function shapeTransition<T extends LeadContour | LeadLine>(
  tone: string,
  shape: T,
  note: DemoEvent,
  next: DemoEvent | undefined,
  speed: number,
  room: number,
): T {
  const touch = lightRelease(tone, shape, note, next, speed)
  return room > 0 ? sustainedFall(tone, touch, note, next, speed, room) : touch
}

export function finishRelease<T extends LeadContour | LeadLine>(
  tone: string,
  shape: T,
  release: ReturnType<typeof phraseRelease>,
): T {
  if (!release) return shape
  const { depth, steep, held, seconds } = release
  // 急收超过 10 dB 时，仅靠 9 dB 的换气包络无法交代原来的落差。
  // 保留已有的弓压或气息渐弱，拨弦与敲击则逐渐减少对自然衰减的依赖。
  const natural = damping(tone, held)
  const dropDb =
    'motion' in shape && shape.motion
      ? Math.max(0, 9 * depth - 0.8 * (1 - steep) * existingDrop(shape.motion, release.duration))
      : 9 * depth * (natural + (1 - natural) * 0.8 * steep)
  const ringing = tone === 'box' || tone === 'vibraphone' || tone === 'harp' || tone === 'guzheng'
  return {
    ...shape,
    breath: dropDb > 0 ? { seconds, dropDb } : undefined,
    // 急收时至多提前 9 毫秒松弓或抬指，保留谱面终点后的余响。
    before: Math.min(0.041 * depth + 0.009 * steep, 0.5 * seconds),
    after: shape.after * (1 - (ringing ? 0.22 : 0.37) * depth),
  }
}
