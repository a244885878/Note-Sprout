// 两段相隔 lag 个采样的波形，比较同相程度与能量。静音不算周期。
export function periodicity(pcm: Int16Array, start: number, width: number, lag: number) {
  if (start < 0 || start + width + lag > pcm.length || lag <= 0) return 0
  let power = 0,
    pair = 0
  for (let i = start; i < start + width; i++) {
    const a = pcm[i]!,
      b = pcm[i + lag]!
    pair += a * b
    power += a * a + b * b
  }
  return power ? (2 * pair) / power : 0
}

// 只为有歧义的同键接缝检查原声。短窗用归一化互相关，同时要求
// 相邻周期与约 20 ms 前的周期都相似。声门闭合或夹杂辅音时，
// 即使两个基频模型都把前后帧连成了同一个音，也不能撤销再次落键。
export function continuousTone(pcm: Int16Array, time: number, key: number) {
  const hz = 440 * 2 ** ((key - 69) / 12)
  const period = 22050 / hz
  const size = Math.round(Math.max(period, 155))
  function compare(mid: number, cycles: number, tolerance: number) {
    const from = Math.round(mid + (cycles * period - size) / 2)
    const low = Math.round((cycles - tolerance) * period)
    const high = Math.round((cycles + tolerance) * period)
    if (from < high || from + size > pcm.length) return 0
    let best = 0
    for (let lag = low; lag <= high; lag++)
      best = Math.max(best, periodicity(pcm, from - lag, size, lag))
    return best
  }
  const cycles = Math.max(2, Math.round(0.021 * hz))
  let sum = 0,
    count = 0
  for (let t = time - 40; t <= time + 45; t += 5) {
    const mid = Math.round(t * 22.05)
    if (compare(mid, 1, 0.07) < 0.82) return false
    const score = compare(mid, cycles, 0.25)
    if (score < 0.65) return false
    sum += score
    count++
  }
  return sum >= 0.82 * count
}
