import { originalFile } from '../../collection/store/cache'
import { maxAudioBytes } from '../../transcribe/pipeline/audio'
import { recover } from '../../transcribe/layers/residual'
import AlignWorker from './align.worker?worker&inline'

export type Source = { file: Blob; backing: Blob } | { id: string }
type Reply = { progress: number } | { text: string } | { error: true }

export async function alignLyrics(
  source: Source,
  text: string,
  signal: AbortSignal,
  progress: (n: number) => void,
) {
  const [file, backing] =
    'id' in source
      ? await Promise.all([originalFile(source.id), originalFile('backing:' + source.id)])
      : [source.file, source.backing]
  signal.throwIfAborted()
  if (!file || !backing || file.size > maxAudioBytes) throw new Error()
  const track = await recover(file, backing, signal, 16000)
  signal.throwIfAborted()
  if (!track) throw new Error()
  const samples = track.voice
  const worker = new AlignWorker()
  try {
    return await new Promise<string>((resolve, reject) => {
      let timeout = window.setTimeout(fail, 120000)
      function fail() {
        finish()
      }
      function finish(result?: string) {
        signal.removeEventListener('abort', fail)
        window.clearTimeout(timeout)
        if (result === undefined) reject(new Error())
        else resolve(result)
      }
      signal.addEventListener('abort', fail, { once: true })
      worker.onerror = worker.onmessageerror = fail
      worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        if ('progress' in data) {
          window.clearTimeout(timeout)
          timeout = window.setTimeout(fail, 120000)
          progress(data.progress)
        } else finish('text' in data ? data.text : undefined)
      }
      const url = new URL('./alignment/mandarin.mjs', location.href).href
      worker.postMessage({ url, text, samples }, [samples.buffer])
    })
  } finally {
    worker.terminate()
  }
}
