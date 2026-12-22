import { sing, vocalScore, type Stems } from './vocalScore'
globalThis.onmessage = ({ data }: MessageEvent<Stems | { voice: Float32Array }>) => {
  try {
    if ('rhythm' in data) globalThis.postMessage({ sheet: vocalScore(data) })
    else {
      const { phrasing, expression } = sing(data.voice)
      globalThis.postMessage({ phrasing, expression })
    }
  } catch {
    globalThis.postMessage({ error: true })
  }
}
