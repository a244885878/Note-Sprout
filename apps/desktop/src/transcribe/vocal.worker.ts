import { vocalScore, type Stems } from './vocalScore'
globalThis.onmessage = ({ data }: MessageEvent<Stems>) => {
  try {
    globalThis.postMessage({ sheet: vocalScore(data) })
  } catch {
    globalThis.postMessage({ error: true })
  }
}
