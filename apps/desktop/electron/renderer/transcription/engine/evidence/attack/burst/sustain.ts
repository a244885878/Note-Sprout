import { sampleRate, tick } from '../../../input.ts'
const samples = (ms: number) => Math.round((ms * sampleRate) / 1000)
const rate = (key: number) => (440 * 2 ** ((key - 69) / 12)) / sampleRate

// 以 WORLD 的 5 ms 实测音高累计相位，不把轻微滑音当成周期消失。
// 只能跟随当前键附近的变化。缺测和另一条声部仍按原候选核对。
function contour(world: Int32Array, first: number, last: number, key: number) {
  const phase = new Float64Array(last - first)
  const pitch = (k: number) => {
    const value = (world[k] ?? 0) / 100
    return rate(Math.abs(value - key) < 0.9 ? value : key)
  }
  let k = -1,
    left = 0,
    right = 0
  for (let i = 1; i < phase.length; i++) {
    const t = ((first + i - 0.5) * 200) / sampleRate
    if (t >= k + 1) {
      k = Math.floor(t)
      left = pitch(k)
      right = pitch(k + 1)
    }
    phase[i] = phase[i - 1]! + left + (right - left) * (t - k)
  }
  return phase
}

// 将每个采样与相隔整数周期的采样配对。高声区的高次谐波对
// 取整误差敏感，在两个相邻采样之间插值。只比较相位方向。
function agreement(pcm: Int16Array, first: number, phase: Float64Array, cycles: number) {
  const prefix = new Int16Array(phase.length + 1)
  let j = 1
  for (let i = 0; i < phase.length; i++) {
    const target = phase[i]! + cycles
    while (j < phase.length && phase[j]! < target) j++
    prefix[i + 1] = prefix[i]!
    if (j === phase.length) continue
    const fraction = (target - phase[j - 1]!) / (phase[j]! - phase[j - 1]!)
    const a = pcm[first + i]!,
      x = pcm[first + j - 1]!,
      b = x + fraction * (pcm[first + j]! - x)
    if (Math.abs(a) >= 12 && Math.abs(b) >= 12) prefix[i + 1] = prefix[i]! + (a * b > 0 ? 1 : -1)
  }
  return (a: number, b: number) => (prefix[b]! - prefix[a]!) / (b - a)
}

// 只在峰值附近寻找连续的 44 ms。相邻周期、两翼与相隔约 19 ms 的
// 周期都须吻合，以免把短时冲击和紧随的回声当成长音。
export function continues(pcm: Int16Array, i: number, key: number, world: Int32Array) {
  if (key < 32 || key > 94) return false
  const first = Math.max(0, samples((i - 4) * tick))
  const last = Math.min(pcm.length, samples((i + 5) * tick))
  const span = samples(44),
    side = samples(7)
  if (last - first < span) return false
  const phase = contour(world, first, last, key)
  const count = Math.round(samples(19) * rate(key))
  const near = agreement(pcm, first, phase, 1)
  const far = agreement(pcm, first, phase, count)
  let one = 0,
    many = 0
  for (let start = 0; start + span <= phase.length; start += samples(2)) {
    const end = phase[start + span - 1]!
    while (phase[one]! + 1 <= end) one++
    while (phase[many]! + count <= end) many++
    if (one - start < 2 * side || many <= start) continue
    if (near(start, start + side) < 0.76 || near(one - side, one) < 0.76) continue
    if (near(start, one) > 0.82 && far(start, many) > 0.67) return true
  }
  return false
}
