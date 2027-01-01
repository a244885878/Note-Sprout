import { registerHooks } from 'node:module'
import type { gather } from '../../../../../electron/renderer/transcription/engine/evidence/blend.ts'

// 此文件只由离线 Node 评测进程使用。单独加载实验入口，不改动客户端源文件。
// 两个 URL 隔离模块缓存，代码结构变更导致匹配失效时直接失败。
async function load() {
  const alternate = new URL(
    '../../../../../electron/renderer/transcription/engine/evidence/blend.ts?ablation=no-similarity',
    import.meta.url,
  )
  const replacement = new URL('./unrelated.ts', import.meta.url)
  let intercepted = 0
  const handle = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === alternate.href && specifier === '../phrase/similarity.ts') {
        intercepted++
        return { url: replacement.href, shortCircuit: true }
      }
      return next(specifier, context)
    },
  })
  try {
    const mod = (await import(alternate.href)) as { gather: typeof gather }
    if (intercepted !== 1) throw new Error('相似乐句对照入口未生效')
    return mod.gather
  } finally {
    handle.deregister()
  }
}

export const withoutSimilarity = await load()
