import { blockFrames, rate } from '../../host/meter'
import { buffer } from '../compare/playback/player'

// 所有分轨对齐同一个时钟。只预取接下来的几秒，定位和暂停会使早先的读取过期。
export function playTracks(
  frames: number,
  channels: number,
  output: number,
  read: (index: number) => Promise<Float32Array[] | null>,
  end: () => void,
  fail: () => void,
  protect = false,
) {
  const duration = frames / rate
  const audio = new AudioContext()
  const parts = Array.from({ length: channels }, () => audio.createGain())
  const master = audio.createGain()
  master.gain.value = 0
  if (protect) {
    const reduce = audio.createGain()
    reduce.gain.value = 0.25
    const limiter = audio.createWaveShaper()
    limiter.curve = Float32Array.from({ length: 8193 }, (_, i) => {
      const x = (i - 4096) / 1024
      return Math.abs(x) <= 0.93
        ? x
        : Math.sign(x) * (0.93 + 0.065 * Math.tanh((Math.abs(x) - 0.93) / 0.065))
    })
    master.connect(reduce).connect(limiter).connect(audio.destination)
  } else master.connect(audio.destination)
  parts.forEach((node) => {
    node.gain.value = 0
    node.connect(master)
  })
  const sources = new Set<AudioBufferSourceNode>()
  let anchor = 0,
    offset = 0,
    revision = 0,
    running = false,
    closed = false
  let pending = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  function mix(values: number[]) {
    const now = audio.currentTime
    parts.forEach((node, i) => {
      const target = values[i] ?? 0
      node.gain.cancelAndHoldAtTime(now)
      node.gain.linearRampToValueAtTime(target, now + 0.015)
    })
  }
  function position() {
    return running ? Math.min(duration, offset + Math.max(0, audio.currentTime - anchor)) : offset
  }
  function pause() {
    revision++
    clearTimeout(timer)
    offset = position()
    running = false
    const now = audio.currentTime
    master.gain.cancelAndHoldAtTime(now)
    master.gain.linearRampToValueAtTime(0, now + 0.006)
    for (const node of sources) {
      node.onended = null
      node.stop(now + 0.008)
    }
    sources.clear()
    return offset
  }
  async function get(index: number, token: number) {
    const task = pending.then(() => (token === revision ? read(index) : null))
    pending = task.then(
      () => {},
      () => {},
    )
    const data = await task
    if (token !== revision) return
    if (!data) throw new Error('无法读取分轨音频')
    return data.map(buffer)
  }
  function queue(group: AudioBuffer[], index: number, token: number) {
    const start = index * blockFrames
    const frame = Math.max(start, Math.round(offset * rate))
    const when = anchor + frame / rate - offset
    if (when < audio.currentTime) throw new Error('音频缓冲不足')
    group.forEach((data, i) => {
      const source = audio.createBufferSource()
      sources.add(source)
      source.buffer = data
      source.connect(parts[i]!)
      source.onended = () => {
        sources.delete(source)
        if (i === 0 && start + data.length === frames && token === revision) {
          offset = 0
          running = false
          end()
        }
      }
      source.start(when, (frame - start) / rate)
    })
  }
  async function fill(index: number, token: number) {
    if (token !== revision || index * blockFrames >= frames) return
    const wait = (index * blockFrames) / rate - position() - 4
    if (wait > 0.025) {
      timer = setTimeout(() => void fill(index, token), wait * 1000)
      return
    }
    try {
      const data = await get(index, token)
      if (!data || token !== revision) return
      queue(data, index, token)
      void fill(index + 1, token)
    } catch {
      if (token === revision) {
        pause()
        fail()
      }
    }
  }
  async function play(values: number[]) {
    if (closed) return
    pause()
    const token = revision
    mix(values)
    await audio.resume()
    if (token !== revision) return
    if (audio.state !== 'running') throw new Error('分轨试听输出不可用')
    if (offset > duration - 0.05) offset = 0
    offset = Math.round(offset * rate) / rate
    const first = Math.floor(Math.round(offset * rate) / blockFrames)
    const head = await get(first, token)
    if (!head || token !== revision) return
    const next = first + 1
    const closeToEdge = (next * blockFrames) / rate - offset < 0.65
    const second = closeToEdge && next * blockFrames < frames ? await get(next, token) : undefined
    if (token !== revision) return
    anchor = audio.currentTime + 0.055
    const stop = anchor + duration - offset
    const fade = Math.min(0.006, (stop - anchor) / 2)
    master.gain.cancelScheduledValues(anchor)
    master.gain.setValueAtTime(0, anchor)
    master.gain.linearRampToValueAtTime(output, anchor + fade)
    master.gain.setValueAtTime(output, stop - fade)
    master.gain.linearRampToValueAtTime(0, stop)
    running = true
    queue(head, first, token)
    if (second) queue(second, next, token)
    void fill(second ? next + 1 : next, token)
  }
  function seek(to: number) {
    pause()
    offset = Math.max(0, Math.min(duration, to))
  }
  return {
    play,
    pause,
    mix,
    position,
    seek,
    rewind: () => seek(0),
    close() {
      pause()
      closed = true
      void audio.close()
    },
  }
}
