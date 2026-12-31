import type { EnhancementTask } from './enhanceCore'
import EnhanceWorker from './enhance.worker?worker&inline'
import moduleUrl from '../../assets/Enhance.wasm?url'

// 每次仅处理一个请求。任务独占 pcm，成功时将转回的缓冲区放回 task.pcm。
// 取消时连同 WASM 内存一起释放，保留页面上的原谱。
export function runEnhancement(task: EnhancementTask, signal: AbortSignal) {
  const bytes = task.pcm.byteLength
  return new Promise<unknown>((resolve, reject) => {
    signal.throwIfAborted()
    const failed = new Error('网页增强未完成，请重试、改用桌面工具或继续使用原谱。')
    let worker: Worker
    function stop() {
      signal.removeEventListener('abort', cancel)
      clearTimeout(timer)
      worker?.terminate()
    }
    function cancel() {
      stop()
      reject(signal.reason)
    }
    function fail() {
      stop()
      reject(failed)
    }
    const timer = setTimeout(fail, 90000)
    try {
      worker = new EnhanceWorker()
      signal.addEventListener('abort', cancel, { once: true })
      worker.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (
          !data ||
          typeof data !== 'object' ||
          !('rows' in data) ||
          !Array.isArray(data.rows) ||
          !('pcm' in data) ||
          !(data.pcm instanceof ArrayBuffer) ||
          data.pcm.byteLength !== bytes
        )
          return fail()
        task.pcm = data.pcm
        stop()
        resolve(data.rows)
      }
      worker.onerror = worker.onmessageerror = fail
      // 演奏室按需加载同源模块。单文件转谱工具由 Vite 内联为 data URL。
      const url = new URL(moduleUrl, location.href).href
      worker.postMessage({ task, url }, [task.pcm])
    } catch {
      fail()
    }
  })
}
