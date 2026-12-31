import { demoTrack } from '../../../../src/library/score/phrasing'
import { selectSample, studio } from '../../playback/audio'
import { accompaniment, headroom, rate } from '../../compare/listening/levels'
import { plan } from '../../compare/listening/plan'
import { changeable, type Item } from '../analysis/changes'
import { type Session, vocalRate } from '../review/input'

export function soloVoice(voice: Int16Array, start: number, frames: number) {
  const pcm = new Float32Array(frames * 2)
  for (let i = 0; i < frames; i++) {
    const source = (start + i / rate) * vocalRate
    const k = Math.floor(source)
    if (k < 0) continue
    if (k >= voice.length) break
    const first = voice[k]!,
      next = voice[k + 1] ?? first
    pcm[2 * i] = pcm[2 * i + 1] = ((first + (source - k) * (next - first)) * 0.65) / 32768
  }
  return pcm
}

// 固定同一架钢琴、力度、曲首和伴奏。单次试听只改当前交界或当前音高。
export async function preview(
  session: Session,
  edge: Item,
  signal: AbortSignal,
  compareAt?: number,
) {
  const api = studio()
  if (!api) throw new Error('请在桌面端复核。')
  const { source, samples, voice, notes } = session
  const trigger = edge.kind === 'syllables' ? edge.trigger : notes[edge.index]![0]
  const start = Math.max(0, trigger / 1000 - 1.65)
  const { events, indexes, frames, skip } = plan(source.song, start, 3.6)
  const alternative = () => {
    if (edge.kind === 'syllables') {
      const demo = source.song.solo.demo!.slice()
      demo.splice(edge.index, edge.span, ...demoTrack(edge.notes, edge.curves))
      return plan({ ...source.song, solo: { ...source.song.solo, demo } }, start, 3.6).events
    }
    return events.map((event, i) => {
      const index = indexes[i]!
      if (edge.kind !== 'boundary') {
        if (index !== edge.index) return event
        const note = source.song.solo.demo![index]!
        return {
          ...event,
          ...selectSample('piano', edge.target, note.velocity, note.expression),
          midi: edge.target,
        }
      }
      if (index === edge.index - 1)
        return { ...event, duration: event.duration + (edge.stop - notes[index]![1]) / 1000 }
      if (index === edge.index) {
        const delta = (edge.start - notes[index]![0]) / 1000
        return { ...event, at: event.at + delta, duration: event.duration - delta }
      }
      return event
    })
  }
  const cancel = () => api.cancelPreview()
  signal.throwIfAborted()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const render = async (notes: typeof events) => {
      signal.throwIfAborted()
      const pcm = await api.preview({ frames, notes, piano: 'original' })
      signal.throwIfAborted()
      return pcm.subarray(skip * 2)
    }
    const reference = await render(events)
    const candidate = changeable(edge) ? await render(alternative()) : reference.slice()
    const band = samples && accompaniment(samples, start, frames - skip)
    headroom(reference, candidate, band)
    const other =
      edge.kind === 'layers' && compareAt !== undefined && edge.references.includes(compareAt)
        ? compareAt
        : undefined
    return {
      reference,
      candidate,
      band,
      voice: soloVoice(voice, start, frames - skip),
      other:
        other === undefined
          ? undefined
          : soloVoice(
              voice,
              start + (notes[other]![0] - notes[edge.index]![0]) / 1000,
              frames - skip,
            ),
    }
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
