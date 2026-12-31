import type { Studio } from '../../../host/bridge'
import { rate } from '../../../host/meter'
import { buffer } from '../../compare/playback/player'
import { lanes, type Passage, type Lane, type Levels } from '../arrangement/arrange'

export type Parts = Partial<Record<Lane, AudioBuffer>>

// 一次只启动一个短时离线渲染进程。各轨按相同的帧数裁去预滚。
export async function prepare(api: Studio, passage: Passage, signal: AbortSignal) {
  const { groups, frames, offset } = passage
  const parts: Parts = {}
  const stop = () => api.cancelPreview()
  signal.throwIfAborted()
  signal.addEventListener('abort', stop, { once: true })
  try {
    let sum = 0
    for (const lane of lanes) {
      const notes = groups[lane]
      if (!notes.length) continue
      const data = await api.preview({ frames, notes })
      signal.throwIfAborted()
      const pcm = data.subarray(offset * 2)
      let peak = 0
      for (const x of pcm) peak = Math.max(peak, Math.abs(x))
      if (!Number.isFinite(peak)) throw new Error('声部数据无效')
      if (peak > 0.00001) {
        parts[lane] = buffer(pcm)
        sum += peak
      }
    }
    if (!sum) throw new RangeError('这两小节没有可试听的声音，请调整起点。')
    return { parts, frames: frames - offset, headroom: Math.min(1, 0.94 / sum) }
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

export type Prepared = Awaited<ReturnType<typeof prepare>>
export function makePlayer(clip: Prepared, volume: number, finish: () => void) {
  const ctx = new AudioContext()
  const bus = ctx.createGain()
  bus.gain.value = 0
  bus.connect(ctx.destination)
  const gains = new Map<Lane, GainNode>()
  for (const lane of lanes) {
    if (!clip.parts[lane]) continue
    const gain = ctx.createGain()
    gain.gain.value = 0
    gain.connect(bus)
    gains.set(lane, gain)
  }
  const voices = new Set<AudioBufferSourceNode>()
  const seconds = clip.frames / rate
  let offset = 0,
    anchor = 0,
    playing = false,
    version = 0
  function mix(levels: Levels, solo?: Lane) {
    for (const [lane, node] of gains) {
      const v = solo ? Number(lane === solo) : levels[lane] / 100
      node.gain.cancelAndHoldAtTime(ctx.currentTime)
      node.gain.linearRampToValueAtTime(v, ctx.currentTime + 0.012)
    }
  }
  function position() {
    return playing ? Math.min(seconds, offset + Math.max(0, ctx.currentTime - anchor)) : offset
  }
  function pause() {
    version++
    offset = position()
    playing = false
    const t = ctx.currentTime
    bus.gain.cancelAndHoldAtTime(t)
    bus.gain.linearRampToValueAtTime(0, t + 0.006)
    for (const node of voices) {
      node.onended = null
      node.stop(t + 0.01)
    }
    voices.clear()
    return offset
  }
  async function start(levels: Levels, solo?: Lane, restart = false) {
    pause()
    const token = version
    mix(levels, solo)
    await ctx.resume()
    if (token !== version) return false
    if (ctx.state !== 'running') throw new Error('音频输出中断')
    if (restart || seconds - offset < 0.04) offset = 0
    anchor = ctx.currentTime + 0.04
    const end = anchor + seconds - offset
    const power = Math.min(1, volume / 0.65) * clip.headroom
    bus.gain.setValueAtTime(0, anchor)
    bus.gain.linearRampToValueAtTime(power, anchor + 0.006)
    bus.gain.setValueAtTime(power, end - 0.006)
    bus.gain.linearRampToValueAtTime(0, end)
    for (const [lane, gain] of gains) {
      const node = ctx.createBufferSource()
      voices.add(node)
      node.buffer = clip.parts[lane]!
      node.connect(gain)
      node.onended = () => {
        voices.delete(node)
        if (!voices.size && token === version) {
          offset = 0
          playing = false
          finish()
        }
      }
      node.start(anchor, offset)
    }
    playing = true
    return true
  }
  return {
    start,
    pause,
    mix,
    position,
    close() {
      pause()
      void ctx.close()
    },
  }
}
