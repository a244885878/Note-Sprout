import type { Expression } from '../library/expression'

// 同键连唱时，比较收尾 40 ms 和前面 60 ms 的相对响度。轻声唱稳也能
// 连起来。中间明显收声、只在最后一帧重新变响时给下一字留出抬指时间。
export function pianoLink(current: Expression, next: Expression, repeat: boolean) {
  const { levels, step } = current
  const end = levels.length
  const tail = levels[end - 1] ?? 0
  const entry = next.levels[0] ?? 0
  const near = Math.round(0.04 / step)
  const span = Math.round(0.1 / step)
  const unit = (value: number) => Math.min(1, Math.max(0, value))
  if (!repeat || !current.brightness || near < 2 || end < span)
    return unit((Math.min(tail, entry) - 0.16) / 0.66)

  let low = 1.2
  let high = 0.16
  for (let i = end - near; i < end; i++) low = Math.min(low, levels[i]!)
  for (let i = end - span; i < end - near; i++) high = Math.max(high, levels[i]!)
  return unit((tail - 0.1) / 0.16) * unit((entry - 0.15) / 0.47) * unit((low / high - 0.14) / 0.56)
}

// 一个字只定一次触键。取字头和元音前 140 ms 的亮度，以能量加权，
// 避免清辅音或漏进来的镲声把整颗音弹得发硬。不同精度的谱取相同时间窗。
export function vocalTouch(curve: Expression, velocity: number, entry: number, presence: number) {
  const { brightness, levels, step, backingDb } = curve
  if (!brightness?.length) return
  let energy = 0,
    color = 0
  for (let i = 0; i < brightness.length && i * step < 0.14; i++) {
    const weight = levels[i]! ** 2
    energy += weight
    color += weight * brightness[i]!
  }
  if (!energy) return
  const light = color / (100 * energy)
  // 伴奏稀疏时收住连续敲键的高次泛音，乐队变响时让琴声更清晰。
  const density = Math.min(1, Math.max(0, ((backingDb ?? -27) + 30) / 8))
  const cutoff =
    1130 +
    1320 * (velocity / 110) ** 2 * (1 - 0.31 * entry) +
    2360 * (light - 0.35) +
    72 * presence +
    640 * density ** 1.4
  // 滤掉高音的同时补偿音身，保留原来的轻重对比。
  return { cutoff, gainDb: 1.2, rise: 0.002 * entry }
}

// 找到末尾真正的收声，不随颤音逐帧改钢琴音量。持续按键仍由手指释放。
export function pianoEnding(curve: Expression) {
  const { levels, step } = curve
  const size = Math.round(0.075 / step)
  const end = levels.length * step
  if (size < 2 || end < 0.18 || levels.length < 2 * size) return
  function energy(until: number) {
    let total = 0
    for (let i = until - size; i < until; i++) total += levels[i]! ** 2
    return total
  }
  // 最后两个窗可能都落在呼吸里。向前找到最后清晰的元音，保留琴弦自然
  // 衰减的时间。只在持续收声时提前放轻，中途的低谷和重新开口都略过。
  let last = levels.length
  while (last > 0 && levels[last - 1]! < 0.59) last--
  const tail = (levels.length - last) * step
  const final = energy(levels.length)
  if (tail >= 0.1 && last >= size && energy(last) > 0.5 * size) {
    const ratio = Math.sqrt(final / energy(last))
    if (ratio < 0.58) {
      const from = Math.max(0.095, last * step - 0.032)
      const gain = 1 - 0.58 * (1 - ratio) * Math.min(1, tail / 0.18)
      return { from, end: Math.min(end, from + 0.256), gain }
    }
  }
  const ratio = Math.sqrt(final / Math.max(0.01, energy(levels.length - size)))
  if (ratio >= 0.72) return
  return { from: Math.max(0.095, end - 0.135), end, gain: 1 - (0.72 - ratio) * 0.8 }
}
