import type { Studio } from '../../host/bridge'
import { install, listen, type Trial } from './tap'

// 设备仅供采集。既不把麦克风连接到监听通路，也不保留设备名称和标识。
export async function openMicrophone(api: Studio, signal: AbortSignal, trial?: Trial) {
  const input = navigator.mediaDevices
  if (!input?.getUserMedia || !(await api.takes.armMicrophone())) throw Error('无法请求麦克风')
  let stream: MediaStream | undefined
  let context: AudioContext | undefined
  let detach: (() => void) | undefined
  let stopped = false
  const lost = () => {
    if (stopped) return
    stop()
    if (trial) trial.lost()
    else api.takes.lostInput()
  }
  function stop() {
    stopped = true
    input.removeEventListener('devicechange', lost)
    window.removeEventListener('pagehide', lost)
    signal.removeEventListener('abort', stop)
    for (const track of stream?.getTracks() ?? []) {
      track.removeEventListener('ended', lost)
      track.removeEventListener('mute', lost)
      track.stop()
    }
  }
  function close() {
    stop()
    detach?.()
    detach = undefined
    if (context && context.state !== 'closed') void context.close().catch(() => {})
    context = undefined
  }
  try {
    signal.throwIfAborted()
    signal.addEventListener('abort', stop, { once: true })
    stream = await input.getUserMedia({
      audio: {
        channelCount: 1,
        autoGainControl: false,
        noiseSuppression: false,
        echoCancellation: false,
      },
      video: false,
    })
    signal.throwIfAborted()
    const track = stream.getAudioTracks()[0]
    if (!track || track.readyState !== 'live' || track.muted) throw Error('没有可用音频输入')
    track.addEventListener('ended', lost)
    track.addEventListener('mute', lost)
    input.addEventListener('devicechange', lost)
    window.addEventListener('pagehide', lost)
    context = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })
    await context.resume()
    await install(context)
    if (stopped || signal.aborted || context.state !== 'running') throw Error('输入设备已停止')
    const source = context.createMediaStreamSource(stream)
    detach = listen(context, source, api, true, trial)
    return {
      rate: track.getSettings().sampleRate ?? context.sampleRate,
      stop,
      close,
      live: () => !stopped,
    }
  } catch (e) {
    close()
    throw e
  } finally {
    api.takes.releaseMicrophone()
  }
}
export type Microphone = Awaited<ReturnType<typeof openMicrophone>>
