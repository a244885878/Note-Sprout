import { keys, lowestKey, sampleRate, tick, type Channel } from '../input.ts'

export const unit = (n: number) => Math.max(0, Math.min(1, n))

export type Point = {
  level: number
  quiet: boolean
  loud: number
  /** 有足够基频和发声证据时供定谱使用的强度。力度和实际响度仍取原测量。 */
  presence: number
  singing: number
  onset: number
  release: number
  phone: number
  change: boolean
  /** 连续基频和可信度。无可靠的基频时，键位分布仍可保留多个候选。 */
  fundamental: number
  confidence: number
  pitch: Float32Array
  attack: Uint8Array
  best: number
  support: number
}

export type Lane = { points: Point[]; reference: number; pcm: Int16Array; world: Int32Array }

function levels(pcm: Int16Array, steps: number) {
  const out = new Float32Array(steps)
  // 20 ms 居中窗。换气判据随本次录音的电平变化，静音不能自归一化成强音。
  for (let i = 0; i < steps; i++) {
    const at = Math.round(((i + 0.5) * tick * sampleRate) / 1000)
    const left = Math.max(0, at - 220),
      right = Math.min(pcm.length, at + 221)
    let power = 0
    for (let j = left; j < right; j++) power += pcm[j]! ** 2
    out[i] = 10 * Math.log10(1e-10 + power / ((right - left) * 32768 ** 2))
  }
  return out
}

// 判定短闭合时在样本上移动 12 ms 的积分窗，步长 2 ms，再把中点映射
// 回 10 ms 时钟。这样即便静音恰好跨帧也能发现，单个过零不会被当作换气。
function hush(pcm: Int16Array, steps: number, reference: number) {
  const below = new Uint8Array(steps)
  const threshold = 32768 ** 2 * 10 ** (Math.min(-58, reference - 35) / 10)
  const radius = Math.round(sampleRate * 0.006)
  let left = 0,
    right = 0,
    sum = 0
  for (let ms = 1; ms < steps * tick; ms += 2) {
    const mid = Math.round((ms * sampleRate) / 1000)
    if (mid >= pcm.length) break
    while (right < Math.min(mid + radius, pcm.length)) sum += pcm[right++]! ** 2
    while (left < Math.max(0, mid - radius)) sum -= pcm[left++]! ** 2
    if (sum < threshold * (right - left)) below[Math.floor(ms / tick)] = 1
  }
  return below
}

export function spread(row: Float32Array, midi: number, gain: number) {
  if (!gain || !midi) return
  const k = midi - lowestKey
  for (let i = Math.max(0, Math.ceil(k - 2)); i <= Math.min(keys - 1, k + 2); i++) {
    row[i] = row[i]! + gain * Math.exp(-1.52 * (i - k) ** 2)
  }
}

// 两路完全独立建立固定时钟的逐键候选，在这里不做切音或量化。
// 基频证据与复音峰在同一条录音上高度相关，只分配一个归一化权重。
export function observe(channel: Channel, steps: number, signal?: AbortSignal): Lane {
  const { pcm, world, swift, polyphony, syllables, changes, articulation } = channel.frames
  const db = levels(pcm, steps)
  const reference = Math.max(-44, db.slice().sort()[Math.floor(0.9 * steps)]!)
  const floor = hush(pcm, steps, reference)
  const matrix = new Float32Array(steps * keys)
  const points: Point[] = []
  const offset = polyphony.length / 2
  for (let i = 0; i < steps; i++) {
    if (i % 512 === 0) signal?.throwIfAborted()
    const time = (i + 0.5) * tick
    const level = db[i]!
    const loud = unit((level - reference + 32) / 17)
    const vowel = Math.min(syllables.length / 3 - 1, Math.round(time / 20))
    const h = Math.min(swift.length / 2 - 1, Math.round(time / 16)) * 2
    const hzKey = swift[h]!,
      clarity = unit((swift[h + 1]! - 0.3) / 0.53)
    const alternate = (world[Math.round(time / 5)] ?? 0) * 0.01
    const w = alternate ? 0.3 : 0,
      s = hzKey ? 0.52 * clarity : 0
    const fundamental = s > 0.23 ? hzKey : alternate
    const confidence = unit(clarity * (hzKey ? 1 : 0) + 0.64 * Number(!!alternate) * (1 - clarity))
    const pitch = matrix.subarray(i * keys, (i + 1) * keys)
    const from = Math.min(offset / keys - 1, Math.round((time * sampleRate) / (256 * 1000))) * keys
    const attack = polyphony.subarray(offset + from, offset + from + keys)
    let peak = 0
    for (let j = 0; j < keys; j++) peak = Math.max(peak, polyphony[from + j]! / 255)
    const weight = 0.36 * unit((peak - 0.1) / 0.46)
    spread(pitch, hzKey, s)
    spread(pitch, alternate, w)
    let best = 0,
      support = 0
    for (let j = 0; j < keys; j++) {
      const held = unit((polyphony[from + j]! / 255 - 0.08) / 0.57)
      const value = (pitch[j]! + weight * held) / Math.max(0.66, s + w + weight)
      pitch[j] = value
      if (value > support) {
        support = value
        best = j + lowestKey
      }
    }
    const singing = syllables[vowel * 3 + 2]!
    // 只在主声的音高和发声都可靠时提高轻音的定谱权重。
    const relative = unit((level - reference + 35) / 13) * unit((level + 62) / 10)
    const reliable =
      unit((support - 0.38) / 0.48) * unit((confidence - 0.5) / 0.4) * unit((singing - 0.35) / 0.45)
    const presence =
      channel.kind === 'vocal' ? loud + Math.max(0, relative - loud) * reliable : loud
    points.push({
      level,
      quiet: !!floor[i],
      loud,
      presence,
      confidence,
      fundamental,
      pitch,
      attack,
      best,
      support,
      onset: syllables[vowel * 3]!,
      release: syllables[vowel * 3 + 1]!,
      singing,
      phone: articulation[vowel]!,
      change: !!changes[vowel],
    })
  }
  return { points, reference, pcm, world }
}
