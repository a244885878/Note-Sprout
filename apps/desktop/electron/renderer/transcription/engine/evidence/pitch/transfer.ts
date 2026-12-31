import { lowestKey } from '../../input.ts'
import type { Evidence } from '../blend.ts'
import { unit } from '../channel.ts'
import { localPitch } from './local.ts'

const width = 4
export type Transfer = {
  from: number
  to: number
  left: number
  right: number
  strength: number
}

// 两键相隔较远时，多周期延迟可能碰巧对齐原音的其他整数周期。
// 须先通过相邻周期检查。多周期结果与其一致时再用来细化音高。
function pitch(pcm: Int16Array, i: number, key: number) {
  const direct = localPitch(pcm, i, key, true)
  if (!direct) return 0
  const longer = localPitch(pcm, i, key)
  return longer && Math.abs(longer - direct) < 0.28 ? longer : direct
}

// 跳变两侧各留一格过渡，再比较各自 40 ms 内实际唱稳的音高。
// 至少三格须有局部周期，不能把跨过的频率或单独的复音峰当作落点。
function plateau(e: Evidence, at: number, direction: 1 | -1, key: number) {
  let count = 0,
    power = 0,
    sum = 0,
    weight = 0,
    singing = 0,
    source = 0
  for (let j = 1; j <= width; j++) {
    const i = at + direction * j
    const p = e.vocal.points[i]!
    if (p.quiet || p.presence < 0.4 || p.singing < 0.14) return
    const score = p.pitch[key - lowestKey]!
    weight += score
    singing += p.singing
    source += e.mix.points[i]!.pitch[key - lowestKey]!
    if (score < 0.39 || p.confidence < 0.48) continue
    const f = pitch(e.vocal.pcm, i, key)
    if (!f || Math.abs(f - key) > 0.45) continue
    count++
    sum += f - key
    power += (f - key) ** 2
  }
  if (count < width - 1 || singing < width * 0.46 || weight < width * 0.46) return
  const center = sum / count,
    deviation = Math.sqrt(Math.max(0, power / count - center ** 2))
  if (deviation > 0.2 || Math.abs(center) > 0.39) return
  const strength = unit((0.25 - deviation) / 0.14) * unit((weight / width - 0.35) / 0.25)
  return { center: key + center, strength, source: source / width }
}

// 一次很快的转换在 20 ms 内就应从左侧平台到达右侧平台。
// 只有边界缺周期时才看更远的一格，且两端必须更接近平台中心。
function abrupt(e: Evidence, i: number, from: number, to: number, left: number, right: number) {
  const { pcm, points } = e.vocal
  function crosses(l: number, r: number, offset: number, ratio: number) {
    const a = pitch(pcm, l, from),
      b = pitch(pcm, r, to)
    return (
      a &&
      b &&
      Math.abs(a - left) < offset &&
      Math.abs(b - right) < offset &&
      Math.abs(a - b) > ratio * Math.abs(left - right)
    )
  }
  if (crosses(i - 2, i, 0.32, 0.73) || crosses(i - 1, i + 1, 0.32, 0.73)) return true
  const a = points[i - 1]!.best,
    b = points[i]!.best
  if (a && b && localPitch(pcm, i - 1, a) && localPitch(pcm, i, b)) return false
  return crosses(i - 2, i + 1, 0.22, 0.86)
}

export function transfer(e: Evidence, i: number): Transfer | undefined {
  const q = e.vocal.points
  if (i < width + 1 || i + width >= q.length) return
  const from = q[i - width]!.best,
    to = q[i + width - 1]!.best
  const jump = Math.abs(from - to)
  if (!from || !to || jump < 2 || jump > 7) return
  for (let j = i - 1; j <= i; j++) {
    const p = q[j]!
    if (p.quiet || p.presence < 0.5 || p.singing < 0.28) return
  }
  // 基频跟踪持续停留在两个平台之间时，仍按滑音参与竞争。
  // 单独一次波形突变可能来自辅音或混入的其他声部。
  let crossing = 0
  for (let j = i - width - 1; j <= i + width; j++) {
    const p = q[j]!
    const position = (p.fundamental - from) / (to - from)
    if (p.confidence > 0.5 && position > 0.23 && position < 0.77 && ++crossing >= 4) return
  }
  // 同一处连续出现两个声部的竞争时，和声进出也会改变最强周期。
  // 此时保留通常的换音代价，由原有的同时发声证据裁决。
  let competing = 0
  for (let t = Math.max(0, i - 12); t < Math.min(i + 12, q.length); t++) {
    if (e.supported[t] && ++competing >= 3) return
  }
  const x = plateau(e, i - 1, -1, from)
  if (!x) return
  const y = plateau(e, i, 1, to)
  if (!y || Math.abs(y.center - x.center) < 1.45 || Math.max(x.source, y.source) < 0.24) return
  const strength = Math.min(x.strength, y.strength)
  if (strength < 0.5 || !abrupt(e, i, from, to, x.center, y.center)) return
  return { from, to, left: i - width - 1, right: i + width + 1, strength }
}
