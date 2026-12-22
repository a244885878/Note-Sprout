import { arrange, type Chord } from '../../../apps/desktop/src/library/arrangement'
import type { Song } from '../../../apps/desktop/src/library/catalog'
import {
  fromMelody,
  practiceScore,
  type Transcription,
} from '../../../apps/desktop/src/importer/melody'
import { readMusic } from '../../../apps/desktop/src/importer/read'
import { buildSong } from '../../../apps/desktop/src/importer/definition'
import { readSequence } from '../../../apps/desktop/src/notation/read'
import { toSeconds } from '../../../apps/desktop/src/notation/sequence'
import { audioExtensions } from '../../../apps/desktop/src/transcribe/audio'

type Slot = { midi: number; velocity: number } | null
type Measure = {
  slots: Slot[]
  chords: [Chord, Chord]
  lyric: string
  name: string
  chorus: boolean
}
export type Draft = {
  title: string
  author: string
  bpm: number
  bars: Measure[]
  leadIn: number
  phraseSizes?: number[]
  practiceText?: string
  search?: string
}
export type Input = {
  draft: Draft
  audio?: boolean
  backing?: Blob
  alternatives?: { name: string; read: () => Draft }[]
}

export function unpack(song: Song): Draft {
  const bars = song.solo.measures.map((measure, index) => {
    const part = song.harmony![index]!
    const slots = Array<Slot>(8).fill(null)
    for (const note of measure)
      slots[note.offset] = { midi: note.rest ? 0 : note.key.midi, velocity: note.velocity }
    return {
      slots,
      chords: part.chords,
      lyric: part.lyric ?? '',
      name: part.section,
      chorus: part.chorus,
    }
  })
  return {
    title: song.title,
    author: song.author,
    bpm: song.solo.bpm,
    leadIn: song.leadIn ?? 0,
    bars,
    phraseSizes: song.phraseSizes,
    practiceText: song.practiceText,
    search: song.search,
  }
}
export function convert(track: Transcription, title: string, author = '') {
  const melody = fromMelody(track)
  return unpack({
    source: 'personal',
    title,
    author,
    search: '',
    leadIn: melody.leadIn,
    ...practiceScore(melody),
  })
}
export async function read(
  file: File,
  signal: AbortSignal,
  mode: 'auto' | 'solo' | 'song',
  progress: (value: number) => void,
): Promise<Input> {
  const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
  const name =
    file.name
      .replace(/\.[^.]+$/, '')
      .trim()
      .slice(0, 30) || '练习曲'
  if (ext === '.json') return { draft: unpack(buildSong(await readMusic(file, signal))) }
  if (audioExtensions.includes(ext)) {
    let backing: Blob | undefined
    const data = await readMusic(file, signal, {
      mode,
      progress,
      store: (blob) => {
        backing = blob
      },
    })
    const draft = unpack(buildSong({ ...data, author: data.author || '作者未知' }))
    draft.author = ''
    return { draft, audio: true, backing }
  }
  const sequence = await readSequence(file)
  const title = (sequence.title?.trim() || name).slice(0, 30)
  const author = (sequence.author?.trim() || '').slice(0, 50)
  const draft = convert(toSeconds(sequence), title, author)
  const alternatives = sequence.tracks
    .filter((t) => t.notes.length)
    .map((track, i) => ({
      name: i + 1 + ' · ' + (track.name || '声部') + '（' + track.notes.length + ' 音）',
      read: () => convert(toSeconds({ ...sequence, tracks: [track] }), title, author),
    }))
  return { draft, alternatives }
}

function serialize(bar: Measure) {
  const [a, b] = bar.chords
  return {
    symbol: a === b ? a : a + '/' + b,
    pitches: bar.slots.map((s) => s?.midi ?? null),
    strengths: bar.slots.flatMap((s) => (s ? [s.velocity] : [])),
  }
}

export function pack(draft: Draft) {
  const { title, author, bpm, bars, ...extras } = draft
  const sections: {
    name: string
    chorus: boolean
    bars: ReturnType<typeof serialize>[]
    lyrics: string[]
  }[] = []
  for (const bar of bars) {
    let section = sections.at(-1)
    if (
      !section ||
      section.name !== bar.name ||
      section.chorus !== bar.chorus ||
      section.bars.length === 64
    ) {
      section = { name: bar.name, chorus: bar.chorus, bars: [], lyrics: [] }
      sections.push(section)
    }
    section.bars.push(serialize(bar))
    section.lyrics.push(bar.lyric)
  }
  if (!title.trim()) throw new Error('请填写曲名。')
  if (!Number.isInteger(bpm) || bpm < 40 || bpm > 200)
    throw new Error('速度请填写 40 到 200 之间的整数。')
  const sheet = {
    title: title.trim(),
    author: author.trim() || '作者未知',
    bpm,
    ...extras,
    sections: sections.map((section) => ({
      ...section,
      lyrics: section.lyrics.some((line) => line.trim()) ? section.lyrics : undefined,
    })),
  }
  arrange(sheet)
  if (new Blob([JSON.stringify(sheet)]).size > 262144)
    throw new Error('曲谱超过 256 KB，请先将原曲分段。')
  return sheet
}
