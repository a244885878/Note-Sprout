import {
  calibrationFrames,
  pulses,
  probe,
  type Estimate,
} from '../../host/takes/capture/calibration'
import { rate } from '../../host/takes/model'
import { scheduleProbe, studio } from '../playback/audio'
import { runWorker } from '../vocals/analysis/task'
import TrialWorker from './calibration.worker?worker&inline'
import { openMicrophone, type Microphone } from './microphone'

export type Calibration = Estimate & { inputRate: number }
function collect(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const timer = setTimeout(
      () => {
        signal.removeEventListener('abort', cancel)
        resolve()
      },
      (1000 * calibrationFrames) / rate + 120,
    )
    function cancel() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
}

export async function calibrate(
  controller: AbortController,
  state: (label: string) => void,
): Promise<Calibration | null> {
  const api = studio()
  if (!api?.native) throw Error('输出不可用')
  const signal = controller.signal
  let mic: Microphone | undefined
  let start: number | undefined
  let listening = false
  const input = new Float32Array(calibrationFrames)
  const lost = () => controller.abort()
  const stop = () => {
    if (start !== undefined) api.send({ type: 'silence' })
    if (listening) api.takes.releaseMicrophone()
    api.cancelPreview()
    mic?.close()
  }
  const off = api.onInterrupt(lost)
  signal.addEventListener('abort', stop, { once: true })
  try {
    state('准备测试节拍…')
    const reference = await api.preview({ frames: 4096, notes: [probe] })
    signal.throwIfAborted()
    state('正在打开麦克风…')
    listening = true
    mic = await openMicrophone(api, signal, {
      lost,
      receive(at, samples) {
        if (start === undefined || signal.aborted || !input.length) return
        const offset = at - start
        for (let i = Math.max(0, -offset); i < samples.length / 2 && offset + i < input.length; i++)
          input[offset + i] = (samples[i * 2]! + samples[i * 2 + 1]!) / 2
      },
    })
    signal.throwIfAborted()
    const inputRate = mic.rate
    state('正在试录 · 麦克风已开启')
    start = Math.round(api.time() * rate)
    for (const point of pulses) scheduleProbe(api, { ...probe, at: (start + point) / rate })
    await collect(signal)
    if (!mic.live()) throw Error('输入中断')
    mic.close()
    mic = undefined
    listening = false
    start = undefined
    state('麦克风已关闭，正在比对节拍…')
    const result = await runWorker(
      () => new TrialWorker(),
      { input, reference },
      input.buffer,
      signal,
      '节拍分析失败',
      (data): Estimate | null => {
        if (!data) return null
        const item = data as Estimate
        if (
          !Number.isInteger(item.offsetMs) ||
          item.offsetMs > 0 ||
          item.offsetMs < -400 ||
          !(item.matches >= 5 && item.matches <= 6)
        )
          throw Error('偏移量超出范围')
        return item
      },
    )
    return result ? { ...result, inputRate } : null
  } finally {
    signal.removeEventListener('abort', stop)
    off()
    if (mic || listening) stop()
    if (input.length) input.fill(0)
  }
}
