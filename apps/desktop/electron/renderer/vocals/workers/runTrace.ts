import { runWorker } from '../analysis/task'
import { analysisResource } from '../../../../src/transcribe/pipeline/resources'
import TraceWorker from './trace.worker?worker&inline'

// 只在用户点选时申请一次推理资源。输入为人声副本，取消或失败不影响试听和草稿。
export function runTrace(voice: Int16Array, signal: AbortSignal) {
  signal.throwIfAborted()
  const copy = voice.slice()
  const input = { voice: copy, detector: analysisResource('pitch/detect.mjs').href }
  return runWorker(
    () => new TraceWorker(),
    input,
    copy.buffer,
    signal,
    '音高轨迹不可用，请重试。',
    (data) => {
      const length = 2 * Math.floor(Math.floor((voice.length * 8000) / 22050) / 128)
      if (!(data instanceof Float32Array) || data.length !== length) throw new Error()
      return data
    },
  )
}
