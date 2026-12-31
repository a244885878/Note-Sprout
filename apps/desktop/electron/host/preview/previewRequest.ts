import type { Strike } from '../bridge'
import { isPiano, type Piano } from '../piano'

export type Recording = { key: number; channels: number; pcm: Uint8Array }
export type PreviewNote = Omit<Strike, 'id' | 'manual'> & { recording?: number }
export type Preview = {
  frames: number
  notes: PreviewNote[]
  piano?: Piano
  recordings?: Recording[]
  keyUp?: boolean
}
const valid = (n: unknown, min: number, max: number) =>
  typeof n === 'number' && n >= min && n <= max
const layers = new Set(['piano', 'gentle', 'normal', 'firm'])
const backingTones = new Set(['epiano', 'bass', 'kick', 'snare', 'hat'])
export const sampleLimit = 6 * 24000
export const maxDistance = 2
export const previewBytes = 64 * 1024 * 1024

export function validRecording(data: Recording) {
  if (
    !data ||
    !Number.isInteger(data.key) ||
    !valid(data.key, 21, 108) ||
    (data.channels !== 1 && data.channels !== 2) ||
    !(data.pcm instanceof Uint8Array)
  )
    return false
  const frames = data.pcm.length / (2 * data.channels)
  return (
    Number.isInteger(frames) &&
    valid(frames, 2400, sampleLimit) &&
    data.pcm.byteLength === data.pcm.buffer.byteLength
  )
}

// 每次只离线渲染一个短片段，含预滚与余音。进程间不接受文件路径或任意演奏命令。
export function isPreview(input: unknown): input is Preview {
  if (!input || typeof input !== 'object') return false
  const { frames, notes, piano, recordings = [], keyUp = false } = input as Preview
  if (
    typeof keyUp !== 'boolean' ||
    (keyUp && (!recordings?.length || (piano !== undefined && piano !== 'original'))) ||
    !Array.isArray(recordings) ||
    recordings.length > 256 ||
    (piano !== undefined && !isPiano(piano)) ||
    !Number.isInteger(frames) ||
    !valid(frames, 1, 16 * 48000) ||
    !Array.isArray(notes) ||
    !notes.length ||
    notes.length > 1024
  )
    return false
  let bytes = 0
  const keys = new Set<number>()
  for (const data of recordings) {
    if (!validRecording(data)) return false
    if (keyUp && (keys.has(data.key) || data.pcm.length > 2 * data.channels * 8400)) return false
    keys.add(data.key)
    bytes += data.pcm.byteLength
    if (bytes > previewBytes) return false
  }
  const used = new Set<number>()
  let previous = 0
  for (const n of notes) {
    if (
      !n ||
      (!layers.has(n.tone) &&
        !(
          backingTones.has(n.tone) &&
          !recordings.length &&
          piano === undefined &&
          n.tail === undefined
        )) ||
      !Number.isInteger(n.midi) ||
      !valid(n.midi, 21, 108) ||
      !valid(n.at, previous, frames / 48000) ||
      Math.round(n.at * 48000) >= frames ||
      !valid(n.duration, 0.001, 3600) ||
      !valid(n.offset, 0, 3600) ||
      (n.tail !== undefined &&
        (!valid(n.tail, 0.11, 1.2) ||
          recordings.length > 0 ||
          n.recording !== undefined ||
          piano !== 'original')) ||
      !valid(n.velocity, 0, 127)
    )
      return false
    if (n.recording !== undefined) {
      if (
        !Number.isInteger(n.recording) ||
        !valid(n.recording, 0, recordings.length - 1) ||
        Math.abs(recordings[n.recording]!.key - n.midi) > maxDistance
      )
        return false
      used.add(n.recording)
    }
    previous = n.at
  }
  return used.size === recordings.length
}

// 转发给独立进程前只保留受支持的音符字段。整曲与短片段共用，避免遗漏踏板等新参数。
export function previewFields({
  tone,
  midi,
  at,
  duration,
  offset,
  velocity,
  recording,
  tail,
}: PreviewNote): PreviewNote {
  return { tone, midi, at, duration, offset, velocity, recording, tail }
}
