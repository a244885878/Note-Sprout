import { draft, vocalScore, type Stems } from './vocalScore'
import { preludeBars } from './intro'
import { verificationRanges, type Span } from './keyEvidence'
import { analysisVersion } from './version'

type Input = Stems & { detector: string }

type Detector = {
  estimate: (pcm: Float32Array, deadline: number) => Promise<Float32Array>
  verifyKeys: (
    voice: Float32Array,
    harmony: Float32Array,
    singing: Span[],
    instrumental: Span[],
    deadline: number,
  ) => Promise<Pick<Stems, 'voiceModel' | 'harmonyModel'>>
}

async function optional<T>(fn: () => Promise<T>, ms: number) {
  if (ms <= 0) return
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      fn(),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ms)
      }),
    ])
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

globalThis.onmessage = async ({ data }: MessageEvent<Input>) => {
  try {
    // 同一个 Worker 内按需加载两个本机模型。额外核对与基频分析共用
    // 等待预算，慢设备或缺少某个模型时仍保留已完成的分轨和谱面。
    const deadline = performance.now() + 20000
    const source = data.detector + '?v=' + analysisVersion
    const result = await optional(async () => {
      const detector: Detector = await import(/* @vite-ignore */ source)
      return { detector, detected: await detector.estimate(data.voice, deadline) }
    }, deadline - performance.now())
    data.detected = result?.detected
    const take = draft(data)
    if (result && take.line.length) {
      const step = 30 / take.bpm
      const opening = preludeBars(data.voice, take.line, step) * step * 8
      const { singing, instrumental } = verificationRanges(take.line, take.bpm, opening)
      if (singing.length || instrumental.length) {
        const maps = await optional(
          () =>
            result.detector.verifyKeys(data.voice, data.harmony, singing, instrumental, deadline),
          deadline - performance.now(),
        )
        if (maps) Object.assign(data, maps)
      }
    }
    globalThis.postMessage({ sheet: vocalScore(data, take) })
  } catch {
    globalThis.postMessage({ error: true })
  }
}
