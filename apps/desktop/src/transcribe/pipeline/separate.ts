import { analyzeSolo, checkDuration, maxAudioBytes, maxAudioSeconds, type Melody } from './audio'
import { clearSolo } from '../pitch/pitch'
import type { Stems, vocalScore, instrumentalScore } from './vocalScore'
import VocalWorker from './vocal.worker?worker&inline'
import { analysisResource, analysisTimeout, type Download, type PitchResources } from './resources'
import { prepareLead, primary } from './lead/route'

export type ImportOptions = {
  mode: 'auto' | 'solo' | 'song' | 'instrumental'
  progress: (value: number, download?: Download) => void
  store: (backing: Blob) => void
}
export class SeparationError extends Error {}
type Score = ReturnType<typeof vocalScore | typeof instrumentalScore>
type Result =
  | { progress: number }
  | { sheet: Score; wav?: ArrayBuffer }
  | { melody: Melody }
  | { error: 'model' | 'uncertain' | 'voice' }
const missing = '本次未能分轨，请检查网络和站点分轨资源，或改选独奏模式。'
async function decode(file: File, signal: AbortSignal) {
  const raw = await file.arrayBuffer()
  signal.throwIfAborted()
  const audio = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(raw)
  signal.throwIfAborted()
  if (audio.duration > maxAudioSeconds || audio.numberOfChannels > 8)
    throw new Error('请选择 6 分钟以内的歌曲。')
  return audio
}

export async function separate(file: File, signal: AbortSignal, options: ImportOptions) {
  if (!file.size || file.size > maxAudioBytes) throw new Error('请选择非空且不超过 64 MB 的音频。')
  if (options.mode === 'solo') return
  signal.throwIfAborted()
  const seconds = await checkDuration(file, signal)
  if (options.mode === 'auto' && seconds < 2) return
  const audio = await decode(file, signal)
  signal.throwIfAborted()
  if (prepareLead && options.mode !== 'instrumental') prepareLead(audio)
  const first = audio.getChannelData(0)
  const second = audio.numberOfChannels > 1 ? audio.getChannelData(1) : first
  if (options.mode === 'auto' && clearSolo(first, second, audio.sampleRate))
    return analyzeSolo(audio, signal)
  options.progress(0)
  signal.throwIfAborted()
  const left = first.slice()
  const right = second.slice()
  const url = analysisResource('voice.mjs')
  url.searchParams.set('v', '6')
  return new Promise<Score | Melody>((resolve, reject) => {
    let worker: Worker | undefined
    try {
      worker = new Worker(url, { type: 'module' })
    } catch {
      return reject(new SeparationError(missing))
    }
    let timer: number
    function release() {
      window.clearTimeout(timer)
      if (!worker) return
      worker.onmessage = worker.onmessageerror = worker.onerror = null
      worker.terminate()
      worker = undefined
    }
    function stop() {
      release()
      signal.removeEventListener('abort', abort)
    }
    function abort() {
      stop()
      reject(new DOMException('已取消', 'AbortError'))
    }
    function fail() {
      stop()
      reject(new SeparationError(missing))
    }
    function monitor() {
      if (!worker) return
      window.clearTimeout(timer)
      timer = window.setTimeout(fail, analysisTimeout)
      worker.onerror = worker.onmessageerror = fail
    }
    signal.addEventListener('abort', abort, { once: true })
    monitor()
    const separator = worker
    worker.onmessage = ({
      data,
    }: MessageEvent<
      Stems &
        Partial<Download> & {
          progress?: number
          wav: ArrayBuffer
          resources?: PitchResources
          bed?: Int16Array
          center?: Int16Array
          error?: boolean | 'silent'
        }
    >) => {
      if (worker !== separator) return
      if (data.error === 'silent') {
        stop()
        return reject(new Error('这段音频里没有声音，请检查录音或换个文件。'))
      }
      if (data.error) return fail()
      if (data.progress !== undefined) {
        monitor()
        const { progress, received, total } = data
        if (received !== undefined && total) options.progress(progress, { received, total })
        else options.progress(progress)
        return
      }
      release()
      const { voice, bass, harmony, rhythm, wav, bed, center, resources } = data
      const backing = bed ? { bed, center, wav, auto: options.mode === 'auto' } : undefined
      options.progress(97)
      if (signal.aborted) return
      const startDraft = () => {
        try {
          worker = new VocalWorker()
          monitor()
          worker.onmessage = ({ data: result }: MessageEvent<Result>) => {
            if (!worker) return
            if ('progress' in result) {
              monitor()
              options.progress(result.progress)
              return
            }
            stop()
            if ('error' in result) {
              const hint =
                result.error === 'uncertain'
                  ? '没有找到足够清晰的主奏。若能听到独立旋律，可选「器乐分轨」重试，独奏录音请选择「独奏 / 哼唱」。'
                  : result.error === 'model'
                    ? '未能完成主奏分析，请检查分轨和音高模型后重试。'
                    : '未找到清晰的人声，请改选器乐分轨或独奏模式。'
              return reject(new SeparationError(hint))
            }
            if ('melody' in result) return resolve(result.melody)
            options.store(new Blob([result.wav ?? wav], { type: 'audio/wav' }))
            resolve(result.sheet)
          }
          const detector = analysisResource('pitch/detect.mjs').href
          worker.postMessage({ voice, bass, harmony, rhythm, detector, backing, resources }, [
            ...Object.values(resources ?? {}),
            voice.buffer,
            bass.buffer,
            harmony.buffer,
            rhythm.buffer,
            ...(bed ? [bed.buffer, wav] : []),
            ...(center ? [center.buffer] : []),
          ])
        } catch {
          fail()
        }
      }
      if (primary && !backing && options.mode !== 'instrumental') {
        const track = new Blob([wav], { type: 'audio/wav' })
        const stems = { voice, bass, harmony, rhythm }
        // 成功时无需运行旧的人声切音。旧路径仍持有声部缓冲，可在失败后接手。
        primary({ original: file, audio, backing: track, stems }, signal).then(
          (sheet) => {
            if (signal.aborted) return
            stop()
            try {
              options.store(track)
              resolve(sheet)
            } catch (error) {
              reject(error)
            }
          },
          () => {
            if (!signal.aborted) startDraft()
          },
        )
        return
      }
      startDraft()
    }
    try {
      worker.postMessage({ left, right, mode: options.mode }, [left.buffer, right.buffer])
    } catch {
      fail()
    }
  })
}
