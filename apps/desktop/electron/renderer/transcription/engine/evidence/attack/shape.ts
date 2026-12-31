import { lowestKey, sampleRate } from '../../input.ts'
import { unit } from '../channel.ts'

// 不用绝对响度判断换字。比较多个延迟下差分的相对功率，描述各频带
// 所占的比例。两侧各取两窗，以各自的自然波动为参照。
const delays = [1, 2, 3, 5, 7, 11, 15, 21, 29, 41, 55, 71]
function shape(pcm: Int16Array, mid: number) {
  const radius = Math.round(0.014 * sampleRate)
  if (mid - radius < 71 || mid + radius > pcm.length) return
  return delays.map((lag) => {
    let power = 0,
      change = 0
    for (let j = mid - radius; j < mid + radius; j++) {
      const a = pcm[j]!,
        b = pcm[j - lag]!
      power += a * a + b * b
      change += (a - b) ** 2
    }
    return 10 * Math.log10((change + 0.001 * power + 1) / (power + 1))
  })
}

export function spectralChange(pcm: Int16Array, sample: number) {
  const near = Math.round(0.032 * sampleRate),
    far = Math.round(0.062 * sampleRate)
  const a = shape(pcm, sample - far),
    b = shape(pcm, sample - near)
  const c = shape(pcm, sample + near),
    d = shape(pcm, sample + far)
  if (!a || !b || !c || !d) return 0
  let variance = 0,
    contrast = 0
  for (let j = 0; j < delays.length; j++) {
    variance += ((a[j]! - b[j]!) ** 2 + (c[j]! - d[j]!) ** 2) / 2
    contrast += ((a[j]! + b[j]! - c[j]! - d[j]!) * 0.5) ** 2
  }
  const noise = Math.sqrt(variance / delays.length)
  const distance = Math.sqrt(contrast / delays.length)
  return unit((distance - 2 * noise - 0.3) / 0.9) * unit((1.2 - noise) / 0.68)
}

export type Continuity = { breaking: number; continuous: number }

// 谷心前后约 20 ms 内比较相邻整周期，消除两个窗之间的振幅比例。
// 中心突然失去周期，且其余时刻仍有周期，比全程无周期更像一次新起声。
export function cycles(pcm: Int16Array, sample: number, keyIndex: number): Continuity {
  const hz = 440 * 2 ** ((keyIndex + lowestKey - 69) / 12)
  const period = sampleRate / hz
  const width = Math.round(Math.max(1, Math.floor(100 / period)) * period)
  let worst = 1,
    sum = 0,
    phaseLoss = 0,
    n = 0
  for (let pos = sample - 450; pos <= sample + 450; pos += 33) {
    if (pos < width || pos + width > pcm.length) continue
    let a = 0,
      b = 0,
      v = 0,
      flipped = 0
    for (let j = pos; j < pos + width; j++) {
      const x = pcm[j - width]!,
        y = pcm[j]!
      a += x * x
      b += y * y
      v += x * y
      if (x * y < 0) flipped++
    }
    const score = v / Math.max(1, Math.sqrt(a * b))
    worst = Math.min(worst, score)
    phaseLoss = Math.max(phaseLoss, flipped / width)
    sum += score
    n++
  }
  const mean = sum / Math.max(n, 1)
  // 快速的响度起伏也会拉低整周期相关性，特别是周期较长的低声部。
  // 只有过零位置也变化时，才采信这种相位断开。谱形变化仍独立计入。
  const disrupted = unit((phaseLoss - 0.055) / 0.07)
  return {
    breaking: disrupted * unit((0.9 - worst) / 0.46) * unit((mean - 0.4) / 0.24),
    continuous: unit((worst - 0.62) / 0.25) * unit((mean - 0.77) / 0.14),
  }
}
