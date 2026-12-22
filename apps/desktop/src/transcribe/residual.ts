import { maxAudioSeconds } from './audio'

// 旧版保存的伴奏是原曲每两个采样取平均后减去人声的 22.05 kHz 双声道 WAV。
// 使用相同的采样原点做差，避免二次分轨和额外下载。仅在内存更新自动谱，保留原曲速度及歌词。
export async function recover(
  file: Blob,
  backing: Blob,
  signal: AbortSignal,
  rate: 8000 | 16000 = 8000,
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
  let i = 0
  for (let k = 0; k < voice.length; k++) {
    const end = Math.floor(((k + 1) * 22050) / rate)
    const count = end - i
    let value = 0,
      music = 0
    for (; i < end; i++) {
      const j = 2 * i
      const original = (a[j]! + a[j + 1]! + b[j]! + b[j + 1]!) / 4
      const band = (wave.getInt16(i * 4, true) + wave.getInt16(i * 4 + 2, true)) / 65534
      value += original - band
      music += band
    }
    voice[k] = value / count
    backingTrack[k] = music / count
  }
  return { voice, band: backingTrack }
}
