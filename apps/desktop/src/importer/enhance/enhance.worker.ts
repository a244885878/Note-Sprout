import { analyze, type EnhancementTask } from './enhanceCore'

self.onmessage = async ({ data }: MessageEvent<{ task: EnhancementTask; url: string }>) => {
  try {
    const response = await fetch(data.url, { mode: 'same-origin' })
    if (!response.ok) throw new Error()
    const module = await WebAssembly.compile(await response.arrayBuffer())
    const rows = analyze(module, data.task)
    // 原样交回唯一一份人声，供网页随后复核字头。最长的曲子可少复制约 15 MiB。
    const { pcm } = data.task
    self.postMessage({ rows, pcm }, { transfer: [pcm] })
  } catch {
    self.postMessage(null)
  }
}
