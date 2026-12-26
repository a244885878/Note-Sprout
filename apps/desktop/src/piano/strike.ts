import { attackLevel } from '../band/recordingPcm'
import type { DemoEvent } from '../library/phrasing'
import type { Layer } from './grand'

const unit = (x: number) => Math.min(1, Math.max(0, x))
type Strike = { backing: number; shadeDb: number; touch: number; pairDb: number }

// 轻触由上一字的收声和这次落键的力度决定。换气、跳进和手工改过的
// 音符截断连奏。始终用谱面位置判断，从中途开始也能得到相同的触键。
function join(note: DemoEvent, prev: DemoEvent) {
  const interval = note.start - prev.start
  const gap = interval - prev.seconds
  const close =
    unit((0.58 - interval) / 0.19) *
    unit((0.14 - gap) / 0.09) *
    unit((7 - Math.abs(note.midi - prev.midi)) / 3)
  const linked = unit(1 - (prev.expression?.pianoDipDb ?? 6) / 7)
  const lighter = unit(0.5 + (prev.velocity - note.velocity) / 28)
  const weak = unit((77 - note.velocity) / 25)
  const contact = unit(close * (0.68 + 0.32 * linked) * (0.54 + 0.38 * lighter + 0.22 * weak))
  // 相邻两键的补偿一加一减，每对最多 0.156 dB，保留原来的重音。
  const transfer = 0.006 * close * Math.max(-26, Math.min(26, note.velocity - prev.velocity))
  return { contact, transfer }
}

// 只在有本机分轨的演奏开始时测量，播放器不持有伴奏 PCM，也不写回谱面。
export function planStrikes(track: readonly DemoEvent[], samples: DataView) {
  const strikes = new Map<number, Strike>()
  for (const [i, note] of track.entries()) {
    if (note.expression?.backingDb === undefined) continue
    const backing = attackLevel(samples, note.start, note.seconds)
    if (backing === undefined) continue
    const prev = track[i - 1]
    const previous = prev && strikes.get(prev.start)
    if (!prev || !previous) {
      strikes.set(note.start, { backing, shadeDb: 0, touch: 0, pairDb: 0 })
      continue
    }
    const { contact, transfer } = join(note, prev)
    previous.pairDb += transfer
    const soft = contact * unit((-23 - backing) / 7)
    // 连唱同键时旧弦尚在振动，只柔化高频。短音很快就会制音，
    // 保留大部分起音，避免连续两次减弱同一个字。
    const linked = prev.midi === note.midi ? unit(1 - (prev.expression?.pianoDipDb ?? 3) / 3) : 0
    const short = unit((0.275 - note.seconds) / 0.105)
    const touch = 0.7 * soft * (1 - linked) * (1 - 0.85 * short)
    const shadeDb = (10 + 3 * (note.repeatTouch ?? 0)) * soft
    strikes.set(note.start, { backing, shadeDb, touch, pairDb: -transfer })
  }
  return strikes
}

type Sample = Pick<AudioBuffer, 'duration' | 'sampleRate' | 'numberOfChannels' | 'getChannelData'>
const attacks = new WeakMap<Sample, number>()

// 实录前几毫秒几乎无声。同样力度的不同琴键，实际击弦相对音身
// 仍会相差数分贝。按采样自身的时间测一次，不受移调和声卡采样率影响。
function hammerExcess(buffer: Sample) {
  const saved = attacks.get(buffer)
  if (saved !== undefined) return saved
  if (!(buffer.duration >= 0.088)) return 0
  function power(start: number, stop: number) {
    const first = Math.round(buffer.sampleRate * start)
    const last = Math.round(buffer.sampleRate * stop)
    let total = 0
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const data = buffer.getChannelData(channel)
      for (let i = first; i < last; i++) total += data[i]! ** 2
    }
    return total / Math.max(1, last - first)
  }
  const db = 10 * Math.log10((power(0.006, 0.023) + 1e-5) / (power(0.035, 0.088) + 1e-5))
  attacks.set(buffer, db)
  return db
}

// 三档采样在同一响度下的高频差和搁架滤波后的功率补偿。
const layers = {
  gentle: { color: -3.6, cost: 0.097, limit: 9.5, frequency: 1010 },
  normal: { color: 0, cost: 0.127, limit: 7.5, frequency: 1230 },
  firm: { color: 1.8, cost: 0.164, limit: 7.5, frequency: 1230 },
}

export function pianoStrike(
  plan: Strike,
  layer: Layer,
  buffer: Sample,
  velocity: number,
  accent: number,
  balance: number,
) {
  // 看伴奏在击弦时能盖住多少泛音。较弱的琴键多保留些高频，
  // 强击则限制提亮。力度转分贝与主奏的 (velocity / 80) ** 1.25 同斜率。
  const { color, cost, limit, frequency } = layers[layer]
  const { backing, pairDb } = plan
  const strength = Math.max(-7, Math.min(2, 25 * Math.log10(velocity / 70)))
  const margin = backing + 25.3 - strength - 0.82 * (accent + balance) - color
  const presence = Math.min(limit, Math.max(0, margin * 1.15)) * unit((backing + 30) / 6)
  const bodyDb = layer === 'firm' ? 0.7 * presence : presence
  // 轻触采样本身的槌头已经较柔，保留更多起音。
  const touch = layer === 'gentle' ? 0.4 * plan.touch : plan.touch
  const shadeDb = layer === 'gentle' ? 0.64 * plan.shadeDb : plan.shadeDb
  const attackTrimDb = touch
    ? touch * Math.max(0.85, Math.min(9, 4.85 + hammerExcess(buffer) + 0.28 * accent))
    : 0
  const trimDb =
    pairDb + 0.032 * attackTrimDb + 0.01 * shadeDb - cost * bodyDb * (0.7 + 0.044 * bodyDb)
  return { frequency, bodyDb, shadeDb, attackTrimDb, trimDb }
}

// 同一只高架滤波器控制起音和音身，中途续播时只还原音身。
export function colorStrike(
  source: AudioNode,
  { frequency, bodyDb, shadeDb }: ReturnType<typeof pianoStrike>,
  start: number,
  resumed: boolean,
) {
  const shade = !resumed && shadeDb > 0.1
  if (bodyDb <= 0.1 && !shade) return source
  const shelf = source.context.createBiquadFilter()
  shelf.type = 'highshelf'
  shelf.frequency.value = frequency
  shelf.gain.value = bodyDb
  if (shade) {
    shelf.gain.setValueAtTime(bodyDb - shadeDb, start)
    shelf.gain.setValueAtTime(bodyDb - shadeDb, start + 0.019)
    shelf.gain.linearRampToValueAtTime(bodyDb, start + 0.058)
  }
  return source.connect(shelf)
}
