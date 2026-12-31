import type { Direct } from './focus.ts'
export type Measurements = {
  direct?: Direct
  pcm: Int16Array
  /** WORLD 的音分值，5 ms 一帧，0 表示未检出。 */
  world: Int32Array
  /** SwiftF0 的 MIDI 浮点值和置信度，16 ms 一帧。 */
  swift: Float32Array
  /** 音素模型的起声、收声和持续发声概率，20 ms 一帧。 */
  syllables: Float32Array
  /** 跨过起声时谱包络的变化，每个 20 ms 帧只有一个标记。 */
  changes?: Uint8Array
}

export const frame = (ms: number) => Math.max(0, Math.round(ms / 5))

const validPitch = (v: number, i: number) => v >= 0 && v <= (i % 2 ? 1 : 128)

export function measure({ pcm, world, swift, syllables, direct, changes }: Measurements) {
  const duration = Math.ceil((pcm.length * 1000) / 22050)
  const size = Math.ceil((pcm.length * 200) / 22050)
  const samples = Math.floor((pcm.length * 16000) / 22050)
  if (
    !size ||
    duration > 360000 ||
    world.length !== size ||
    swift.length !== 2 * Math.floor(samples / 256) ||
    syllables.length !== 3 * (1 + Math.floor(samples / 320)) ||
    (changes && (changes.length !== syllables.length / 3 || !changes.every((v) => v <= 1))) ||
    !world.every((v) => v >= 0 && v <= 10800) ||
    !swift.every(validPitch) ||
    (direct &&
      (direct.swift.length !== swift.length ||
        direct.energy.length !== size * 3 ||
        !direct.swift.every(validPitch) ||
        !direct.energy.every((v) => Number.isFinite(v) && v >= 0))) ||
    !syllables.every((v) => v >= 0 && v <= 1)
  )
    throw new Error('人声测量不完整')

  // 短窗均方电平独立于音高。无声、擦音和八度冲突均不能单独产生新音符。
  const level = new Float32Array(size)
  const pitch = new Float32Array(size)
  const confidence = new Float32Array(size)
  let left = 0,
    right = 0,
    energy = 0
  const edge = (ms: number) => Math.max(0, Math.min(pcm.length, Math.round(ms * 22.05)))
  for (let i = 0; i < size; i++) {
    const t = i * 5
    const start = edge(t - 12.5),
      end = edge(t + 12.5)
    while (right < end) energy += pcm[right++]! ** 2
    while (left < start) energy -= pcm[left++]! ** 2
    level[i] = 10 * Math.log10(1e-10 + energy / ((right - left) * 32768 ** 2))
  }
  const typical = level.slice().sort()[Math.floor(size * 0.85)]!
  const floor = Math.max(-59, Math.min(-39, typical - 26))
  let voiced = 0
  for (let i = 0; i < size; i++) {
    const k = Math.min(swift.length - 2, 2 * Math.round((i * 5) / 16))
    const f = swift[k] ?? 0,
      p = swift[k + 1] ?? 0
    const d = world[i]! / 100
    if (level[i]! < floor || f < 30 || f > 92 || p < 0.34) continue
    if (d && Math.abs(d - f) < 0.68) {
      pitch[i] = d * 0.6 + f * 0.4
      confidence[i] = p
      if (p > 0.6) voiced++
    } else if (p > 0.64) {
      // 复调、叠唱或微弱的字尾。只作为既有音符的旁证。
      pitch[i] = f
      confidence[i] = 0.28
    }
  }
  if (voiced < 8 && !pitch.some(Boolean)) throw new Error('没有足够的清晰人声')
  function range(from: number, to: number) {
    let high = -100,
      low = 0
    for (let i = frame(from); i < Math.min(size, frame(to)); i++) {
      high = Math.max(high, level[i]!)
      low = Math.min(low, level[i]!)
    }
    return { high, low }
  }
  function peak(from: number, to: number, channel = 0) {
    let value = 0
    const end = Math.min(syllables.length / 3 - 1, Math.floor(to / 20))
    for (let j = Math.max(0, Math.ceil(from / 20)); j <= end; j++)
      value = Math.max(value, syllables[3 * j + channel]!)
    return value
  }
  function attack(time: number) {
    const on = peak(time - 50, time + 65)
    const off = peak(time - 115, time + 35, 1)
    const before = range(time - 125, time - 45).high
    const after = range(time + 10, time + 105).high
    const dip = Math.min(before, after) - range(time - 70, time + 20).low
    return { on, off, dip }
  }
  // 以中间稳定元音为主。快速掠过的半音、抖音和弱尾不应改变主键。
  function center(start: number, end: number, key = 0) {
    const a = frame(start),
      b = Math.min(size, frame(end))
    const high = range(start, end).high
    const bins: { value: number; weight: number }[] = []
    let total = 0,
      near = 0,
      clear = 0,
      weak = 0
    for (let i = a; i < b; i++) {
      const f = pitch[i]!,
        p = confidence[i]!
      if (p < 0.5) {
        if (p && Math.abs(f - key) < 0.75) weak += 5
        continue
      }
      clear += 5
      if (Math.abs(f - key) < 0.68) near += 5
      const speed = Math.abs((pitch[i + 2] ?? 0) - (pitch[i - 2] ?? 0))
      const support = Math.min(1, (i - a + 2) / 7, (b - i + 1) / 8)
      const weight =
        (p * support * Math.max(0.15, 1 - (high - level[i]!) / 18)) / (1 + Math.min(4, 1.8 * speed))
      bins.push({ value: f, weight })
      total += weight
    }
    bins.sort((a, b) => a.value - b.value)
    let median = 0,
      sum = 0
    for (const v of bins) {
      sum += v.weight
      if (sum >= total / 2) {
        median = v.value
        break
      }
    }
    let stable = 0,
      mass = 0
    for (const { value, weight } of bins)
      if (Math.abs(value - median) <= 0.48) {
        stable += 5
        mass += weight
      }
    return { median, stable, share: total ? mass / total : 0, near, weak, clear, high }
  }
  return {
    level,
    pitch,
    confidence,
    duration,
    floor,
    range,
    peak,
    center,
    attack,
    syllables,
    changes,
    voiced,
    direct,
    typical,
  }
}
export type Voice = ReturnType<typeof measure>
