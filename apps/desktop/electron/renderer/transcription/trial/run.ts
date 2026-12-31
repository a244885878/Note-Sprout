import { analysisTimeout } from '../../../../src/transcribe/pipeline/resources'
import ScoreWorker from './score.worker?worker&inline'
import type { Input, Output } from './score'

// 解码、回溯和逐音表情全部在同一个可终止的 Worker 中完成。移交整曲缓冲区，
// 只送回演奏校准需要的主声与伴奏。取消后重试会从源文件重新测量。
export function run(input: Input, signal: AbortSignal) {
  return new Promise<Output>((resolve, reject) => {
    signal.throwIfAborted()
    const worker = new ScoreWorker()
    const stop = () => finish()
    const timer = setTimeout(stop, analysisTimeout)
    let ended = false
    function finish(output?: Output | null) {
      if (ended) return
      ended = true
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      worker.terminate()
      if (output) resolve(output)
      else reject(signal.reason ?? new Error('双路主声定谱未完成'))
    }
    signal.addEventListener('abort', stop, { once: true })
    worker.onerror = worker.onmessageerror = stop
    worker.onmessage = ({ data }: MessageEvent<Output | null>) => finish(data)
    try {
      const buffers = new Set<ArrayBufferLike>([input.samples.buffer])
      for (const { frames } of Object.values(input.recording))
        for (const view of Object.values(frames)) buffers.add(view.buffer)
      worker.postMessage(input, [...buffers] as ArrayBuffer[])
    } catch {
      stop()
    }
  })
}
