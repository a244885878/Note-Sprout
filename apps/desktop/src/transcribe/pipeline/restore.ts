import { analysisVersion } from './version'
import { originalFile } from '../../collection/store/cache'
import type { Definition } from '../../importer/files/definition'
import { canReviewPerformance, enhanceHere } from '../../importer/enhance/native'
import type { Song } from '../../library/catalog/catalog'
import { arrange } from '../../library/score/arrangement'
import { demoTrack } from '../../library/score/phrasing'
import { recover } from '../layers/residual'
import { maxAudioBytes } from './audio'
import VocalWorker from './vocal.worker?worker&inline'
import { analysisResource, analysisTimeout, type Download, type RetryProgress } from './resources'

type VocalTake = { sheet: ReturnType<typeof import('./vocalScore').vocalScore> }
export type Recovered = Pick<Song, 'solo' | 'vocal' | 'harmony'> & { fallback?: true }
type ReviewSource = { data: Extract<Definition, { format: 'JSON' }>; score: Recovered }

const restored = new WeakMap<Song, Recovered>()
const sources = new WeakMap<Song, ReviewSource>()

// 只关联从曲库读回的自动谱。新导入时若增强失败，不在随后的选用中马上重试。
export function rememberVocal(song: Song, data: Definition) {
  if (song.backing && !song.preset && !song.solo.instrumental && canReviewPerformance(data))
    sources.set(song, { data, score: song })
}

export function needsVoiceReview(song: Song) {
  return !!song.legacyVoice || sources.has(song) || restored.has(song)
}

export async function rebuildVoice(
  song: Song,
  file: Blob,
  backing: Blob,
  signal: AbortSignal,
  onDownload?: (progress?: Download) => void,
): Promise<ReviewSource | undefined> {
  const recovered = await recover(file, backing, signal)
  if (!recovered || signal.aborted) return
  const { voice, band } = recovered
  const take = await new Promise<VocalTake | undefined>((resolve) => {
    const worker = new VocalWorker()
    const stop = () => finish()
    let timeout = window.setTimeout(stop, 30000)
    function finish(result?: VocalTake) {
      signal.removeEventListener('abort', stop)
      window.clearTimeout(timeout)
      worker.terminate()
      resolve(result)
    }
    signal.addEventListener('abort', stop, { once: true })
    worker.onerror = worker.onmessageerror = stop
    worker.onmessage = ({ data }: MessageEvent<VocalTake | { error: true } | RetryProgress>) => {
      if ('received' in data || 'ready' in data) {
        // 只在主动重试时按下载进度续期，自动选用旧曲仍限制等待时间。
        if (!onDownload || signal.aborted) return
        window.clearTimeout(timeout)
        const analyzing = 'ready' in data && import.meta.env.MODE === 'desktop'
        timeout = window.setTimeout(stop, analyzing ? analysisTimeout : 30000)
        onDownload('ready' in data ? undefined : data)
        return
      }
      finish('error' in data ? undefined : data)
    }
    const detector = analysisResource('pitch/detect.mjs').href
    // 旧库只有混合伴奏，用低音和中音两个频带估计和弦，共享同一缓冲。
    worker.postMessage(
      {
        voice,
        detector,
        retry: !!onDownload,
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
  const { title, author } = song
  const data = { format: 'JSON' as const, backing: true, sheet: take.sheet, title, author }
  const { solo, vocal, harmony } = arrange({ ...data.sheet, title, author })
  if (solo.totalSlots !== song.solo.totalSlots) return
  return { data, score: { solo, vocal, harmony } }
}

export async function restoreScore(
  song: Song,
  backing: Blob,
  signal: AbortSignal,
): Promise<Recovered | undefined> {
  if (signal.aborted || !song.localId || !needsVoiceReview(song)) return
  const hit = restored.get(song)
  if (hit) return hit
  const file = await originalFile(song.localId)
  if (!file?.size || file.size > maxAudioBytes || signal.aborted) return
  let source = sources.get(song)
  if (!source && song.legacyVoice) source = await rebuildVoice(song, file, backing, signal)
  if (signal.aborted) return
  if (!source) return restored.get(song)
  const { data } = source
  const { solo, vocal, harmony } = source.score
  const score = { solo, vocal, harmony }
  // 只缓存已还原的输入。复核失败时本次仍可演奏，切回时只重试复核。
  if (canReviewPerformance(data)) {
    sources.set(song, source)
    try {
      const result = await enhanceHere(data, file, backing, signal)
      if (signal.aborted) return
      if (result.data.sheet.sections !== data.sheet.sections) {
        const next = arrange({ ...result.data.sheet, title: song.title, author: song.author })
        if (next.solo.totalSlots !== solo.totalSlots) return { ...score, fallback: true }
        score.solo = next.solo
      } else if (
        result.pitchChanges ||
        result.touchChanges ||
        result.data.sheet.performanceVersion
      ) {
        const { phrasing, expression } = result.data.sheet
        score.solo = { ...solo, phrasing, demo: demoTrack(phrasing, expression) }
      }
    } catch {
      return signal.aborted ? undefined : { ...score, fallback: true }
    }
  }
  restored.set(song, score)
  sources.delete(song)
  return score
}
