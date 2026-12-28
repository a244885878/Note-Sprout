// 每次复核独占一个 Worker。主线程保留的录音用于试听，分析线程只收到一份副本。
export function runWorker<T>(
  create: () => Worker,
  input: object,
  buffer: ArrayBuffer,
  signal: AbortSignal,
  error: string,
  read: (result: unknown) => T,
) {
  return new Promise<T>((resolve, reject) => {
    signal.throwIfAborted()
    const worker = create()
    const timer = setTimeout(fail, 90000)
    function stop() {
      worker.terminate()
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
    }
    function cancel() {
      stop()
      reject(signal.reason)
    }
    function fail() {
      stop()
      reject(new Error(error))
    }
    signal.addEventListener('abort', cancel, { once: true })
    worker.onerror = worker.onmessageerror = fail
    worker.onmessage = ({ data }: MessageEvent<unknown>) => {
      try {
        const value = read(data)
        stop()
        resolve(value)
      } catch {
        fail()
      }
    }
    try {
      worker.postMessage(input, [buffer])
    } catch {
      fail()
    }
  })
}
