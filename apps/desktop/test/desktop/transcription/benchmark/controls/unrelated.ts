import type { Lane } from '../../../../../electron/renderer/transcription/engine/evidence/channel.ts'
import type { Matches } from '../../../../../electron/renderer/transcription/engine/phrase/similarity.ts'

// 在生成逐帧收益和转换证据之前同时关掉远处相似乐句。
export function similarity({ vocal }: { vocal: Lane }): Matches {
  const size = vocal.points.length
  return { target: new Int32Array(size).fill(-1), weight: new Float32Array(size) }
}
