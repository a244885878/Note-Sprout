import type { Lane } from '../../evidence/channel.ts'

// 滑入与回弯使用同一时钟和最长跨度。解码器到达最长跨度后才合并路径。
export const reach = 21
export const nucleus = 14

// 按 10 ms 帧中点读取 5 ms 的实测基频。没有第二个读数时沿用
// 当前可靠的基频，两者明显冲突时不推断运动方向。
export function frequency(vocal: Lane, i: number) {
  const q = vocal.points[i]
  if (!q || q.quiet || !q.fundamental || q.confidence < 0.52 || q.presence < 0.47) return 0
  const world = (vocal.world[2 * i + 1] ?? 0) * 0.01
  if (!world) return q.fundamental
  if (Math.abs(world - q.fundamental) > 0.75) return 0
  return 0.75 * world + 0.25 * q.fundamental
}
