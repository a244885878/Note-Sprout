import url from '../../assets/Grand.bin?url'
import type { Zone } from '../tones/instrument'

const layers = ['gentle', 'normal', 'firm'] as const
export type Layer = (typeof layers)[number]
type Bank = { index: Record<Layer, Zone[]>; pcm: DataView }
let bank: Bank | undefined
let buffered: Bank | undefined
let reload = false
const sampleBytes = 6_021_303
const sampleDigest = 'b58124489da0246fbdb650faf10040655422eb186898c646cd5a0f18e82759c7'
const waitMs = 15000
type Progress = (received: number, total: number) => void

// 晚到的采样留给下次启播。播放器在开始一遍演奏时固定这一选择。
export function activateGrand() {
  bank ??= buffered
  return !!bank
}

export function usesGrand(track?: readonly { expression?: { backingDb?: number } }[]) {
  return !!track?.some((note) => note.expression?.backingDb !== undefined)
}

// 分轨人声每次只播放一档真实击弦。相邻音区最多移两个半音。
// 尚未加载、断网、超出采样音域时用内置的全键盘钢琴。
export function grandLayer(midi: number, strength: number): Layer | undefined {
  if (!bank || midi < 39 || midi > 83) return
  return strength < 57 ? 'gentle' : strength < 78 ? 'normal' : 'firm'
}

export function grandZones(layer: Layer) {
  return bank?.index[layer]
}

export function decodeGrand(audio: AudioBuffer, [, , offset, frames]: Zone) {
  const { pcm } = bank!
  for (let channel = 0; channel < 2; channel++) {
    const out = audio.getChannelData(channel)
    const from = offset + channel * frames * 2
    for (let i = 0; i < frames; i++) out[i] = pcm.getInt16(from + i * 2, true) / 32768
  }
}

// 网页只在有分轨人声时读取同源采样，转谱工具的库构建会内联为 data URL。
// 不提前展开 33 段浮点波形。完整核对两声道长度后才交给播放器。
async function load(signal: AbortSignal, receive: Progress) {
  const response = await fetch(url, {
    signal,
    mode: 'same-origin',
    cache: reload ? 'reload' : 'default',
  })
  if (!response.ok) return false
  if (!response.body) return false
  // 按未压缩的采样库大小限流。HTTP 的 Content-Length 可能是压缩后的大小。
  const target = new Uint8Array(sampleBytes)
  let received = 0
  const reader = response.body.getReader()
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value.length) continue
    if (received + value.length > target.length) {
      await reader.cancel()
      return false
    }
    target.set(value, received)
    received += value.length
    receive(received, target.length)
  }
  if (received !== target.length) return false
  const bytes = target.buffer
  signal.throwIfAborted()
  const text = new TextDecoder()
  const size = Number(text.decode(new Uint8Array(bytes, 0, 6)))
  const index = JSON.parse(text.decode(new Uint8Array(bytes, 6, size))) as Bank['index']
  const pcm = new DataView(bytes, 6 + size)
  let end = 0
  for (const layer of layers) {
    const rows = index[layer]
    if (!Array.isArray(rows) || rows.length !== 11) return false
    for (const [i, [key, hz, offset, frames, loop, tuning, channels]] of rows.entries()) {
      if (
        key !== 41 + 4 * i ||
        !Number.isFinite(hz) ||
        !(hz > 0) ||
        offset !== end ||
        channels !== 2 ||
        !Number.isSafeInteger(frames) ||
        !Number.isSafeInteger(loop) ||
        !(loop > 0 && loop < frames) ||
        !Array.isArray(tuning) ||
        !tuning.length ||
        !tuning.every(
          ([time, cents]) => Number.isFinite(time) && time >= 0 && Number.isFinite(cents),
        )
      )
        return false
      end += frames * channels * 2
    }
  }
  if (end !== pcm.byteLength) return false
  // 个别坏掉的波形字节也可能产生尖锐的瞬态，长度和分区本身检查不出来。
  if (globalThis.crypto?.subtle) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    signal.throwIfAborted()
    if (Array.from(hash, (v) => v.toString(16).padStart(2, '0')).join('') !== sampleDigest)
      return false
  }
  buffered = { index, pcm }
  return true
}

function request() {
  const controller = new AbortController()
  const listeners = new Set<Progress>()
  const expire = () => controller.abort()
  let timer = setTimeout(expire, waitMs)
  let previous = -1
  const ready = load(controller.signal, (received, total) => {
    clearTimeout(timer)
    timer = setTimeout(expire, waitMs)
    const percent = Math.floor((100 * received) / total)
    if (previous === percent) return
    previous = percent
    for (const notify of listeners) notify(received, total)
  })
    .catch(() => false)
    .then((ok) => {
      if (!controller.signal.aborted) reload = !ok
      return ok
    })
    .finally(() => {
      clearTimeout(timer)
      if (pending?.controller === controller) pending = undefined
    })
  return { controller, ready, listeners, users: 0 }
}
let pending: ReturnType<typeof request> | undefined
const tried = new WeakSet<AbortSignal>()

// 导入、旧谱复核和试听共享一次下载。最后一个使用者取消才停止请求，失败后可重试。
export async function prepareGrand(
  signal?: AbortSignal,
  { waitForDownload, onProgress }: { waitForDownload?: boolean; onProgress?: Progress } = {},
) {
  signal?.throwIfAborted()
  if (activateGrand()) return true
  // 同一次选曲中，旧谱复核和随后启播用同一个 signal。若前者已超时，
  // 不为启播再等一次；重新选曲会带来新的 signal，可以重新尝试。
  if (signal && tried.has(signal)) return false
  const task = (pending ??= request())
  task.users++
  return new Promise<boolean>((resolve, reject) => {
    let expired = false
    const notify: Progress = (received, total) => onProgress?.(received, total)
    if (onProgress) task.listeners.add(notify)
    // 新导入要用实录校准。直接演奏最多等十五秒，仍有数据就继续缓存。
    const timer = waitForDownload
      ? undefined
      : setTimeout(() => {
          expired = true
          task.listeners.delete(notify)
          if (signal) tried.add(signal)
          resolve(false)
        }, waitMs)
    const release = () => {
      clearTimeout(timer)
      task.listeners.delete(notify)
      signal?.removeEventListener('abort', cancel)
      task.users--
    }
    const cancel = () => {
      release()
      if (!task.users) {
        task.controller.abort()
        if (pending === task) pending = undefined
      }
      reject(signal!.reason)
    }
    signal?.addEventListener('abort', cancel, { once: true })
    void task.ready.then((ok) => {
      if (signal?.aborted) return
      release()
      if (expired) return
      if (!ok && signal) tried.add(signal)
      resolve(ok && activateGrand())
    })
  })
}
