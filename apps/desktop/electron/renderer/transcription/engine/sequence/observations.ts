import {
  checkRecording,
  keys,
  lowestKey,
  sampleRate,
  tick,
  type Frames,
  type Recording,
} from '../input.ts'

export type Sources = 'vocal' | 'paired'

// 同一组时间窗平移到每个 10 ms 边界。窗宽描述测量分辨率，不判定是否切音。
const offsets = [-12, -4, 0, 4, 12] as const
const bands = offsets.length - 1
const shared = 10
export const pitches = 4
const width = shared + keys * pitches

export function layout(source: Sources) {
  if (source !== 'vocal' && source !== 'paired') throw new Error('未知的测量组合')
  const groups = bands * (source === 'paired' ? 2 : 1)
  return { common: 1 + groups * shared, perKey: groups * pitches }
}

function sample(f: Frames, i: number, row: Float32Array) {
  const ms = (i + 0.5) * tick
  const left = Math.floor((i * tick * sampleRate) / 1000)
  const right = Math.min(f.pcm.length, Math.floor(((i + 1) * tick * sampleRate) / 1000))
  let power = 0
  for (let j = left; j < right; j++) power += f.pcm[j]! ** 2
  const s = 2 * Math.min(f.swift.length / 2 - 1, Math.round(ms / 16))
  const w = Math.min(f.world.length - 1, Math.round(ms / 5))
  const m = Math.min(f.changes.length - 1, Math.round(ms / 20))
  const offset = f.polyphony.length / 2
  const p = Math.min(offset / keys - 1, Math.round((ms * sampleRate) / 256000)) * keys
  const swift = f.swift[s]!
  const confidence = f.swift[s + 1]!
  const world = f.world[w]! / 100
  row[0] = Math.log1p(power / Math.max(1, right - left)) / Math.log1p(32768 ** 2)
  row[1] = confidence
  row[2] = Number(swift > 0)
  row[3] = Number(world > 0)
  row[4] = f.syllables[3 * m]!
  row[5] = f.syllables[3 * m + 1]!
  row[6] = f.syllables[3 * m + 2]!
  row[7] = f.changes[m]!
  row[8] = Number(f.articulation[m] === 1)
  row[9] = Number(f.articulation[m] === 2)
  for (let k = 0; k < keys; k++) {
    const key = lowestKey + k
    const j = shared + k * pitches
    // 连续音高线性分到相邻两键，不把两种测量先合成一个胜者。
    row[j] = Math.max(0, 1 - Math.abs(key - swift)) * confidence
    row[j + 1] = Math.max(0, 1 - Math.abs(key - world))
    row[j + 2] = f.polyphony[p + k]! / 255
    row[j + 3] = f.polyphony[offset + p + k]! / 255
  }
}

/** 与时序模型共用对齐方式。下一次读取会覆盖返回的逐键测量。 */
export function pitchFrame(f: Frames) {
  const row = new Float32Array(width)
  const pitch = row.subarray(shared)
  return (i: number) => {
    sample(f, i, row)
    return pitch
  }
}

// 保存最近一组窗口的原始帧和双精度累加值。整首分析不分配 帧数 × 键数 × 特征数 的矩阵。
function history(f: Frames, length: number) {
  const first = offsets[0]
  const last = offsets[bands]!
  const span = last - first + 1
  const ring = Array.from({ length: span }, () => new Float32Array(width))
  const sums = Array.from({ length: bands }, () => new Float64Array(width))
  const row = (t: number) => ring[(t - first) % span]!
  for (let b = 0; b < bands; b++) {
    const sum = sums[b]!
    for (let j = offsets[b]!; j < offsets[b + 1]!; j++) {
      const v = row(j)
      sample(f, Math.min(length - 1, Math.max(0, j)), v)
      for (let k = 0; k < width; k++) sum[k] = sum[k]! + v[k]!
    }
  }
  return (i: number) => {
    if (i > 0) {
      const t = i - 1
      sample(f, Math.min(length - 1, t + last), row(t + last))
      for (let b = 0; b < bands; b++) {
        const sum = sums[b]!
        const left = row(t + offsets[b]!)
        const right = row(t + offsets[b + 1]!)
        for (let k = 0; k < width; k++) sum[k] = sum[k]! + right[k]! - left[k]!
      }
    }
    return sums
  }
}

export type ReadFrame = (i: number, common: Float32Array, byKey: Float32Array) => void

/** 训练与推理共用这一份测量。回调中的数组在下一帧复用，不含曲目、时间或已定稿的音符。 */
export function observations(
  input: Recording,
  sources: Sources,
  begin: (frames: number, duration: number) => ReadFrame,
  signal?: AbortSignal,
) {
  const shape = layout(sources)
  const duration = checkRecording(input, signal)
  const length = Math.ceil(duration / tick)
  const read = begin(length, duration)
  const lanes = [history(input.vocal.frames, length)]
  if (sources === 'paired') lanes.push(history(input.mix.frames, length))
  const common = new Float32Array(shape.common)
  const byKey = new Float32Array(keys * shape.perKey)
  common[0] = 1
  for (let i = 0; i < length; i++) {
    if (i % 128 === 0) signal?.throwIfAborted()
    let part = 0
    for (const lane of lanes) {
      const sums = lane(i)
      for (let b = 0; b < bands; b++, part++) {
        const sum = sums[b]!
        const n = offsets[b + 1]! - offsets[b]!
        for (let j = 0; j < shared; j++) common[1 + part * shared + j] = sum[j]! / n
        for (let k = 0; k < keys; k++) {
          const target = k * shape.perKey + part * pitches
          const from = shared + k * pitches
          for (let j = 0; j < pitches; j++) byKey[target + j] = sum[from + j]! / n
        }
      }
    }
    read(i, common, byKey)
  }
  signal?.throwIfAborted()
}
