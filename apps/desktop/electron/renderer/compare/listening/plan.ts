import type { Song } from '../../../../src/library/catalog/catalog'
import type { PreviewNote } from '../../../host/preview/previewRequest'
import { selectSample } from '../../playback/audio'
import { ClipError, rate } from './levels'

const clipSeconds = 12

export function stamp(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}

export function scoreRange({ solo }: Song) {
  const last = solo.demo?.at(-1)
  const end = Math.ceil((last ? last.start + last.seconds : solo.totalSlots * solo.eighth) + 0.75)
  const first = solo.demo?.[0]?.start ?? (solo.notes.find((n) => !n.rest)?.start ?? 0) * solo.eighth
  const duration = Math.min(end, clipSeconds)
  const limit = end - duration
  return { initial: Math.max(0, Math.min(limit, Math.floor(first - 0.3))), duration, limit }
}

export function plan(song: Song, start: number, duration = scoreRange(song).duration) {
  const { demo, notes, eighth, pianoPedal } = song.solo
  const from = Math.max(0, start - 2)
  const until = start + duration
  const events: PreviewNote[] = []
  const indexes: number[] = []
  const touches: number[] = []
  for (const [i, note] of (demo ?? notes).entries()) {
    const timed = 'midi' in note
    if (!timed && note.rest) continue
    const at = timed ? note.start : note.start * eighth
    if (at >= until) break
    const offset = Math.max(0, from - at)
    const held = note.seconds - offset
    if (held <= 0.01) continue
    const midi = timed ? note.midi : note.key.midi
    const velocity = timed ? note.velocity : (note.velocity * held) / note.seconds
    events.push({
      ...selectSample('piano', midi, velocity, timed ? note.expression : undefined),
      midi,
      at: Math.max(0, at - from),
      offset,
      duration: held + (timed ? 0 : (pianoPedal?.[i] ?? 0)),
    })
    indexes.push(i)
    touches.push(velocity)
  }
  const frames = Math.round((until - from) * rate)
  const skip = Math.round((start - from) * rate)
  if (!events.some((n) => n.at + n.duration > start - from))
    throw new ClipError('这段没有主奏，请换一个起点。')
  return { frames, skip, events, indexes, touches }
}

export function heldKey(midi: number): ReturnType<typeof plan> {
  const events = [
    {
      ...selectSample('piano', midi, 70, undefined, undefined, true),
      midi,
      at: 0.25,
      offset: 0,
      duration: 5,
    },
  ]
  return { frames: 6 * rate, skip: 0, events, indexes: [], touches: [70] }
}

export function velocityKeys(midi: number, repeat?: number): ReturnType<typeof plan> {
  const touches = repeat === undefined ? [25, 45, 65, 85, 105, 122] : Array<number>(8).fill(repeat)
  const events = touches.map((velocity, i) => ({
    ...selectSample('piano', midi, velocity, undefined, undefined, true),
    midi,
    at: 0.25 + i * (repeat === undefined ? 0.9 : 0.68),
    duration: repeat === undefined ? 0.7 : 0.48,
    offset: 0,
  }))
  return { frames: 6 * rate, skip: 0, events, indexes: [], touches }
}

export function releaseKeys(midi: number): ReturnType<typeof plan> {
  const events = [0.18, 0.6, 1.9].map((duration, i) => ({
    ...selectSample('piano', midi, 70, undefined, undefined, true),
    midi,
    at: [0.25, 1.4, 3.1][i]!,
    duration,
    offset: 0,
  }))
  return { frames: 6 * rate, skip: 0, events, indexes: [], touches: [70, 70, 70] }
}

export function pedalKeys(midi: number): ReturnType<typeof plan> {
  const events = [0.2, 1.95, 3.7].map((at) => ({
    ...selectSample('piano', midi, 72, undefined, undefined, true),
    midi,
    at,
    duration: 0.4,
    offset: 0,
  }))
  return { frames: 6 * rate, skip: 0, events, indexes: [], touches: [72, 72, 72] }
}

export function resonanceKeys(midi: number): ReturnType<typeof plan> {
  const touches = [86, 86, 86, 86, 60]
  const events = [0.2, 1.75, 2.04, 2.33, 4.1].map((at, i) => ({
    ...selectSample('piano', midi, touches[i]!, undefined, undefined, true),
    midi,
    at,
    duration: 0.16,
    offset: 0,
  }))
  return { frames: 6 * rate, skip: 0, events, indexes: [], touches }
}
