import type { DemoEvent } from '../../../src/library/score/phrasing'
import type { Tone } from '../../../src/piano/tones/timbres'
import { linePoints, type LeadLine } from '../../host/bridge'
import { expressionOffset } from './vocalTiming'

const unit = (value: number) => Math.max(0, Math.min(1, value))

function median(values: number[]) {
  values.sort((a, b) => a - b)
  const i = values.length >> 1
  return 0.5 * (values[i]! + values[values.length - 1 - i]!)
}

// 原人声相对每个音的强弱和音分。辅音可以收气，不据其推断音高。
// 每个点比较周围多个有效帧，单帧毛刺和气口插值不会变成颤音。
function sample(note: DemoEvent, seconds: number, fixedPitch: boolean) {
  const { levels, cents, step } = note.expression!
  const center = Math.max(0, Math.min(levels.length - 1, seconds / step - 0.5))
  const pitch: number[] = []
  let sum = 0,
    weight = 0
  const width = Math.min(0.075, Math.max(0.034, note.seconds / (linePoints - 1)))
  const reach = width / step
  for (
    let i = Math.max(0, Math.ceil(center - reach));
    i <= Math.min(levels.length - 1, center + reach);
    i++
  ) {
    const distance = Math.abs(i - center) * step
    const w = 1 - distance / width
    const level = levels[i]!
    sum += w * level * level
    weight += w
    if (!fixedPitch && level >= 0.5 && distance <= Math.max(0.021, width * 0.65))
      pitch.push(cents[i]!)
  }
  const reliable = pitch.length >= 3 || (pitch.length === 2 && Math.abs(pitch[0]! - pitch[1]!) < 45)
  return { power: sum / weight, cents: reliable ? median(pitch) : undefined }
}

// 同一音内，音高可能短暂回到本音再离开。比较前后约 45 毫秒的可靠元音，
// 不跨过气口，也不用一整颗音持续偏高或偏低的部分作滑音。
function bend(
  points: ReturnType<typeof sample>[],
  i: number,
  dt: number,
  center: number,
  bow: boolean,
) {
  const p = points[i]!
  const x = p.cents
  if (x === undefined || Math.abs(center) >= 70) return 0
  const sign = Math.sign(x)
  const radius = Math.round(0.045 / dt)
  let near = Math.abs(x)
  for (const direction of [-1, 1]) {
    for (let k = 1; k <= radius; ++k) {
      const other = points[i + direction * k]
      if (other?.cents === undefined || other.power < 0.36 || Math.abs(other.cents) >= 160) break
      if (k === radius) near = Math.min(near, sign * other.cents)
    }
  }
  const travel = Math.min(Math.abs(x), Math.abs(x) - near)
  const shift = sign * Math.max(0.8 * travel, Math.abs(x) - Math.max(0, sign * center))
  // 小偏差轻带，明确的滑入和收音才展开。接近上限时平滑收住，避免弧线顶端变平。
  const edge = unit(1 - (Math.min(i, linePoints - 1 - i) * dt) / 0.12)
  const limit = 21 + 39 * edge
  const depth = 0.12 + 0.1 * edge + 0.72 * unit((Math.abs(x) - 11) / 17)
  const voiced = unit((Math.sqrt(p.power) - 0.45) / 0.35) * unit((245 - Math.abs(x)) / 75)
  return voiced * (bow ? 1 : 0.76) * limit * Math.tanh((shift * depth) / limit)
}

// 在谱面时间上对称平滑力度，避免把短促的擦音或单帧低谷放大成一次收放。
// 弓弦过渡略长，管风琴按表情踏板的慢变化处理。首尾用本音延拓，不跨越换气。
function smoothPressure(motion: Float32Array, dt: number, radius: number, sustain: number) {
  const side = Math.min(8, Math.ceil(radius / dt) - 1)
  if (side <= 0 || !sustain) return
  const raw = motion.slice()
  for (let i = 1; i < linePoints; i++) {
    const blend = sustain * unit((i * dt - 0.11) / 0.04)
    if (!blend) continue
    const at = i * 2 + 1
    let sum = raw[at]!,
      weight = 1
    for (let j = 1; j <= side; j++) {
      const w = 1 - (j * dt) / radius
      sum += w * (raw[2 * Math.max(0, i - j) + 1]! + raw[2 * Math.min(linePoints - 1, i + j) + 1]!)
      weight += 2 * w
    }
    motion[at] = raw[at]! + blend * (sum / weight - raw[at]!)
  }
}

// 弓弦和吹管跟随运弓、气息与滑入，管风琴只控制表情踏板。每个音的稳定段
// 仍以琴键为中心，不把录音中持续偏高或偏低的部分移植到整个采样。
export function vocalLine(
  tone: Tone,
  note: DemoEvent,
  line: LeadLine,
  link: number,
  join: number,
  support: number,
): LeadLine {
  const c = note.expression
  if (
    (tone === 'organ' && note.seconds < 0.25) ||
    !c?.brightness ||
    c.step > 0.02 ||
    note.seconds < 0.12 ||
    c.levels.length < 6
  )
    return line
  const organ = tone === 'organ'
  const offset = expressionOffset(note)
  const dt = note.seconds / (linePoints - 1)
  const points = Array.from({ length: linePoints }, (_, i) => sample(note, offset + i * dt, organ))
  const centers = points.slice(6, 19).flatMap((p) => (p.cents === undefined ? [] : [p.cents]))
  const center = centers.length >= 5 ? median(centers) : Infinity
  const count = Math.max(2, Math.min(14, Math.round(0.13 / dt)))
  const head = points.slice(0, count).reduce((s, p) => s + p.power, 0) / count
  const bow = tone === 'violin' || tone === 'cello' || tone === 'erhu'
  // 只让确实延续的音展开。起音后乐队才进入时，留住元音支撑。
  const sustain = unit((note.seconds - 0.21) / 0.085) * (1 - unit((support - 2) / 4))
  const motion = new Float32Array(linePoints * 2)
  for (const [i, p] of points.entries()) {
    const start = i * dt,
      end = note.seconds - start
    const change = 10 * Math.log10((p.power + 0.025) / (head + 0.025))
    const light = Math.max(-6, Math.min(1.6, 0.6 * change))
    const pressure = organ
      ? Math.max(-6.5, Math.min(1.6, 0.84 * change))
      : Math.max(-7.5, Math.min(1.8, 0.93 * change))
    // 短音已由字头力度给出轻重，不能二次收气。连唱两侧保留元音支撑，
    // 只有明确的气口和尾音才允许明显减弱。
    const opening = unit(1.65 - start / 0.098)
    const ending = unit(1.55 - end / 0.1)
    const connected = Math.max(Math.min(1, link * 1.4) * opening, Math.min(1, join * 1.4) * ending)
    // 起音阶段沿用已校准的字头轻重，随后逐步让气息曲线接管。
    const depth =
      unit((note.seconds - 0.16) / 0.13) * (1 - connected) * unit((start - 0.115) / 0.065)
    const position = unit((i / (linePoints - 1) - 0.23) / 0.7)
    const original = line.endDb * position * position * (3 - 2 * position)
    motion[i * 2] = organ ? 0 : bend(points, i, dt, center, bow)
    const blend = sustain * unit((start - 0.115) / 0.035) * (line.breath ? unit(end / 0.115) : 1)
    const goal = light + blend * (pressure - light)
    motion[i * 2 + 1] = original + depth * (goal - original)
  }
  smoothPressure(motion, dt, organ ? 0.092 : bow ? 0.068 : 0.059, sustain)
  if (organ) return { ...line, endDb: 0, motion }
  // 正反两遍限制相邻点的滑动幅度，只能向琴键中心收拢。已经唱稳
  // 或因气声而没有可靠音高的点必须保持零，不能把滑音延长过去。
  const slope = dt * 1600
  for (const direction of [1, -1]) {
    for (let i = 1; i < linePoints; i++) {
      const at = 2 * (direction > 0 ? i : linePoints - 1 - i)
      const near = motion[at - 2 * direction]!
      const current = motion[at]!
      if (current > 0) motion[at] = Math.min(current, Math.max(0, near + slope))
      if (current < 0) motion[at] = Math.max(current, Math.min(0, near - slope))
    }
  }
  return { ...line, endDb: 0, motion }
}
