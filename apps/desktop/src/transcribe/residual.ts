import { maxAudioSeconds } from './audio'

// 旧版保存的伴奏是原曲每两个采样取平均后减去人声的 22.05 kHz 双声道 WAV。
// 使用相同的采样原点做差，避免二次分轨和额外下载。仅在内存更新自动谱，保留原曲速度及歌词。
export async function recover(
  file: Blob,
  backing: Blob,
  signal: AbortSignal,
  rate: 8000 | 16000 | 22050 = 8000,
) {
  const mix = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(await file.arrayBuffer())
  signal.throwIfAborted()
  if (mix.duration > maxAudioSeconds || backing.size !== 44 + Math.floor(mix.length / 2) * 4) return
  const a = mix.getChannelData(0),
    b = mix.numberOfChannels > 1 ? mix.getChannelData(1) : a
  const wave = new DataView(await backing.arrayBuffer(), 44)
  signal.throwIfAborted()
  const voice = new Float32Array(Math.floor(mix.duration * rate))
  const backingTrack = new Float32Array(voice.length)
  const frames = wave.byteLength / 4
  const bandAt = (i: number) =>
    (wave.getInt16(i * 4, true) + wave.getInt16(i * 4 + 2, true)) / 65534
  function pair(i: number) {
    const j = 2 * i
    return (a[j]! + a[j + 1]! + b[j]! + b[j + 1]!) / 4 - bandAt(i)
  }
  // 新导入的音高模型直接按 44.1 kHz 切窗。窗边若落在一对采样的中间，
  // 用相邻的两对均值做三次插值，求这一对中前一个样本。下个窗扣回同一份，
  // 保持两窗总和。16 kHz 歌词模型和伴奏继续使用本来的整对均值。
  function firstSample(i: number) {
    if (i < 2 || i + 2 >= frames) return pair(Math.min(i, frames - 1))
    const slope = 22 * (pair(i + 1) - pair(i - 1)) - 3 * (pair(i + 2) - pair(i - 2))
    return pair(i) - slope / 128
  }
  let i = 0,
    previousEdge = 0,
    previousEnd = 0
  for (let k = 0; k < voice.length; k++) {
    const end = Math.floor(((k + 1) * 22050) / rate)
    const count = end - i
    let value = 0,
      music = 0
    for (; i < end; i++) {
      const j = 2 * i
      const original = (a[j]! + a[j + 1]! + b[j]! + b[j + 1]!) / 4
      const band = bandAt(i)
      value += original - band
      music += band
    }
    if (rate === 8000) {
      const limit = Math.floor(((k + 1) * 44100) / rate)
      const edge = limit % 2 ? firstSample(end) : 0
      voice[k] = (2 * value + edge - previousEdge) / (limit - previousEnd)
      previousEnd = limit
      previousEdge = edge
    } else voice[k] = value / count
    backingTrack[k] = music / count
  }
  return { voice, band: backingTrack }
}
