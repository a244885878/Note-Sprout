import { analyze, type EnhancementTask } from './enhanceCore'

self.onmessage = async ({ data }: MessageEvent<{ task: EnhancementTask; url: string }>) => {
  try {
    const response = await fetch(data.url, { mode: 'same-origin' })
    if (!response.ok) throw new Error()
    const module = await WebAssembly.compile(await response.arrayBuffer())
    self.postMessage(analyze(module, data.task))
  } catch {
    self.postMessage(null)
  }
}
