import url from '../assets/Enhance.wasm?url'
import { analyze, type EnhancementTask } from './enhanceCore'

self.onmessage = async ({ data }: MessageEvent<EnhancementTask>) => {
  try {
    const response = await fetch(url, { mode: 'same-origin' })
    if (!response.ok) throw new Error()
    const module = await WebAssembly.compile(await response.arrayBuffer())
    self.postMessage(analyze(module, data))
  } catch {
    self.postMessage(null)
  }
}
