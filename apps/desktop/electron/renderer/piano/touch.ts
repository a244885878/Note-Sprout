import { noteGap, type DemoEvent } from '../../../src/library/score/phrasing'
import { attackStrength } from '../phrase/phraseDynamics'

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))
const unit = (x: number) => clamp(x, 0, 1)

// 同一口气里才减轻下一次槌击。改过音的曲谱没有原始曲线，不能跨过它套用旧的收声。
export function breathLink(left?: DemoEvent, right?: DemoEvent) {
  if (
    !left ||
    !right ||
    left.expression?.backingDb === undefined ||
    right.expression?.backingDb === undefined
  )
    return 0
  const space = unit(1 - noteGap(left, right) / 0.07)
  const breath = unit((left.expression.pianoDipDb ?? 2) / 6)
  return space * (1 - breath)
}

// 跨音区需要重新运弓，但原声仍可能连着唱。音高跨度只决定是否复用稳定段。
export function contact(left?: DemoEvent, right?: DemoEvent) {
  if (!left || !right) return 0
  const reach = unit((8 - Math.abs(left.midi - right.midi)) / 4)
  return breathLink(left, right) * reach
}

function fingerTouch(n: DemoEvent) {
  return Math.max(n.legatoTouch ?? 0, n.repeatTouch ?? 0, n.restrike?.touch ?? 0)
}

// 在同一个采样档内，重音的槌头要清楚，轻带时减少高次泛音。
// 取前 90 ms 已发声部分的亮度，减小擦音和单帧噪声的影响。
function touchColor(note: DemoEvent, link: number, touch: number) {
  const curve = note.expression
  if (!curve?.brightness) return
  const frames = curve.brightness
    .slice(0, Math.ceil(0.09 / curve.step))
    .filter((_, i) => curve.levels[i]! >= 0.55)
    .sort((a, b) => a - b)
  const color = frames.length >= 3 ? frames[frames.length >> 1]! : 35
  const accent = 0.014 * (note.velocity - 67) + 0.12 * (curve.pianoAccentDb ?? 0)
  const tilt = Math.max(-0.105, Math.min(0.105, (color - 35) * 0.003))
  return Math.min(0.88, unit(0.26 + 0.09 * link + 0.13 * touch - accent - tilt))
}

// 谱内的亮度来自一阶差分与信号能量的比值。还原制谱时的比例，
// 在字头 20 到 90 毫秒之间按元音功率加权，避免辅音和短暂擦弦主导明暗。
function color(note: DemoEvent) {
  const c = note.expression
  if (!c?.brightness || c.backingDb === undefined || c.step > 0.02 || note.seconds < 0.1) return
  let power = 0,
    slope = 0,
    count = 0
  for (let j = Math.ceil(0.02 / c.step); j < c.levels.length && j * c.step < 0.09; j++) {
    if (c.levels[j]! < 0.5) continue
    const w = c.levels[j]! ** 2
    power += w
    slope += w * (0.24 + 0.0074 * c.brightness[j]!) ** 2
    count++
  }
  if (count < 3) return
  const { strength, accent } = attackStrength(note)
  return { tilt: 10 * Math.log10(slope / power), strength, accent }
}

// 只在连续同键时比较相邻两次触弦。轻重接近时以明暗为主，
// 重音明确时优先听清重音。前后两键分担差值，三连击的中间音取两侧平均。
export function strikeTouch(track: readonly DemoEvent[], i: number) {
  const note = track[i]!
  const link = contact(track[i - 1], note)
  const touch = fingerTouch(note)
  const warmth = touchColor(note, link, touch)
  const base = { link, touch, warmth }
  if (
    warmth === undefined ||
    (track[i - 1]?.midi !== note.midi && track[i + 1]?.midi !== note.midi)
  )
    return base
  const current = color(note)
  if (!current) return base
  let shift = 0,
    count = 0
  for (const j of [i - 1, i + 1]) {
    const other = track[j]
    if (
      !other ||
      other.midi !== note.midi ||
      noteGap(track[Math.min(i, j)]!, track[Math.max(i, j)]!) > 0.065
    )
      continue
    const near = color(other)
    if (!near) continue
    const difference = current.strength - near.strength
    const tilt = clamp(current.tilt - near.tilt, -5, 5)
    if (Math.abs(difference) < 0.15 && Math.abs(tilt) < 0.25) continue
    const marked = Math.sign(difference) * (current.accent - near.accent)
    const accent = unit((Math.max(Math.abs(difference), marked) - 1) / 1.35)
    const target = clamp(
      accent * (0.155 * difference + 0.035 * tilt) +
        (1 - accent) * (0.12 * tilt + 0.034 * difference),
      -0.62,
      0.62,
    )
    const original = touchColor(other, contact(track[j - 1], other), fingerTouch(other))!
    shift += clamp(target - (original - warmth), -0.47, 0.47)
    count++
  }
  if (count) base.warmth = clamp(warmth - (0.46 * shift) / count, 0, 0.88)
  return base
}
