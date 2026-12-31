import { reduceVoice } from '../analysis/evidence'

self.onmessage = async ({ data }: MessageEvent<{ detector: string; voice: Int16Array }>) => {
  try {
    const samples = reduceVoice(data.voice)
    const module = (await import(/* @vite-ignore */ data.detector)) as {
      estimate: (samples: Float32Array, deadline: number) => Promise<Float32Array>
    }
    const frames = await module.estimate(samples, performance.now() + 60000)
    if (frames.length !== 2 * Math.floor(samples.length / 128)) throw new Error()
    self.postMessage(frames, { transfer: [frames.buffer] })
  } catch {
    self.postMessage(null)
  }
}
