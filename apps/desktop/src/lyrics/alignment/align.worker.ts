import { placeLyrics } from './ctc'

type Input = { url: string; samples: Float32Array; text: string }
type Recognizer = {
  recognize: (
    samples: Float32Array,
    progress: (progress: number) => void,
  ) => Promise<{ dictionary: string; probs: Float32Array }>
}

globalThis.onmessage = async ({ data }: MessageEvent<Input>) => {
  try {
    const module: Recognizer = await import(/* @vite-ignore */ data.url)
    const { dictionary, probs } = await module.recognize(data.samples, (progress) =>
      globalThis.postMessage({ progress }),
    )
    globalThis.postMessage({ text: placeLyrics(data.text, dictionary, probs) ?? '' })
  } catch {
    globalThis.postMessage({ error: true })
  }
}
