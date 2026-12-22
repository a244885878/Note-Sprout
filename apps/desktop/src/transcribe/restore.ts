import { originalFile } from '../collection/cache'
import type { Song } from '../library/catalog'
import { demoTrack } from '../library/phrasing'
import { maxAudioBytes, maxAudioSeconds } from './audio'
import VocalWorker from './vocal.worker?worker&inline'

type VocalTake = Pick<ReturnType<typeof import('./vocalScore').sing>, 'phrasing' | 'expression'>

const restored = new WeakMap<Song, Song['solo']>()

// 旧版保存的伴奏是原曲每两个采样取平均后减去人声的 22.05 kHz 双声道 WAV。
// 使用相同的采样原点做差，避免二次分轨和额外下载。保持已有练习谱、歌词和手动标记。
async function recover(file: Blob, backing: Blob, signal: AbortSignal) {
  const mix = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(await file.arrayBuffer())
  signal.throwIfAborted()
  if (mix.duration > maxAudioSeconds || backing.size !== 44 + Math.floor(mix.length / 2) * 4) return
  const a = mix.getChannelData(0),
    b = mix.numberOfChannels > 1 ? mix.getChannelData(1) : a
  const wave = new DataView(await backing.arrayBuffer(), 44)
  signal.throwIfAborted()
  const voice = new Float32Array(Math.floor(mix.duration * 8000))
  let i = 0
  for (let k = 0; k < voice.length; k++) {
    const end = Math.floor(((k + 1) * 22050) / 8000)
    const count = end - i
    let value = 0
    for (; i < end; i++) {
      const j = 2 * i
      const original = (a[j]! + a[j + 1]! + b[j]! + b[j + 1]!) / 4
      const band = (wave.getInt16(i * 4, true) + wave.getInt16(i * 4 + 2, true)) / 65534
      value += original - band
    }
    voice[k] = value / count
  }
  return voice
}

export async function restoreScore(song: Song, backing: Blob, signal: AbortSignal) {
  const hit = restored.get(song)
  if (hit) return hit
  const file = song.localId && (await originalFile(song.localId))
  if (!file || file.size > maxAudioBytes || signal.aborted) return
  const voice = await recover(file, backing, signal)
  if (!voice || signal.aborted) return
  const take = await new Promise<VocalTake | undefined>((resolve) => {
    const worker = new VocalWorker()
    const stop = () => finish()
    const timeout = window.setTimeout(stop, 30000)
    function finish(result?: VocalTake) {
      signal.removeEventListener('abort', stop)
      window.clearTimeout(timeout)
      worker.terminate()
      resolve(result)
    }
    signal.addEventListener('abort', stop, { once: true })
    worker.onerror = worker.onmessageerror = stop
    worker.onmessage = ({ data }: MessageEvent<VocalTake | { error: true }>) =>
      finish('error' in data ? undefined : data)
    worker.postMessage({ voice }, [voice.buffer])
  })
  if (!take || signal.aborted) return
  const { phrasing, expression } = take
  const score = { ...song.solo, phrasing, demo: demoTrack(phrasing, expression) }
  restored.set(song, score)
  return score
}
