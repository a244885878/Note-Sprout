import { analysisVersion } from './version'
import { originalFile } from '../collection/cache'
import type { Song } from '../library/catalog'
import { arrange } from '../library/arrangement'
import { recover } from './residual'
import { maxAudioBytes } from './audio'
import VocalWorker from './vocal.worker?worker&inline'

type VocalTake = { sheet: ReturnType<typeof import('./vocalScore').vocalScore> }
export type Recovered = Pick<Song, 'solo' | 'vocal' | 'harmony'>

const restored = new WeakMap<Song, Recovered>()

export async function restoreScore(song: Song, backing: Blob, signal: AbortSignal) {
  const hit = restored.get(song)
  if (hit) return hit
  const file = song.localId && (await originalFile(song.localId))
  if (!file || file.size > maxAudioBytes || signal.aborted) return
  const recovered = await recover(file, backing, signal)
  if (!recovered || signal.aborted) return
  const { voice, band } = recovered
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
    const detector = new URL('./pitch/detect.mjs', location.href).href
    // 旧库只有混合伴奏，用低音和中音两个频带估计和弦，共享同一缓冲。
    worker.postMessage(
      {
        voice,
        detector,
        bass: band,
        harmony: band,
        rhythm: band,
        tempo: song.solo.bpm,
        isolatedChords: song.harmony?.map((bar) => bar.chords),
      },
      [voice.buffer, band.buffer],
    )
  })
  if (!take || signal.aborted || take.sheet.vocalAnalysis !== analysisVersion) return
  const { solo, vocal, harmony } = arrange({
    ...take.sheet,
    title: song.title,
    author: song.author,
  })
  if (solo.totalSlots !== song.solo.totalSlots) return
  const score = { solo, vocal, harmony }
  restored.set(song, score)
  return score
}
