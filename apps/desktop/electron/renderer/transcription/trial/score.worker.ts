import { prepare, type Input } from './score'

globalThis.onmessage = ({ data }: MessageEvent<Input>) => {
  try {
    const result = prepare(data)
    globalThis.postMessage(result, { transfer: [result.pcm.buffer, result.samples.buffer] })
  } catch {
    globalThis.postMessage(null)
  }
}
