import { utilityProcess } from 'electron'
import { join } from 'node:path'
import { isPreview } from './previewRequest'

let cancel: (() => void) | undefined

export function cancelPreview() {
  cancel?.()
}

export function requestPreview(input: unknown): Promise<Float32Array> {
  if (!isPreview(input)) throw new Error('试听片段格式有误')
  const { frames } = input
  cancelPreview()
  // 分析和实时输出不能共用 native 模块的全局设备状态。
  const child = utilityProcess.fork(join(__dirname, 'render.js'), [], {
    serviceName: '音芽钢琴对照',
    stdio: 'ignore',
  })
  return new Promise((resolve, reject) => {
    let done = false
    function finish(message?: unknown) {
      if (done) return
      done = true
      clearTimeout(timeout)
      cancel = undefined
      if (child.pid) child.kill()
      if (message instanceof Float32Array && message.length === frames * 2) resolve(message)
      else reject(new Error('钢琴对照已取消或渲染失败'))
    }
    cancel = () => finish()
    const timeout = setTimeout(() => finish(), 20000)
    child.once('exit', () => finish())
    child.once('message', finish)
    child.once('error', () => finish())
    child.once('spawn', () => {
      if (done) {
        child.kill()
        return
      }
      const notes = input.notes.map(
        ({ tone, midi, at, duration, offset, velocity, tail, recording }) => ({
          tone,
          midi,
          at,
          duration,
          offset,
          velocity,
          tail,
          recording,
        }),
      )
      const recordings = input.recordings?.map(({ key, channels, pcm }) => ({ key, channels, pcm }))
      try {
        child.postMessage({ frames, notes, piano: input.piano, recordings, keyUp: input.keyUp })
      } catch {
        finish()
      }
    })
  })
}
