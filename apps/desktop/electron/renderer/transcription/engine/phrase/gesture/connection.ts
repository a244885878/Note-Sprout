import type { Evidence } from '../../evidence/blend.ts'
import { frequency } from './frames.ts'

// 连唱的能量可以一直很高。先检查前一音是否唱稳，
// 再看经过最多 40 ms 的转接后是否确实离开那个音级。
export function precededByJump(e: Evidence, at: number) {
  const y = frequency(e.vocal, at)
  if (!y || at < 10) return false
  let stable = 0,
    mass = 0
  for (let j = at - 10; j < at - 3; j++) {
    const x = frequency(e.vocal, j)
    if (!x || e.vocal.points[j]!.singing < 0.58) continue
    stable++
    mass += x
  }
  if (stable < 5 || Math.abs(mass / stable - y) < 1.6) return false
  const center = mass / stable
  for (let j = at - 10; j < at - 3; j++) {
    const x = frequency(e.vocal, j)
    if (x && Math.abs(x - center) > 0.4) return false
  }
  return true
}

// 两个显著峰之间必须先降下去，避免把同一次测量覆盖的两帧当作换字。
// 即便缺失强收声标记，也不允许回弯跨过第二个独立起音。
export function singleEdge(e: Evidence, at: number) {
  let found = false,
    low = 1
  for (let i = Math.max(0, at - 5); i <= at + 8; i++) {
    const q = e.vocal.points[i]!
    low = Math.min(low, q.onset)
    if (q.onset < 0.6 || (!q.change && q.phone !== 2)) continue
    if (found && q.onset - low > 0.3) return false
    if (q.onset >= 0.65 && q.change && q.singing >= 0.58 && !q.quiet && Math.abs(i - at) <= 3)
      found = true
    low = q.onset
  }
  return found
}

// 对同一邻键连续 14 格的实测基频，比较中间和两端各 10 ms。
// 线性漂移会相互抵消。短音可以略有偏离，但平滑回弯在这里
// 往往仍保持向外凸起的形状，不能只凭接近某个键就算站稳。
export function holdsNeighbor(e: Evidence, at: number, span: number, key: number) {
  const raw = e.vocal.world
  let run = 0,
    previous = 0
  for (let i = 2 * at; i < 2 * (at + span); i++) {
    const y = raw[i] ?? 0
    const note = Math.round(y / 100)
    if (!note || note === key || Math.abs(y - 100 * note) > 28) {
      run = 0
      continue
    }
    run = previous === note ? run + 1 : 1
    previous = note
    if (run < 14) continue
    const left = raw[i - 13]! + raw[i - 12]!,
      right = raw[i - 1]! + y,
      center = raw[i - 7]! + raw[i - 6]!
    const direction = Math.sign(note - key)
    const curve = ((2 * center - left - right) * direction) / 4
    // 从键中心两边穿过时，颤动也可能形成弧形。若三段的平均音高
    // 已经到达或越过该键，仍优先保留短音。
    const bias = ((left + center + right) / 6 - 100 * note) * direction
    if (curve <= 6 || bias >= 0) return true
  }
  return false
}
