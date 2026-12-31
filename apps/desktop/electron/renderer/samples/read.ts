import { ClipError } from '../compare/listening/levels'
import { group, identify, type Sample } from './bank'
import { bounded, prepare } from './prepare'

export async function readSamples(
  files: File[],
  signal: AbortSignal,
  progress: (count: number) => void,
  keyUp = false,
) {
  if (keyUp && (files.length < 1 || files.length > 88))
    throw new ClipError('一次请选择 1 至 88 份松键录音。')
  if (!keyUp && (files.length < 2 || files.length > 256))
    throw new ClipError('一次请选择 2 至 256 个单音。')
  const inputs = files.map((file) => ({ file, ...identify(file.name, keyUp) }))
  // 在第一次解码之前发现缺档、重复和过大的文件，不改动上一套采样。
  group(inputs, keyUp)
  if (
    files.some((file) => file.size > 24 * 1024 * 1024) ||
    files.reduce((n, file) => n + file.size, 0) > 1024 ** 3
  )
    throw new ClipError('单个文件最多 24 MB，一次选择的单音总计最多 1 GB。')
  const decoder = new OfflineAudioContext(2, 1, 24000)
  const samples: Sample[] = []
  let bytes = 0
  for (const { file, key, layer, take } of inputs) {
    signal.throwIfAborted()
    const raw = await file.arrayBuffer()
    signal.throwIfAborted()
    if (!bounded(raw))
      throw new ClipError('请使用 0.1 至 60 秒的单声道或立体声 WAV、FLAC 钢琴单音。')
    const audio = await decoder.decodeAudioData(raw)
    signal.throwIfAborted()
    if (audio.numberOfChannels > 2 || audio.sampleRate !== 24000 || audio.duration > 60)
      throw new ClipError('无法读取这份单音。')
    // 文件逐个异步解码，只保留每个琴键起音后的前六秒。
    const channels = audio.numberOfChannels
    const pcm = prepare(
      Array.from({ length: channels }, (_, i) => audio.getChannelData(i)),
      keyUp,
    )
    if (!pcm) throw new ClipError('某份采样过短、静音或已损坏，请更换后重试。')
    bytes += pcm.byteLength
    if (bytes > 128 * 1024 * 1024)
      throw new ClipError('解码后的采样超过 128 MB，请减少音高或力度档数。')
    samples.push({ key, layer, take, channels, pcm })
    progress(samples.length)
  }
  return group(samples, keyUp)
}
