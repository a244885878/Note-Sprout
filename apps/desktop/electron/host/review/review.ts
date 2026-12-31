import { utilityProcess } from 'electron'
import { join } from 'node:path'
import { isReview, reviewLength } from './reviewRequest'

let pending: { id: number; stop: () => void } | undefined

export function cancelReview(id?: number) {
  if (pending && (id === undefined || id === pending.id)) pending.stop()
}

// 取消是正常结束，不能因取消而再次启动网页复核。子进程异常则允许原流程恢复。
export function requestReview(input: unknown): Promise<Int32Array | null> {
  if (!isReview(input)) throw new Error('人声复核输入无效')
  const { id, mode, pcm, notes } = input
  const length = reviewLength(input)
  cancelReview()
  const child = utilityProcess.fork(join(__dirname, 'analyze.js'), [], {
    serviceName: '音芽人声复核',
    stdio: 'ignore',
  })
  return new Promise((resolve, reject) => {
    let done = false
    function finish(output?: unknown) {
      if (done) return
      done = true
      clearTimeout(timer)
      pending = undefined
      if (child.pid) child.kill()
      if (output === 'cancelled') resolve(null)
      else if (output instanceof Int32Array && output.length === length) resolve(output)
      else reject(new Error('原生复核未完成'))
    }
    pending = { id, stop: () => finish('cancelled') }
    const timer = setTimeout(finish, mode === 'contour' ? 240000 : 90000)
    child.once('message', finish)
    child.once('error', () => finish())
    child.once('exit', () => finish())
    child.once('spawn', () => {
      if (done) {
        child.kill()
        return
      }
      try {
        child.postMessage({ id, mode, pcm, notes })
      } catch {
        finish()
      }
    })
  })
}
