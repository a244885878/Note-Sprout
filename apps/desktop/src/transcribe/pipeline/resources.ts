export type Download = { received: number; total: number }
export type PitchResources = { runtime: ArrayBuffer; swift?: ArrayBuffer; basic?: ArrayBuffer }
export type RetryProgress = Download | { ready: true }

// 主线程在工作线程停止响应时终止整次分析，不接收未完成的谱面。
export const analysisTimeout = 180000

// 在线转谱页在 downloads 下。初次分轨和保留伴奏的复核都从应用目录取资源。
export function analysisResource(path: string) {
  const page = new URL(location.href)
  const converter = page.pathname.endsWith('/downloads/NoteSprout-Converter.html')
  return new URL(converter ? '../' + path : path, page)
}
