import { previewBytes, type PreviewNote, type Recording } from '../../host/preview/previewRequest'
import { ClipError } from '../compare/listening/levels'
import {
  pick,
  available,
  insert,
  type Layout,
  type Slot,
  type SampleEntry,
} from '../../host/samples'

export type Sample = SampleEntry
export type Bank = Layout<Sample>
const pitches = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
export const keyName = (key: number) => pitches[key % 12]! + (Math.floor(key / 12) - 1)

export function identify(name: string, keyUp = false): Slot {
  if (keyUp) {
    const up = /^([A-G]#?[0-8])up\.(wav|flac)$/i.exec(name)
    if (!up) throw new ClipError('松键录音请用音名加 up 命名，如 C4up.wav。')
    return identify(up[1] + 'v1.' + up[2])
  }
  const parts = /^([A-G]#?)([0-8])v([1-9]|1[0-6])(?:r([1-8]))?\.(?:wav|flac)$/i.exec(name)
  if (parts) {
    const pitch = pitches.indexOf(parts[1]!.toUpperCase())
    const key = pitch + 12 * (1 + Number(parts[2]))
    if (pitch >= 0 && key >= 21 && key <= 108)
      return { key, layer: Number(parts[3]), ...(parts[4] ? { take: Number(parts[4]) } : {}) }
  }
  throw new ClipError('请用音名和力度档命名，如 C4v5.wav。同档多次录音可加 r1 至 r8。')
}

export function group<T extends Slot>(samples: T[], keyUp = false) {
  const bank: Layout<T> = new Map()
  for (const item of [...samples].sort((a, b) => a.key - b.key)) {
    if (keyUp && bank.has(item.key)) throw new ClipError(keyName(item.key) + ' 的松键录音重复了。')
    if (!insert(bank, item))
      throw new ClipError(
        keyName(item.key) +
          ' 的第 ' +
          item.layer +
          ' 档录音重复了。同档不同录音请加 r1、r2 等序号。',
      )
  }
  if (
    !keyUp &&
    ![...bank.values()].some((row) => row.length > 1 || row.some((takes) => takes.length > 1))
  )
    throw new ClipError('请为同一个琴键选择不同力度或同一力度的多次录音。')
  return bank
}

export function trialKeys(bank: Bank, rotate = false, keyUp = false) {
  if (keyUp) return [...bank.keys()]
  return [...bank.keys()].filter((key) => {
    const row = bank.get(key)!
    return rotate ? row.some((takes) => takes.length > 1) : row.length > 1
  })
}
// 优先试听录音最齐全、靠近中央 C 的琴键。
export function defaultKey(samples?: Bank, rotate = false, keyUp = false) {
  if (!samples) return 69
  const count = (key: number) =>
    rotate ? Math.max(...samples.get(key)!.map((t) => t.length)) : samples.get(key)!.length
  return (
    trialKeys(samples, rotate, keyUp).sort(
      (a, b) => count(b) - count(a) || Math.abs(a - 60) - Math.abs(b - 60),
    )[0] ?? 69
  )
}

export function repeatOptions(bank: Bank, midi: number) {
  const row = bank.get(midi) ?? []
  return row.flatMap((takes, i) =>
    takes.length > 1
      ? [
          {
            label: '第 ' + takes[0]!.layer + ' 档 · ' + takes.length + ' 次',
            value: Math.floor(((i + 0.5) * 128) / row.length),
          },
        ]
      : [],
  )
}

export function layered(
  bank: Bank,
  events: PreviewNote[],
  touches: number[],
  fixed = false,
  rotate = false,
  keyUp = false,
) {
  const recordings: Recording[] = []
  const indexes = new Map<Sample, number>()
  const turns = rotate ? new Map<number, number>() : undefined
  let bytes = 0,
    covered = 0,
    alternated = 0
  const notes = events.map((note, i) => {
    const touch = fixed ? 64 : touches[i]!
    const sample = pick(bank, note.midi, touch, turns)
    if (
      !sample ||
      (!keyUp &&
        !available(note.offset, note.midi, sample.key, sample.pcm.length / (sample.channels * 2)))
    )
      return note
    covered++
    if (rotate && sample !== pick(bank, note.midi, touch)) alternated++
    let recording = indexes.get(sample)
    if (recording === undefined) {
      bytes += sample.pcm.byteLength
      if (bytes > previewBytes) throw new ClipError('这段使用的采样超过 64 MB，请换一个起点。')
      recording = recordings.length
      recordings.push({ key: sample.key, pcm: sample.pcm, channels: sample.channels })
      indexes.set(sample, recording)
    }
    return { ...note, recording }
  })
  if (!covered) throw new ClipError('这段不在采样音域内，请换一段或使用试键。')
  if (rotate && !alternated)
    throw new ClipError('这段没有同键同力度的重复触键，请换一段或选「同键连击」。')
  return { recordings, notes, covered, alternated }
}

export function describe(bank: Bank) {
  const rows = [...bank.values()]
  const min = Math.min(...rows.map((r) => r.length)),
    max = Math.max(...rows.map((r) => r.length))
  const takes = Math.max(...rows.flat().map((r) => r.length))
  return (
    bank.size +
    ' 个音高 · ' +
    (min === max ? min : min + '–' + max) +
    ' 档力度' +
    (takes > 1 ? ' · 每档最多 ' + takes + ' 次' : '')
  )
}
