import url from '../assets/Grand.bin?url'
import type { Zone } from './instrument'

const layers = ['gentle', 'normal', 'firm'] as const
export type Layer = (typeof layers)[number]
type Bank = { index: Record<Layer, Zone[]>; pcm: DataView }
let bank: Bank | undefined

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
// 不提前展开 33 段浮点波形。完整核对两声道长度后才让所有播放器切换。
async function load(signal: AbortSignal) {
  const response = await fetch(url, { signal, mode: 'same-origin' })
  if (!response.ok) return false
  const bytes = await response.arrayBuffer()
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
  bank = { index, pcm }
  return true
}

function request() {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  const ready = load(controller.signal)
    .catch(() => false)
    .finally(() => {
      clearTimeout(timer)
      if (pending?.controller === controller) pending = undefined
    })
  return { controller, ready, users: 0 }
}
let pending: ReturnType<typeof request> | undefined
const tried = new WeakSet<AbortSignal>()

// 导入、旧谱复核和试听共享一次下载。最后一个使用者取消才停止请求，失败后可重试。
export async function prepareGrand(signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (bank) return true
  // 同一次选曲中，旧谱复核和随后启播用同一个 signal。若前者已超时，
  // 不为启播再等一次；重新选曲会带来新的 signal，可以重新尝试。
  if (signal) {
    if (!pending && tried.has(signal)) return false
    tried.add(signal)
  }
  const task = (pending ??= request())
  task.users++
  return new Promise<boolean>((resolve, reject) => {
    const cancel = () => {
      if (!--task.users) {
        task.controller.abort()
        if (pending === task) pending = undefined
      }
      reject(signal!.reason)
    }
    signal?.addEventListener('abort', cancel, { once: true })
    void task.ready.then((ok) => {
      signal?.removeEventListener('abort', cancel)
      resolve(ok)
    })
  })
}
