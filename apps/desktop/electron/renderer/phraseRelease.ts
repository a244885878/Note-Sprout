import { noteGap, type DemoEvent } from '../../src/library/phrasing'
import type { LeadContour, LeadLine } from '../host/bridge'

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
        noteGap(note, next) < 0.165))
  )
    return
  const { levels, step } = curve
  if (levels.length * step < 0.16) return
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
  const last = db(0.02, 0)
  // 最后 50 ms 的前后都应变轻。只弱一两帧或末尾重新发声时留住原来的尾音。
  if (
    drop <= 1.65 ||
    db(0.05, 0.02) > base - 1.1 ||
    last > base - 1.25 ||
    (last > turn + 1.25 && last > base - 4)
  )
    return

  // 前一段已经很轻时，余下的幅度更容易受底噪影响。短音优先保留字头。
  const confidence = 0.22 + 0.78 * unit((base + 11) / 3)
  const depth = confidence * unit((drop - 1.65) / 7) * unit((note.seconds - 0.15) / 0.08)
  const early = unit((base - turn - 0.5) / 5)
  const span = Math.min(note.seconds - 0.14, 0.08 + 0.04 * early + 0.015 * depth)
  return { depth, seconds: Math.min(0.32, span / speed), duration: note.seconds }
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
function damping(tone: string) {
  if (tone === 'marimba') return 0.54
  if (tone === 'box') return 0.72
  if (tone === 'acoustic' || tone === 'harp' || tone === 'guzheng') return 0.86
  if (tone === 'piano' || tone === 'electric' || tone === 'vibraphone') return 0.94
  if (tone === 'organ' || tone === 'epiano' || tone === 'bass') return 1
  return 0.77
}

export function finishRelease<T extends LeadContour | LeadLine>(
  tone: string,
  shape: T,
  release: ReturnType<typeof phraseRelease>,
): T {
  if (!release) return shape
  const { depth, seconds } = release
  const dropDb =
    'motion' in shape && shape.motion
      ? Math.max(0, 9 * depth - 0.8 * existingDrop(shape.motion, release.duration))
      : 9 * depth * damping(tone)
  const ringing = tone === 'box' || tone === 'vibraphone' || tone === 'harp' || tone === 'guzheng'
  return {
    ...shape,
    breath: dropDb > 0 ? { seconds, dropDb } : undefined,
    before: Math.min(0.041 * depth, 0.5 * seconds),
    after: shape.after * (1 - (ringing ? 0.22 : 0.37) * depth),
  }
}
