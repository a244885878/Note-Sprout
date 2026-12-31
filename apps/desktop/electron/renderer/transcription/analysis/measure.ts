import { maxAudioBytes, maxAudioSeconds } from '../../../../src/transcribe/pipeline/audio'
import { readBacking } from '../../../../src/band/recording/recordingPcm'
import { analysisResource } from '../../../../src/transcribe/pipeline/resources'
import type { Phrasing } from '../../../../src/library/score/phrasing'
import { inspect } from '../../import/review'
import ModelWorker from './voice.worker?worker&inline'
import type { Job, Evidence } from './network'
import { prepareLead } from './polarity'

async function split(original: Blob, backing: Blob, signal: AbortSignal, mode: 'side' | 'mix') {
  signal.throwIfAborted()
  const samples = await readBacking(backing)
  signal.throwIfAborted()
  if (!samples || !original.size || original.size > maxAudioBytes) throw new Error('缺少配套音轨')
  const bytes = await original.arrayBuffer()
  signal.throwIfAborted()
  const mix = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes)
  signal.throwIfAborted()
  // 试验版重试时的伴奏已按分轨前的极性还原，原文件重新解码后须做相同处理。
  if (mode === 'mix') prepareLead(mix)
  return extract(mix, samples, mode)
}

function extract(mix: AudioBuffer, samples: DataView, mode: 'side' | 'mix') {
  const frames = Math.floor(mix.length / 2)
  if (mix.duration > maxAudioSeconds || !frames || samples.byteLength !== frames * 4)
    throw new Error('原录音与伴奏不匹配')
  const a = mix.getChannelData(0),
    b = mix.numberOfChannels > 1 ? mix.getChannelData(1) : a
  const pcm = new Int16Array(frames)
  const second = new Int16Array(frames)
  const clip = (n: number) => Math.max(-32768, Math.min(32767, Math.round(32768 * Math.fround(n))))
  // 分轨时左右声道各自以相邻两点的均值减去歌声。按同一采样原点
  // 分别反推，过早混成单声道会让靠两侧的伴唱盖过中间的主唱。
  for (let i = 0; i < frames; i++) {
    const j = 2 * i
    const left = a[j]! + a[j + 1]!
    const right = b[j]! + b[j + 1]!
    const l = left / 2 - samples.getInt16(4 * i, true) / 32767
    const r = right / 2 - samples.getInt16(4 * i + 2, true) / 32767
    pcm[i] = clip((l + r) / 2)
    // 原声直接从解码数据降采样，不能用已削波的残差再加回伴奏。
    second[i] = clip(mode === 'mix' ? (left + right) / 4 : (l - r) / 2)
  }
  return { pcm, second, samples }
}

export async function channels(original: Blob, backing: Blob, signal: AbortSignal) {
  const { pcm, second: side, samples } = await split(original, backing, signal, 'side')
  return { pcm, side, samples }
}

export async function pairedChannels(original: Blob, backing: Blob, signal: AbortSignal) {
  const { pcm, second: mix, samples } = await split(original, backing, signal, 'mix')
  return { pcm, mix, samples }
}

export async function fromDecoded(audio: AudioBuffer, backing: Blob, signal: AbortSignal) {
  signal.throwIfAborted()
  if (audio.sampleRate !== 44100) throw new Error('原录音采样率不符')
  const samples = await readBacking(backing)
  signal.throwIfAborted()
  if (!samples) throw new Error('缺少配套音轨')
  const { pcm, second: mix } = extract(audio, samples, 'mix')
  return { mix, pcm, samples }
}

export function measureVoice(job: Job, signal: AbortSignal) {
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
      worker.postMessage(job, job.side ? [job.side.buffer as ArrayBuffer] : [])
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
