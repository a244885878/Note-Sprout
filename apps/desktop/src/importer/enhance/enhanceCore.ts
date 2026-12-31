import type { Phrasing } from '../../library/score/phrasing'

export type EnhancementTask = { pcm: ArrayBuffer; notes: Phrasing } & (
  | { mode?: undefined; levels: number[] }
  | { mode: 'performance' | 'timing' | 'layers'; levels?: undefined }
)

type Engine = {
  memory: WebAssembly.Memory
  _initialize: () => void
  prepare: (samples: number, count: number) => number
  rows: () => number
  analyze: () => number
  perform: (reviewed: number) => number
}

// C++ 运行库引用的文件接口全部禁用，分析只读取传入的内存。
function deny() {
  throw new Error('不允许访问文件。')
}

export function analyze(module: WebAssembly.Module, { pcm, notes, levels, mode }: EnhancementTask) {
  const instance = new WebAssembly.Instance(module, {
    wasi_snapshot_preview1: { fd_write: deny, fd_close: deny, fd_seek: deny },
  })
  const core = instance.exports as unknown as Engine
  core._initialize()
  const samples = pcm.byteLength / 2
  const ptr = core.prepare(samples, notes.length)
  if (!ptr || !Number.isInteger(samples) || (!mode && notes.length !== levels.length))
    throw new Error()
  const input = new DataView(pcm)
  const voice = new Float32Array(core.memory.buffer, ptr, samples)
  for (let i = 0; i < samples; i++) voice[i] = input.getInt16(i * 2, true) / 32768

  // native/src/wasm.cpp 中 Note 按五个 32 位整数排列。扩容后需重新读取内存视图。
  const rows = () => new Int32Array(core.memory.buffer, core.rows(), notes.length * 5)
  const fields = rows()
  // 未渲染时用 -100 dB 跳过旧版力度校正。网页按新时值和实际伴奏另行测量。
  notes.forEach((note, i) => fields.set([...note, levels?.[i] ?? -10000], i * 5))
  const reviewed = { performance: 0, timing: 1, layers: 2 }
  if ((mode ? core.perform(reviewed[mode]) : core.analyze()) !== 1) throw new Error()
  const result = rows()
  return notes.map((_, i) => {
    const row = [result[i * 5 + 2]!, result[i * 5 + 3]!, result[i * 5 + 1]!]
    if (mode) row.push(result[i * 5]!)
    return row
  })
}
