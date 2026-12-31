import type { ShortClip } from './render'
import { rate } from '../listening/levels'

export function buffer(pcm: Float32Array) {
  const out = new AudioBuffer({ length: pcm.length / 2, sampleRate: rate, numberOfChannels: 2 })
  for (let c = 0; c < 2; c++) {
    const samples = out.getChannelData(c)
    for (let i = 0; i < samples.length; i++) samples[i] = pcm[2 * i + c]!
  }
  return out
}

// A、B 与伴奏从同一采样帧起播。切换时只交叉淡化琴声，伴奏和游标保持原位。
type Tracks = Pick<ShortClip, 'reference' | 'candidate' | 'band'> & {
  voice?: Float32Array
  other?: Float32Array
}
export function createAudition(clip: Tracks, reversed: boolean, volume: number, end: () => void) {
  const audio = new AudioContext()
  const tracks = reversed ? [clip.candidate, clip.reference] : [clip.reference, clip.candidate]
  // 复核时人声单独试听，不叠加到原谱、建议版或伴奏。
  if (clip.voice) tracks.push(clip.voice)
  if (clip.voice && clip.other) tracks.push(clip.other)
  const bandIndex = tracks.length
  if (clip.band) tracks.push(clip.band)
  const parts = tracks.map(buffer)
  const master = audio.createGain()
  master.connect(audio.destination)
  const levels = parts.map(() => {
    const level = audio.createGain()
    level.connect(master)
    return level
  })
  let sources: AudioBufferSourceNode[] = []
  let offset = 0,
    anchor = 0
  const position = () =>
    sources.length ? offset + Math.max(0, audio.currentTime - anchor) : offset
  const level = Math.min(1, volume / 0.65)
  function mix(choice: number, band: boolean) {
    const now = audio.currentTime
    levels.forEach((node, i) => {
      const value = Number(i === bandIndex ? band && choice < 2 : choice === i)
      node.gain.cancelAndHoldAtTime(now)
      node.gain.linearRampToValueAtTime(value, now + 0.015)
    })
  }
  function pause() {
    if (!sources.length) return offset
    offset = Math.min(parts[0]!.duration, position())
    const now = audio.currentTime
    master.gain.cancelAndHoldAtTime(now)
    master.gain.linearRampToValueAtTime(0, now + 0.008)
    for (const part of sources) {
      part.onended = null
      part.stop(now + 0.009)
    }
    sources = []
    return offset
  }
  async function play(choice: number, band: boolean) {
    await audio.resume()
    if (audio.state !== 'running') throw new Error('试听输出不可用')
    pause()
    if (offset >= parts[0]!.duration - 0.01) offset = 0
    anchor = audio.currentTime + 0.02
    mix(choice, band)
    const endAt = anchor + parts[0]!.duration - offset
    master.gain.setValueAtTime(0, anchor)
    master.gain.linearRampToValueAtTime(level, anchor + 0.005)
    master.gain.setValueAtTime(level, endAt - 0.005)
    master.gain.linearRampToValueAtTime(0, endAt)
    sources = parts.map((part, i) => {
      const source = audio.createBufferSource()
      source.buffer = part
      source.connect(levels[i]!)
      source.start(anchor, offset)
      return source
    })
    sources[0]!.onended = () => {
      sources = []
      offset = 0
      end()
    }
  }
  return {
    play,
    pause,
    mix,
    position,
    rewind() {
      pause()
      offset = 0
    },
    close() {
      pause()
      void audio.close()
    },
  }
}
