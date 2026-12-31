import { analysisRate } from '../pitch/pitch'

// 鼓点包络的相位一致性。按整首估计固定速度，兼顾正拍和细分拍。
export function pulse(samples: Float32Array) {
  const hop = analysisRate / 100
  const flux = new Float32Array(Math.floor(samples.length / hop))
  let last = 0
  for (let i = 0; i < flux.length; i++) {
    let sum = 0
    for (let j = i * hop; j < (i + 1) * hop; j++) sum += samples[j]! ** 2
    const level = Math.log(sum / hop + 0.00003)
    flux[i] = Math.max(0, level - last)
    last = level
  }
  function magnitude(bpm: number) {
    const angle = (Math.PI * bpm) / 3000
    const c = Math.cos(angle),
      s = Math.sin(angle)
    let x = 1,
      y = 0,
      re = 0,
      im = 0
    for (const value of flux) {
      re += x * value
      im += y * value
      const next = x * c - y * s
      y = x * s + y * c
      x = next
    }
    return Math.hypot(re, im)
  }
  let best = 0,
    tempo = 0
  for (let bpm = 60; bpm <= 180; bpm++) {
    const strength = 0.65 * magnitude(bpm) + magnitude(2 * bpm) + 0.32 * magnitude(4 * bpm)
    if (strength > best) {
      best = strength
      tempo = bpm
    }
  }
  return tempo
}
