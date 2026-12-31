// 只取需要的频率。加窗后按实际长度归一，短尾不补一个假起音。
export function spectrum(source: Float32Array, from: number, ms: number) {
  const start = Math.round(from * 8)
  const count = Math.round(ms * 8)
  const block = new Float32Array(count)
  for (let i = 0; i < count; i++)
    block[i] = (source[start + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / count))
  return (hz: number) => {
    const k = 2 * Math.cos((2 * Math.PI * hz) / 8000)
    let a = 0,
      b = 0
    for (let j = 0; j < count; j++) {
      const v = block[j]! + k * a - b
      b = a
      a = v
    }
    return (4 * Math.sqrt(Math.max(0, a * a + b * b - k * a * b))) / count
  }
}
export function drumBands(source: Float32Array, at: number) {
  const amp = spectrum(source, at - 10, 75)
  function energy(low: number, high: number) {
    // 75 ms 窗的每个频点都要覆盖，稀疏抽样会漏掉采样点之间的窄带弱音。
    const step = 1000 / 75
    let sum = 0
    for (let hz = Math.ceil(low / step) * step; hz < high; hz += step) sum += amp(hz) ** 2 * step
    return Math.sqrt(sum / 40)
  }
  return [energy(35, 145), energy(145, 465), energy(465, 1700), energy(1700, 3850)] as const
}

// 持续的和声里，右手换音可以和前一个音一样响。看局部各频带的新能量，
// 分清键头和延音。只移动已经选中的手弹音，不给持续和弦加落键。
export function attackTime(signal: Float32Array, at: number, step: number) {
  const distance = Math.min(8, Math.floor(step * 0.035)) * 10
  let start = at,
    peak = 0,
    avg = 0,
    count = 0
  let last: Float32Array | undefined
  for (let dt = -distance - 10; dt <= distance; dt += 10) {
    const t = at + dt
    const amp = spectrum(signal, t - 15, 40)
    const current = Float32Array.from({ length: 76 }, (_, k) => amp((k + 4) * 25))
    if (last) {
      let rise = 0
      for (let k = 0; k < current.length; k++) {
        const gain = current[k]! - last[k]!
        if (gain > 0) rise += gain ** 0.8
      }
      avg += rise
      count++
      const score = rise * (1 - (0.22 * Math.abs(dt)) / distance)
      if (score > peak) {
        start = t
        peak = score
      }
    }
    last = current
  }
  return peak > Math.max(0.08, (1.3 * avg) / count) ? Math.round(start) : at
}
