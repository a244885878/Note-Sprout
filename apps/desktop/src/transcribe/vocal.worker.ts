import { vocalScore, type Stems } from './vocalScore'

type Input = Stems & { detector: string }

// 本地分轨和历史曲目复用相同的评估流程。资源离线或浏览器不支持模型时，
// 周期与谐波估计仍能输出谱面；不能因为音高模型加载失败而丢掉已经分好的伴奏。
async function estimate(url: string, voice: Float32Array) {
  const module: { estimate: (pcm: Float32Array) => Promise<Float32Array> } = await import(
    /* @vite-ignore */ url
  )
  return module.estimate(voice)
}

globalThis.onmessage = async ({ data }: MessageEvent<Input>) => {
  try {
    const detected = await Promise.race([
      estimate(data.detector, data.voice).catch(() => undefined),
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 20000)),
    ])
    globalThis.postMessage({ sheet: vocalScore({ ...data, detected }) })
  } catch {
    globalThis.postMessage({ error: true })
  }
}
