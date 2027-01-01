import { keys, type Recording } from '../input.ts'
import { layout, observations, type Sources } from './observations.ts'
import { search } from './viterbi.ts'

export type Model = { version: 1; sources: Sources; weights: number[] }

// 模型显式传入。发行包不捆绑权重，缺测时不能静默切换到其他版本。
export function readModel(data: unknown): Model {
  if (!data || typeof data !== 'object') throw new Error('缺少整句模型')
  const { version, sources, weights } = data as Partial<Model>
  if (version !== 1 || !sources) throw new Error('整句模型版本不符')
  const { common, perKey } = layout(sources)
  if (
    !Array.isArray(weights) ||
    weights.length !== (common + perKey) * 3 + 2 ||
    !Array.from(weights).every((w) => Number.isFinite(w) && Math.abs(w) <= Number.MAX_SAFE_INTEGER)
  )
    throw new Error('整句模型参数无效')
  return { version, sources, weights: [...weights] }
}

export function potentials(
  input: Recording,
  model: Model,
  begin: (frames: number, duration: number) => (frame: Float64Array) => void,
  signal?: AbortSignal,
) {
  const w = Float64Array.from(model.weights)
  const { common, perKey } = layout(model.sources)
  const values = new Float64Array(3 * keys)
  observations(
    input,
    model.sources,
    (frames, duration) => {
      const add = begin(frames, duration)
      return (_, shared, byKey) => {
        let sound = 0,
          attack = 0,
          release = 0
        for (let j = 0; j < common; j++) {
          const x = shared[j]!
          sound += x * w[j * 3]!
          attack += x * w[j * 3 + 1]!
          release += x * w[j * 3 + 2]!
        }
        for (let k = 0; k < keys; k++) {
          let a = sound,
            b = attack,
            c = release
          for (let j = 0; j < perKey; j++) {
            const x = byKey[k * perKey + j]!
            const p = (common + j) * 3
            a += x * w[p]!
            b += x * w[p + 1]!
            c += x * w[p + 2]!
          }
          values[3 * k] = a
          values[3 * k + 1] = b
          values[3 * k + 2] = c
        }
        add(values)
      }
    },
    signal,
  )
}

export function transcribeSequence(input: Recording, data: unknown, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const model = readModel(data)
  const w = model.weights
  let path: ReturnType<typeof search> | undefined
  potentials(
    input,
    model,
    (_, duration) => {
      path = search(duration, keys, { change: w[w.length - 2]!, repeat: w[w.length - 1]! })
      return path.add
    },
    signal,
  )
  if (!path) throw new Error('缺少路径输入')
  const result = path.finish()
  signal?.throwIfAborted()
  return result
}
