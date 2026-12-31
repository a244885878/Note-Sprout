import { noteGap, type DemoEvent } from '../../src/library/phrasing'
import type { LeadContour, LeadLine } from '../host/bridge'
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

// 一口气里的轻收。谱面交界相对两侧的低谷、前音末尾的回落和下一音的
// 元音都要有依据。只读 10 毫秒精度的原始曲线，不把单帧噪声当作抬指。
export function lightRelease<T extends LeadContour | LeadLine>(
  tone: string,
  shape: T,
  note: DemoEvent,
  next: DemoEvent | undefined,
  speed: number,
): T {
  const c = note.expression
  const right = next?.expression
  const dip = c?.pianoDipDb ?? 0
  if (
    shape.breath ||
    dip < 1.2 ||
    !next ||
    !c?.brightness ||
    !right?.brightness ||
    c.backingDb === undefined ||
    right.backingDb === undefined ||
    c.step !== 0.01 ||
    right.step !== 0.01 ||
    note.seconds < 0.155 ||
    next.seconds < 0.1 ||
    c.levels.length < 11 ||
    right.levels.length < 8
  )
    return shape
  const gap = noteGap(note, next)
  if (gap < 0 || gap > 0.02) return shape
  const { levels } = c
  const n = levels.length
  const vowel = power(levels, n - 11, n - 5)
  const tail = power(levels, n - 3, n)
  const last = levels[n - 1]! ** 2
  if (
    vowel < 0.48 ||
    power(right.levels, 3, 8) < 0.4 ||
    last > 1.45 * tail ||
    last > 0.9 * vowel ||
    levels[n - 2]! ** 2 > 0.94 * vowel
  )
    return shape

  // 已经调整过交接时间、下一键更重或上一键很短时，留住更多元音。
  const offset = expressionOffset(next)
  const fall = 10 * Math.log10(vowel / Math.max(tail, 0.01))
  const confidence = unit((fall - 0.3) / 1.1) * unit((note.seconds - 0.14) / 0.055)
  const timing = 1 - 0.65 * unit((Math.abs(offset) - 0.012) / 0.03)
  const attack = 1 - 0.56 * unit((next.velocity - note.velocity - 6) / 10)
  const depth = Math.min(3.6, 0.82 * (dip - 0.5) + 0.18 * Math.min(dip, fall))

  // 按原生平滑包络估算已经发生的制音。持续音按功率交接，敲击按振幅制音。
  // 有余响的弦和簧片会被新音的瞬态盖住，低谷略早于落键。短余音和木片仍取交界点。
  const held = 'entry' in shape
  const early = held || tone === 'marimba' ? 0 : 0.004 * unit((shape.after - 0.025) / 0.02)
  const u = unit((shape.after + early) / (shape.before + shape.after))
  const fade = -(held ? 10 : 20) * Math.log10(u * u * (3 - 2 * u))
  const written = held ? 0 : (shape.damping?.at(-1) ?? 0)
  const target = depth * confidence * timing * attack * (held ? 1 : damping(tone))
  const dropDb = target - 0.53 * fade - 0.42 * written
  if (dropDb < 0.32) return shape
  const span = 0.044 + 0.011 * unit(fall / 4) + Math.min(0.008, offset * 0.25)
  const seconds = Math.min(0.32, Math.min(note.seconds - 0.12, span) / speed)
  return seconds >= 0.005 ? { ...shape, breath: { seconds, dropDb } } : shape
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
