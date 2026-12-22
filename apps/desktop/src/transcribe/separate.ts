import { analyzeSolo, checkDuration, maxAudioBytes, maxAudioSeconds } from './audio'
import { clearSolo } from './pitch'
import type { Stems, vocalScore } from './vocalScore'
import VocalWorker from './vocal.worker?worker&inline'

export type ImportOptions = {
  mode: 'auto' | 'solo' | 'song'
  progress: (value: number) => void
  store: (backing: Blob) => void
}
type Score = ReturnType<typeof vocalScore>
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
  if (options.mode === 'auto' && seconds < 12) return
  const audio = await decode(file, signal)
  signal.throwIfAborted()
  const first = audio.getChannelData(0)
  const second = audio.numberOfChannels > 1 ? audio.getChannelData(1) : first
  if (options.mode === 'auto' && clearSolo(first, second, audio.sampleRate))
    return analyzeSolo(audio, signal)
  options.progress(0)
  const left = first.slice()
  const right = second.slice()
  const path = location.pathname.endsWith('/downloads/NoteSprout-Converter.html')
    ? '../voice.mjs'
    : './voice.mjs'
  const url = new URL(path, location.href)
  return new Promise<Score>((resolve, reject) => {
    let worker = new Worker(url, { type: 'module' })
    let timer: number
    const stop = () => {
      window.clearTimeout(timer)
      worker.terminate()
      signal.removeEventListener('abort', abort)
    }
    function abort() {
      stop()
      reject(new DOMException('已取消', 'AbortError'))
    }
    function fail() {
      stop()
      reject(new Error(missing))
    }
    function monitor() {
      window.clearTimeout(timer)
      timer = window.setTimeout(fail, 180000)
      worker.onerror = worker.onmessageerror = fail
    }
    signal.addEventListener('abort', abort, { once: true })
    monitor()
    worker.onmessage = ({
      data,
    }: MessageEvent<Stems & { progress?: number; wav: ArrayBuffer; error?: boolean }>) => {
      if (data.error) return fail()
      if (data.progress !== undefined) {
        options.progress(data.progress)
        monitor()
        return
      }
      worker.terminate()
      const { voice, bass, harmony, rhythm, wav } = data
      options.progress(97)
      try {
        worker = new VocalWorker()
        monitor()
        worker.onmessage = ({ data: result }: MessageEvent<{ sheet: Score; error?: boolean }>) => {
          stop()
          if (result.error) return reject(new Error('未找到清晰的人声，请改选独奏模式。'))
          options.store(new Blob([wav], { type: 'audio/wav' }))
          resolve(result.sheet)
        }
        const detector = new URL('pitch/detect.mjs', url).href
        worker.postMessage({ voice, bass, harmony, rhythm, detector }, [
          voice.buffer,
          bass.buffer,
          harmony.buffer,
          rhythm.buffer,
        ])
      } catch {
        fail()
      }
    }
    worker.postMessage({ left, right }, [left.buffer, right.buffer])
  })
}
