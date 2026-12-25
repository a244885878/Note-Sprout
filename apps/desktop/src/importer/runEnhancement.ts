import type { EnhancementTask } from './enhanceCore'

// 每次仅处理一个请求。取消时连同 WASM 内存一起释放，保留页面上的原谱。
export function runEnhancement(task: EnhancementTask, signal: AbortSignal) {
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
      worker = new Worker(new URL('./enhance.worker.ts', import.meta.url), { type: 'module' })
      signal.addEventListener('abort', cancel, { once: true })
      worker.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (!Array.isArray(data)) return fail()
        stop()
        resolve(data)
      }
      worker.onerror = worker.onmessageerror = fail
      worker.postMessage(task, [task.pcm])
    } catch {
      fail()
    }
  })
}
