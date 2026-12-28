// 所有对照轨使用 48 kHz、左右交错的浮点 PCM。系数来自 ITU-R BS.1770-5 附件 1。
export const rate = 48000
const hop = rate / 10
const threshold = 10 ** ((-70 + 0.691) / 10)

function average(blocks: number[], floor: number) {
  let count = 0,
    sum = 0
  for (const energy of blocks)
    if (energy > floor) {
      count++
      sum += energy
    }
  return count ? sum / count : 0
}

export const blockFrames = rate * 2
export const activityFrames = rate / 100
export type Scan = { level: number; peak: number; activity: Uint8Array }

// 两个二阶滤波器串联，状态跨越相邻的渲染块。每 100 毫秒记一个能量，
// 每 10 毫秒记一个峰值供定位和试听计数，保留的统计量与 PCM 缓冲独立。
export function meter(frames: number) {
  const steps = new Float64Array(Math.floor(frames / hop))
  const activity = new Uint8Array(Math.ceil(frames / activityFrames))
  const histories = Array.from({ length: 2 }, () => ({ a: 0, b: 0, c: 0, d: 0, power: 0 }))
  let position = 0,
    peak = 0
  function append(pcm: Float32Array) {
    const n = pcm.length / 2
    if (!Number.isInteger(n) || position + n > frames) throw new Error('音量测量长度有误')
    for (let channel = 0; channel < 2; channel++) {
      let { a, b, c, d, power } = histories[channel]!
      let p = channel
      let sample = position
      while (sample < position + n) {
        const i = Math.floor(sample / activityFrames)
        const stop = Math.min(position + n, (i + 1) * activityFrames)
        let top = 0
        for (; sample < stop; sample++, p += 2) {
          const x = pcm[p]!
          top = Math.max(top, Math.abs(x))
          const y = 1.53512485958697 * x + a
          a = -2.69169618940638 * x + 1.69065929318241 * y + b
          b = 1.19839281085285 * x - 0.73248077421585 * y
          const z = y + c
          c = -2 * y + 1.99004745483398 * z + d
          d = y - 0.99007225036621 * z
          power += z * z
        }
        if (sample % hop === 0) {
          steps[sample / hop - 1]! += power / (4 * hop)
          power = 0
        }
        peak = Math.max(peak, top)
        if (top > 0.00001) activity[i] = Math.max(activity[i]!, Math.min(255, Math.ceil(top * 255)))
      }
      histories[channel] = { a, b, c, d, power }
    }
    position += n
  }
  function finish(): Scan {
    if (position !== frames || !Number.isFinite(peak)) throw new Error('音量测量不完整')
    const power: number[] = []
    for (let i = 3; i < steps.length; i++)
      power.push(steps[i - 3]! + steps[i - 2]! + steps[i - 1]! + steps[i]!)
    const level =
      -0.691 + 10 * Math.log10(average(power, Math.max(threshold, average(power, threshold) / 10)))
    return { level, peak, activity }
  }
  return { append, finish }
}
