import type { DemoEvent } from '../../../src/library/score/phrasing'
import { linePoints, type LeadContour } from '../../host/bridge'
import { expressionOffset } from '../phrase/vocalTiming'

const unit = (x: number) => Math.max(0, Math.min(1, x))

// 击弦后只能逐渐制音。倒着寻找一直弱到尾端的部分，跳过中间会重新展开的低谷。
// 目标是相对起音的总衰减，琴弦已经自然弱下去的部分由原生层按该键的录音扣除。
export function dampStrings(
  shape: LeadContour,
  note: DemoEvent,
  next: DemoEvent | undefined,
  speed: number,
  steep = 0,
): LeadContour {
  const c = note.expression
  if (
    !c?.brightness ||
    c.step > 0.02 ||
    note.seconds < 0.26 ||
    c.levels.length * c.step < 0.23 ||
    (next && (!next.expression?.brightness || next.expression.backingDb === undefined))
  )
    return shape
  const { levels, step } = c
  const dt = note.seconds / (linePoints - 1)
  const offset = expressionOffset(note)
  const width = Math.max(0.03, Math.min(0.08, dt * 0.5))
  function mean(from: number, to: number) {
    const a = Math.max(0, Math.round((from + offset) / step))
    const b = Math.min(levels.length, Math.round((to + offset) / step))
    if (a >= b) return
    let power = 0
    for (let j = a; j < b; j++) power += levels[j]! ** 2
    return power / (b - a)
  }
  const head = mean(0.01, 0.13)
  if (head === undefined || head < 0.18) return shape
  const released = shape.breath?.dropDb ?? 0
  const release = (shape.breath?.seconds ?? 0) * speed
  const ramp = Math.min(0.08 * speed, 0.7 * release)
  // 换气已经占掉近半颗音时，给强伴奏下的琴身留余量，避免叠加两次很长的制音。
  const bed = unit(((c.backingDb ?? -25) + 26) / 5)
  const early = unit((release / note.seconds - 0.41) / 0.15)
  const reserve =
    unit((note.seconds - 0.24) / 0.1) *
    (1 - unit((shape.support - 1) / 5)) *
    (1 - 0.58 * early * bed)
  // 按已安排的收声时段扣除它的贡献。深收声需要给短促的末尾留出更多空间。
  const existing = released * (0.74 + 0.21 * unit((released - 7) / 1.5))
  let damping: Float32Array | undefined
  let remaining = 8
  for (let i = linePoints - 1; i > 0; i--) {
    const t = i * dt
    if (t < 0.14) break
    const at = Math.min(t, levels.length * step - offset)
    const level = mean(at - width, at + width)
    if (level === undefined) return shape
    const loss = 9.3 * Math.log10((head + 0.025) / (level + 0.025))
    const r = ramp ? unit((t - note.seconds + release) / ramp) : 0
    const written = existing * r * r * (3 - 2 * r)
    // 急收的最后 105 毫秒逐步加深制音。沿用原生层的自然衰减扣除和速率上限。
    const close = 4 * steep * steep * unit((0.105 - (note.seconds - t)) / 0.075)
    remaining = Math.min(remaining, loss - written - 0.8 + close)
    if (remaining <= 0) break
    if (!damping && remaining * reserve < 0.4) return shape
    damping ??= new Float32Array(linePoints)
    damping[i] = remaining * reserve * unit((t - 0.14) / 0.055)
  }
  return damping ? { ...shape, damping } : shape
}
