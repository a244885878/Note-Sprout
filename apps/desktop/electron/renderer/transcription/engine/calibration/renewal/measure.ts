import { tick, type Frames } from '../../input.ts'
import type { Boundary } from '../../evidence/boundary.ts'
import { phaseReader, phaseWidth, type Fourier } from './phase.ts'
import { errorReader, errorWidth, textureWidth } from './predict.ts'

const oldWidth = 6
export const waveWidth = phaseWidth + errorWidth
export const width = oldWidth + waveWidth

/** 训练、推理用相同的原速读数。每 10 ms 只输出变化强度，不保存声音切片。 */
export function measures(
  frames: Frames,
  length: number,
  fft: Fourier,
  signal?: AbortSignal,
  texture = false,
) {
  signal?.throwIfAborted()
  const phase = phaseReader(frames.pcm, fft)
  const error = errorReader(frames.pcm, texture)
  let i = 0
  const wave = new Float32Array(waveWidth + (texture ? textureWidth : 0))
  const features = new Float32Array(oldWidth + wave.length)
  return (at: number, edge: Boundary) => {
    if (!Number.isSafeInteger(at) || at < 0 || at < i - 1 || at >= length)
      throw new Error('波形测量须按帧前进')
    // 整句搜索按时序推进，同一时刻候选键可以共用这一帧的波形量。
    while (i <= at) {
      if (i % 64 === 0) signal?.throwIfAborted()
      phase(wave)
      error(wave, phaseWidth)
      i++
    }
    const s = frames.syllables
    const j = 3 * Math.min(s.length / 3 - 1, Math.round(((at + 0.5) * tick) / 20))
    features[0] = edge.repeat
    features[1] = edge.onset
    features[2] = Number(edge.detached)
    features[3] = s[j]!
    features[4] = s[j + 1]!
    features[5] = s[j + 2]!
    features.set(wave, oldWidth)
    return features
  }
}
