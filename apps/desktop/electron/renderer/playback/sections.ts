import type { Harmony } from '../../../src/library/score/arrangement'
import type { DemoTrack } from '../../../src/piano/demo/legato'

type Group = { start: number; end: number; chorus: boolean; first: number; count: number }
const unit = (value: number) => Math.max(0, Math.min(1, value))

// 只读取谱里明确标记的副歌。连续小节合并，演唱空白和标题变化都不触发重音。
export function shapeSections(
  track: DemoTrack,
  plan: Int32Array,
  harmony: Harmony[] | undefined,
  eighth: number,
) {
  if (!harmony?.length || eighth <= 0 || !Number.isFinite(eighth)) return
  const bar = 8 * eighth
  const groups: Group[] = []
  for (const [j, row] of harmony.entries()) {
    const last = groups.at(-1)
    if (last && last.chorus === row.chorus) last.end = (j + 1) * bar
    else groups.push({ start: j * bar, end: (j + 1) * bar, chorus: row.chorus, first: 0, count: 0 })
  }
  let index = 0
  const chorus = new Uint8Array(track.length)
  const gains = new Int16Array(track.length)
  let high = 0,
    low = 0,
    highCount = 0,
    lowCount = 0
  for (const g of groups) {
    g.first = index
    while (index < track.length && track[index]!.start < g.end - 1e-6) {
      const n = track[index]!
      if (g.chorus) {
        high += n.velocity
        highCount++
        chorus[index] = 1
      } else {
        low += n.velocity
        lowCount++
      }
      index++
      g.count++
    }
  }
  if (!highCount || !lowCount) return
  // 副歌在原谱里已经很强时减少附加力度。过短的段落也只保留较小变化。
  const scale = 1 - 0.64 * unit((high / highCount - low / lowCount - 3) / 17)
  const positions: number[] = []
  let center = 0
  for (const [j, g] of groups.entries()) {
    if (!g.count) continue
    const before = groups[j - 1],
      after = groups[j + 1]
    const weight = 0.25 + 0.75 * unit((g.end - g.start) / (4 * bar)) * unit(g.count / 6)
    const window = Math.min(bar, (g.end - g.start) / 2)
    if (j) {
      // 跨段处先听前五秒。长间奏后定位至第一声附近。
      const first = track[g.first]!.start
      positions.push(Math.max(0, Math.floor(Math.max(g.start - 5, first - 7))))
    }
    for (let k = g.first; k < g.first + g.count; k++) {
      const n = track[k]!
      const from = unit((n.start - g.start) / window)
      const to = unit((g.end - n.start) / window)
      const accent = plan[4 * k + 1] === 1
      const small = plan[4 * k + 1] === 2
      const chordPoint =
        1 - unit(Math.abs(n.start / (2 * eighth) - Math.round(n.start / (2 * eighth))) * 4)
      const position = (n.start - g.start) / (g.end - g.start)
      // 主段留出空间，接近副歌时逐渐抬起。副歌强调落拍与长音，弱经过音保留。
      const entry = before?.count ? from : 1
      const exit = after?.count ? to : 1
      const change = g.chorus
        ? (0.58 +
            0.22 * chordPoint +
            (accent ? 0.27 : 0) -
            (small ? 0.34 : 0) +
            0.12 * Math.sin(Math.PI * position)) *
          (0.65 + 0.35 * entry) *
          (0.48 + 0.52 * exit)
        : -0.5 +
          0.18 * chordPoint +
          (accent ? 0.18 : 0) -
          (small ? 0.12 : 0) +
          0.58 * (1 - exit) +
          0.42 * (1 - entry)
      const value = change * scale * weight
      gains[k] = Math.round(value * 100)
      center += gains[k]!
    }
  }
  // 音符平均增益居中，切换前后仍由试听器测量片段响度。
  const mean = center / index
  for (let i = 0; i < index; i++)
    gains[i] = Math.max(-105, Math.min(115, Math.round(gains[i]! - mean)))
  return { gains, chorus, positions }
}
