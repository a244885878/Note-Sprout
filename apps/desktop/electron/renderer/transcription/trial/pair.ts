import { analysisResource } from '../../../../src/transcribe/pipeline/resources'
import { inspect } from '../../import/review'
import { measureVoice } from '../analysis/measure'
import type { Evidence } from '../analysis/network'
import { sampleRate, type Frames, type Recording } from '../engine/input'

function frames(pcm: Int16Array, world: Int32Array, observed: Evidence): Frames {
  const { swift, polyphony, syllables, articulation, changes } = observed
  if (!polyphony || !articulation || !changes) throw new Error('主唱测量不完整')
  return { pcm, world, swift, polyphony, syllables, articulation, changes }
}

export async function measurePair(
  mix: Int16Array,
  vocal: Int16Array,
  signal: AbortSignal,
): Promise<Recording> {
  signal.throwIfAborted()
  if (!mix.length || mix.length !== vocal.length || mix.buffer === vocal.buffer)
    throw new Error('主唱声道不匹配')
  const base = analysisResource('.').href
  const scope = new AbortController()
  const cancel = () => scope.abort(signal.reason)
  signal.addEventListener('abort', cancel, { once: true })
  // 主进程的原生分析只有一个任务槽。串行提交 WORLD，避免两个请求相互取消。
  // 不依赖原谱的神经模型在两个独立 Worker 内并行，任何一项失败就终止其余任务。
  const contours = async () => {
    const a = await inspect('contour', mix, [], scope.signal)
    scope.signal.throwIfAborted()
    const b = await inspect('contour', vocal, [], scope.signal)
    return [a, b] as const
  }
  try {
    const [[a, b], raw, lead] = await Promise.all([
      contours(),
      measureVoice({ pcm: mix, base }, scope.signal),
      measureVoice({ pcm: vocal, base }, scope.signal),
    ])
    signal.throwIfAborted()
    return {
      mix: { kind: 'mix', rate: sampleRate, origin: 0, frames: frames(mix, a, raw) },
      vocal: { kind: 'vocal', rate: sampleRate, origin: 0, frames: frames(vocal, b, lead) },
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    scope.abort()
  }
}
