import { analysisRate, type Onset } from '../pitch/pitch'
import PitchWorker from '../pitch/pitch.worker?worker&inline'

export const audioExtensions = [
  '.mp3',
  '.wav',
  '.m4a',
  '.aac',
  '.flac',
  '.ogg',
  '.oga',
  '.opus',
  '.webm',
  '.mp4',
  '.aif',
  '.aiff',
]
export const maxAudioBytes = 64 * 1024 * 1024
export const maxAudioSeconds = 360

export type Melody = { notes: Onset[]; bpm: number; duration: number }

const tooLong = '音频超过 6 分钟，请先截取要练习的部分。'
const unsupported = '浏览器无法解码这段音频，请检查文件或改用 MP3、WAV。'
const cancelled = () => new DOMException('已取消导入', 'AbortError')

// 尽可能在原生解码器分配完整的 PCM 前拒绝过长的压缩文件。
// 部分浏览器无法从容器预读时长，因此还要核对解码后的实际长度。
export function checkDuration(file: File, signal: AbortSignal) {
  return new Promise<number>((resolve, reject) => {
    const audio = document.createElement('audio')
    const url = URL.createObjectURL(file)
    function finish() {
      const duration = audio.duration
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      audio.onloadedmetadata = audio.onerror = null
      audio.removeAttribute('src')
      audio.load()
      URL.revokeObjectURL(url)
      if (signal.aborted) reject(cancelled())
      else if (Number.isFinite(duration) && duration > maxAudioSeconds) reject(new Error(tooLong))
      else resolve(duration)
    }
    const timer = setTimeout(finish, 5000)
    signal.addEventListener('abort', finish, { once: true })
    audio.preload = 'metadata'
    audio.onloadedmetadata = audio.onerror = finish
    audio.src = url
  })
}

async function decode(file: File, signal: AbortSignal) {
  signal.throwIfAborted()
  const bytes = await file.arrayBuffer()
  signal.throwIfAborted()
  const context = new OfflineAudioContext(1, 1, analysisRate)
  const decoded = await context.decodeAudioData(bytes)
  signal.throwIfAborted()
  if (decoded.duration > maxAudioSeconds) throw new Error(tooLong)
  if (!decoded.length || decoded.numberOfChannels > 8) throw new Error(unsupported)
  return monoSamples(decoded)
}

function monoSamples(decoded: AudioBuffer) {
  const mono = decoded.getChannelData(0).slice()
  // 大多数人声在声像中央。左右声道反相时保留单通道，避免互相抵消。
  if (decoded.numberOfChannels > 1) {
    const right = decoded.getChannelData(1)
    let together = 0
    let leftPower = 0
    for (let i = 0; i < mono.length; i += 7) {
      together += (mono[i]! + right[i]!) ** 2
      leftPower += mono[i]! ** 2
    }
    if (together > 0.1 * leftPower) {
      for (let i = 0; i < mono.length; i++) mono[i] = (mono[i]! + right[i]!) / 2
    }
  }
  return mono
}

// decodeAudioData 本身不能中断。取消时立即收起页面等待状态，下一次解码排在原生任务之后。
let decodeQueue = Promise.resolve()
function samples(file: File, signal: AbortSignal) {
  const task = decodeQueue.then(() => decode(file, signal))
  decodeQueue = task.then(
    () => undefined,
    () => undefined,
  )
  return new Promise<Float32Array>((resolve, reject) => {
    const abort = () => reject(cancelled())
    signal.addEventListener('abort', abort, { once: true })
    task
      .then(resolve, (error: unknown) =>
        reject(
          new Error(error instanceof Error && error.message === tooLong ? tooLong : unsupported),
        ),
      )
      .finally(() => signal.removeEventListener('abort', abort))
  })
}

function analyze(pcm: Float32Array, signal: AbortSignal) {
  const duration = pcm.length / analysisRate
  return new Promise<Melody>((resolve, reject) => {
    const worker = new PitchWorker()
    function stop() {
      worker.terminate()
      signal.removeEventListener('abort', abort)
    }
    function abort() {
      stop()
      reject(cancelled())
    }
    function fail() {
      stop()
      reject(new Error('音频分析失败，请换一段更短、更清晰的录音。'))
    }
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }: MessageEvent<Omit<Melody, 'duration'>>) => {
      stop()
      if (!data.notes.length)
        reject(new Error('没有识别到清晰的旋律，请试试单人哼唱或单件乐器的录音。'))
      else resolve({ ...data, duration })
    }
    worker.onerror = worker.onmessageerror = fail
    try {
      worker.postMessage(pcm, [pcm.buffer])
    } catch {
      fail()
    }
  })
}

// 预检已经解码过整首录音。只重采样到音高分析所需的频率，避免再次读取和解码原文件。
export async function analyzeSolo(audio: AudioBuffer, signal: AbortSignal) {
  signal.throwIfAborted()
  const context = new OfflineAudioContext(
    Math.min(2, audio.numberOfChannels),
    Math.ceil(audio.duration * analysisRate),
    analysisRate,
  )
  const source = context.createBufferSource()
  source.buffer = audio
  source.connect(context.destination)
  source.start()
  const rendered = await context.startRendering()
  signal.throwIfAborted()
  return analyze(monoSamples(rendered), signal)
}

export async function decodeMelody(file: File, signal: AbortSignal): Promise<Melody> {
  signal.throwIfAborted()
  if (!file.size || file.size > maxAudioBytes) throw new Error('请选择非空且不超过 64 MB 的音频。')
  await checkDuration(file, signal)
  signal.throwIfAborted()
  const pcm = await samples(file, signal)
  signal.throwIfAborted()
  return analyze(pcm, signal)
}
