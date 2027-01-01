import { width } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/measure.ts'
import { textureWidth } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/predict.ts'

// 每次只接收一份录音。组首只用于训练内的整份留出，原模型仍收到未扩展的行。
export function split(values: Float32Array) {
  const prior = 1 + width
  const size = prior + textureWidth
  if (!values.length || values.length % size) throw new Error('帧内测量行不完整')
  const count = values.length / size
  const narrow = new Float32Array(count * prior)
  const grouped = new Float32Array(count * (size + 1))
  grouped[0] = 1
  for (let i = 0; i < count; i++) {
    const row = values.subarray(i * size, (i + 1) * size)
    narrow.set(row.subarray(0, prior), i * prior)
    grouped.set(row, i * (size + 1) + 1)
  }
  return { renewal: Buffer.from(narrow.buffer), texture: Buffer.from(grouped.buffer) }
}
