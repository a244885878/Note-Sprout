import { analyze, type Job } from './network'

globalThis.onmessage = async ({ data }: MessageEvent<Job>) => {
  try {
    const result = await analyze(data)
    const transfer = [result.swift.buffer, result.syllables.buffer]
    if (result.polyphony) transfer.push(result.polyphony.buffer)
    if (result.changes) transfer.push(result.changes.buffer)
    if (result.articulation) transfer.push(result.articulation.buffer)
    if (result.direct) transfer.push(result.direct.energy.buffer, result.direct.swift.buffer)
    globalThis.postMessage(result, { transfer })
  } catch {
    globalThis.postMessage(null)
  }
}
