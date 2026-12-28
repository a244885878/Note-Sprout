import { blockFrames, rate } from '../../host/meter'
import { accompaniment } from './levels'
import { buffer } from './player'
import type { WholeClip } from './whole'

// 每个源只承载两秒。三个声部在同一音频时钟安排下一块，播放中只调增益。
// 暂停、定位与失焦使进行中的读取过期，快速重选也只向主进程提交一个读取。
export function streamPlayer(
  clip: WholeClip,
  reversed: boolean,
  volume: number,
  end: () => void,
  fail: () => void,
) {
  const audio = new AudioContext()
  const parts = [audio.createGain(), audio.createGain(), audio.createGain()]
  const master = audio.createGain()
  master.gain.value = 0
  master.connect(audio.destination)
  parts.forEach((node) => {
    node.gain.value = 0
    node.connect(master)
  })
  const output = Math.min(1, volume / 0.65) * clip.values.gain
  const sources = new Set<AudioBufferSourceNode>()
  let anchor = 0,
    offset = 0,
    revision = 0,
    running = false,
    closed = false
  let pending = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  function mix(choice: number, band: boolean) {
    const index = reversed ? 1 - choice : choice
    const now = audio.currentTime
    parts.forEach((node, i) => {
      const target = i === 2 ? Number(band) : i === index ? (i === 1 ? clip.values.trim : 1) : 0
      node.gain.cancelAndHoldAtTime(now)
      node.gain.linearRampToValueAtTime(target, now + 0.015)
    })
  }
  function position() {
    return running
      ? Math.min(clip.duration, offset + Math.max(0, audio.currentTime - anchor))
      : offset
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
    const task = pending.then(() => (token === revision ? clip.whole.read(index) : null))
    pending = task.then(
      () => {},
      () => {},
    )
    const data = await task
    if (token !== revision) return
    if (!data) throw new Error('无法读取整曲音频')
    const values = [buffer(data.reference), buffer(data.candidate)]
    if (clip.band)
      values.push(
        buffer(accompaniment(clip.band, (index * blockFrames) / rate, data.reference.length / 2)),
      )
    return values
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
        if (i === 0 && start + data.length === clip.whole.frames && token === revision) {
          offset = 0
          running = false
          end()
        }
      }
      source.start(when, (frame - start) / rate)
    })
  }
  async function fill(index: number, token: number) {
    if (token !== revision || index * blockFrames >= clip.whole.frames) return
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
  async function play(choice: number, band: boolean) {
    if (closed) return
    pause()
    const token = revision
    mix(choice, band)
    await audio.resume()
    if (token !== revision) return
    if (audio.state !== 'running') throw new Error('整曲试听输出不可用')
    if (offset > clip.duration - 0.05) offset = 0
    offset = Math.round(offset * rate) / rate
    const first = Math.floor(Math.round(offset * rate) / blockFrames)
    const head = await get(first, token)
    if (!head || token !== revision) return
    const next = first + 1
    const closeToEdge = (next * blockFrames) / rate - offset < 0.65
    const second =
      closeToEdge && next * blockFrames < clip.whole.frames ? await get(next, token) : undefined
    if (token !== revision) return
    anchor = audio.currentTime + 0.055
    const stop = anchor + clip.duration - offset
    master.gain.setValueAtTime(0, anchor)
    master.gain.linearRampToValueAtTime(output, anchor + 0.006)
    master.gain.setValueAtTime(output, stop - 0.006)
    master.gain.linearRampToValueAtTime(0, stop)
    running = true
    queue(head, first, token)
    if (second) queue(second, next, token)
    void fill(second ? next + 1 : next, token)
  }
  function seek(to: number) {
    pause()
    offset = Math.max(0, Math.min(clip.duration, to))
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
