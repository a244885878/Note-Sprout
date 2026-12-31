import { maxAudioBytes, maxAudioSeconds } from '../../../../src/transcribe/pipeline/audio'
import { readBacking } from '../../../../src/band/recording/recordingPcm'
import { analysisResource } from '../../../../src/transcribe/pipeline/resources'
import type { Phrasing } from '../../../../src/library/score/phrasing'
import { inspect } from '../../import/review'
import ModelWorker from './voice.worker?worker&inline'
import type { Job, Evidence } from './network'

export async function channels(original: Blob, backing: Blob, signal: AbortSignal) {
  signal.throwIfAborted()
  const samples = await readBacking(backing)
  if (!samples || !original.size || original.size > maxAudioBytes) throw new Error('缺少配套音轨')
  const bytes = await original.arrayBuffer()
  signal.throwIfAborted()
  const mix = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes)
  signal.throwIfAborted()
  const frames = Math.floor(mix.length / 2)
  if (mix.duration > maxAudioSeconds || !frames || samples.byteLength !== frames * 4)
    throw new Error('原录音与伴奏不匹配')
  const a = mix.getChannelData(0),
    b = mix.numberOfChannels > 1 ? mix.getChannelData(1) : a
  const pcm = new Int16Array(frames)
  const side = new Int16Array(frames)
  const clip = (n: number) => Math.max(-32768, Math.min(32767, Math.round(32768 * Math.fround(n))))
  // 分轨时左右声道各自以相邻两点的均值减去歌声。按同一采样原点
  // 分别反推，过早混成单声道会让靠两侧的伴唱盖过中间的主唱。
  for (let i = 0; i < frames; i++) {
    const l = (a[2 * i]! + a[2 * i + 1]!) / 2 - samples.getInt16(4 * i, true) / 32767
    const r = (b[2 * i]! + b[2 * i + 1]!) / 2 - samples.getInt16(4 * i + 2, true) / 32767
    pcm[i] = clip((l + r) / 2)
    side[i] = clip((l - r) / 2)
  }
  return { pcm, side, samples }
}

function measureVoice(job: Job, signal: AbortSignal) {
  return new Promise<Evidence>((resolve, reject) => {
    signal.throwIfAborted()
    const worker = new ModelWorker()
    const stop = () => finish()
    const timer = setTimeout(stop, 240000)
    function finish(data?: Evidence | null) {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      worker.terminate()
      if (data) resolve(data)
      else reject(signal.reason ?? new Error('人声边界分析中断'))
    }
    signal.addEventListener('abort', stop, { once: true })
    worker.onerror = worker.onmessageerror = stop
    worker.onmessage = ({ data }: MessageEvent<Evidence | null>) => finish(data)
    try {
      worker.postMessage(job, [job.side.buffer as ArrayBuffer])
    } catch {
      stop()
    }
  })
}

export async function measureSong(
  pcm: Int16Array,
  side: Int16Array,
  notes: Phrasing,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const local = new AbortController()
  const cancel = () => local.abort(signal.reason)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const base = analysisResource('.').href
    const [world, neural] = await Promise.all([
      inspect('contour', pcm, [], local.signal),
      measureVoice({ pcm, side, notes, base }, local.signal),
    ])
    signal.throwIfAborted()
    return { pcm, world, ...neural }
  } finally {
    signal.removeEventListener('abort', cancel)
    local.abort()
  }
}
