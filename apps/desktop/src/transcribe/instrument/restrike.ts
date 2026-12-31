import { analysisRate } from '../pitch/pitch'

// 24 ms 的汉宁窗，每 8 ms 移动一次。只检查多音检测已找到的同键起音峰。
const stride = 64
const width = 3 * stride
const taper = Float32Array.from(
  { length: width },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (width - 1)),
)

// 同一根弦再次被击响时，余音有时会抵消新音，响度反而下降。
// 跟踪基音和前两个泛音的振幅与相位，检查此处是否真的重新起振。
export function restruck(pcm: Float32Array, at: number, midi: number) {
  const hz = 440 * 2 ** ((midi - 69) / 12)
  const first = at - 9 * stride - width / 2
  const frames = 20
  if (hz < 70 || first < 0 || first + (frames - 1) * stride + width > pcm.length) return false
  const energy = new Float64Array(frames)
  const change = new Float64Array(frames - 2)
  let before = 0,
    after = 0,
    distance = 0
  for (let partial = 1; partial <= 3 && hz * partial < analysisRate / 2; partial++) {
    const omega = (2 * Math.PI * hz * partial) / analysisRate
    const cos = Math.cos(omega)
    const sin = Math.sin(omega)
    let prevX = 0,
      prevY = 0,
      x = 0,
      y = 0
    let leftX = 0,
      leftY = 0,
      rightX = 0,
      rightY = 0
    for (let i = 0; i < frames; i++) {
      const start = first + i * stride
      let a = 0,
        b = 0
      for (let j = 0; j < width; j++) {
        const sample = pcm[start + j]! * taper[j]! + 2 * cos * a - b
        b = a
        a = sample
      }
      // 将 Goertzel 结果转回同一时间原点，扣掉弦本身在 16 ms 内应转过的相位。
      const angle = omega * (start - at)
      const re = a - b * cos
      const im = b * sin
      const real = re * Math.cos(angle) + im * Math.sin(angle)
      const imag = im * Math.cos(angle) - re * Math.sin(angle)
      if (i < 5) {
        leftX += real
        leftY += imag
      } else if (i >= 14 && i < 19) {
        rightX += real
        rightY += imag
      }
      energy[i]! += real * real + imag * imag
      if (i >= 2) change[i - 2]! += (real - prevX) ** 2 + (imag - prevY) ** 2
      prevX = x
      prevY = y
      x = real
      y = imag
    }
    before += leftX ** 2 + leftY ** 2
    after += rightX ** 2 + rightY ** 2
    distance += (rightX - leftX) ** 2 + (rightY - leftY) ** 2
  }

  // 伴奏瞬态也会引起短暂跳变。比较起音前后各 40 ms 的振动，
  // 如果干扰过去后仍沿原相位延续，就让长音继续。
  if (Math.sqrt(distance) < 0.25 * (Math.sqrt(before) + Math.sqrt(after))) return false

  // 第 8 个下标对应候选时刻。窗口内最强变化应靠近起音，
  // 且明显超过附近的自然衰减、轻微失谐及持续抖动。
  let peak = 5
  for (let i = 0; i < change.length; i++) {
    const scale = Math.sqrt(energy[i]!) + Math.sqrt(energy[i + 2]!)
    change[i] = Math.sqrt(change[i]!) / Math.max(0.002, scale)
    if (i >= 5 && i <= 13 && change[i]! > change[peak]!) peak = i
  }
  if (peak > 11) return false
  let background = 0,
    count = 0
  for (let i = peak - 6; i <= peak + 6; i++) {
    if (i < 0 || i >= change.length || Math.abs(i - peak) < 3) continue
    count++
    background += change[i]!
  }
  const floor = background / count
  return change[peak]! > Math.max(floor + 0.09, 1.9 * floor)
}
