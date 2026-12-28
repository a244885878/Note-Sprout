import {
  maxDistance,
  previewBytes,
  type PreviewNote,
  type Recording,
} from '../../host/previewRequest'
import { ClipError } from '../compare/levels'

export type Sample = Recording & { layer: number }
export type Bank = Map<number, Sample[]>
const pitches = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
export const keyName = (key: number) => pitches[key % 12]! + (Math.floor(key / 12) - 1)

export function identify(name: string) {
  const parts = /^([A-G]#?)([0-8])v([1-9]|1[0-6])\.(?:wav|flac)$/i.exec(name)
  if (parts) {
    const pitch = pitches.indexOf(parts[1]!.toUpperCase())
    const key = pitch + 12 * (1 + Number(parts[2]))
    if (pitch >= 0 && key >= 21 && key <= 108) return { key, layer: Number(parts[3]) }
  }
  throw new ClipError('请用音名和力度档命名单音，如 C4v5.wav 或 F#3v12.flac。')
}

export function group<T extends Pick<Sample, 'key' | 'layer'>>(samples: T[]) {
  const bank = new Map<number, T[]>()
  for (const item of [...samples].sort((a, b) => a.key - b.key || a.layer - b.layer)) {
    const row = bank.get(item.key) ?? []
    if (row.at(-1)?.layer === item.layer)
      throw new ClipError(keyName(item.key) + ' 的第 ' + item.layer + ' 档重复了，请每档只选一次。')
    row.push(item)
    bank.set(item.key, row)
  }
  if (![...bank.values()].some((row) => row.length > 1))
    throw new ClipError('请为同一个琴键选择至少两个不同力度的单音。')
  return bank
}

// 优先试听力度最齐全、靠近中央 C 的琴键。
export function defaultKey(samples?: Bank) {
  if (!samples) return 69
  return (
    [...samples].sort(
      ([a, row], [b, next]) => next.length - row.length || Math.abs(a - 60) - Math.abs(b - 60),
    )[0]?.[0] ?? 69
  )
}

// 每个音高独立使用实际拥有的档位。按轻到重排序，不要求档号连续。
// 只在本音左右两个半音内借用，缺口由原生内置琴补齐。
export function pick(bank: Bank, midi: number, touch: number) {
  for (let gap = 0; gap <= maxDistance; gap++) {
    const row = bank.get(midi - gap) ?? bank.get(midi + gap)
    if (row)
      return row[Math.min(row.length - 1, Math.floor((Math.max(0, touch) / 128) * row.length))]
  }
}

export function layered(bank: Bank, events: PreviewNote[], touches: number[], fixed = false) {
  const recordings: Recording[] = []
  const indexes = new Map<Sample, number>()
  let bytes = 0,
    covered = 0
  const notes = events.map((note, i) => {
    const sample = pick(bank, note.midi, fixed ? 64 : touches[i]!)
    if (
      !sample ||
      note.offset * 24000 * 2 ** ((note.midi - sample.key) / 12) >=
        sample.pcm.length / (sample.channels * 2)
    )
      return note
    covered++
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
  if (!covered) throw new ClipError('这段不在采样音域内，请换一段或使用力度试键。')
  return { recordings, notes, covered }
}

export function describe(bank: Bank) {
  const rows = [...bank.values()]
  const min = Math.min(...rows.map((r) => r.length)),
    max = Math.max(...rows.map((r) => r.length))
  return bank.size + ' 个音高 · ' + (min === max ? min : min + '–' + max) + ' 档力度'
}
