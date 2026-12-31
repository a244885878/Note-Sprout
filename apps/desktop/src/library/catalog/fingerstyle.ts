import { readMidi } from '../../notation/midi'
import { readMusicXml } from '../../notation/musicXml'
import { toSeconds, type Sequence } from '../../notation/sequence'
import { parseLines } from '../../lyrics/timing/timeline'
import { arrange } from '../score/arrangement'
import type { Song } from './catalog'
import { projectNotes } from '../score/performanceScore'
import { slotsPerBar, type ScoreData } from '../score/score'

// 单轨谱直接保留。分轨谱只在声部标记明确时，取旋律开始前的吉他前奏。
function soloTrack(sequence: Sequence) {
  const tracks = sequence.tracks.filter((track) => track.notes.length)
  if (tracks.length <= 1) return toSeconds(sequence)
  const melody = tracks.filter((t) => /melody|vocal|主旋律|主唱|人声|人聲/i.test(t.name))
  const intro = tracks.filter((t) => /前奏|intro/i.test(t.name))
  const guitar = intro.length ? intro : tracks.filter((t) => /吉他|guitar/i.test(t.name))
  if (melody.length !== 1 || guitar.length !== 1 || melody[0] === guitar[0])
    throw new Error('请提供单轨指弹谱，或分别标明吉他前奏和主旋律。')
  const lead = melody[0]!.notes
  const start = lead.reduce((first, note) => Math.min(first, note.start), Infinity)
  const before = guitar[0]!.notes.filter((note) => note.start < start)
  if (!before.length) throw new Error('吉他声部在主旋律之前没有前奏。')
  return toSeconds({ ...sequence, tracks: [{ name: '指弹', notes: before.concat(lead) }] })
}

export function fingerstyleScore(sequence: Sequence): ScoreData {
  const { notes, bpm, duration } = soloTrack(sequence)
  if (duration < 0.01 || duration > 900 || notes.length > 8000 || bpm < 40 || bpm > 200)
    throw new Error('请检查指弹谱的速度、时长和音符数量。')
  const demo = notes.map(({ start, end, midi, velocity = 76 }) => {
    if (midi < 21 || midi > 108 || end <= start) throw new Error('请检查指弹谱的音域和时值。')
    return { start, seconds: end - start, midi, velocity }
  })
  // 同时拨弦时以最高音引导，其余弦跟随这次按键。只有明确标记的琶音才
  // 合并到前一拨，保留示范里的原始起音和余音，不把快速经过音吸到八分格。
  const line: {
    lead: (typeof demo)[number]
    section: string
    fingering: string
    strings: typeof demo
  }[] = []
  for (const [i, note] of demo.entries()) {
    const tab = notes[i]!.tab
    const last = line.at(-1)
    if (
      last &&
      (note.start === last.lead.start ||
        (tab === '+' && last.fingering && note.start - last.lead.start < 0.25))
    ) {
      last.strings.push(note)
    } else {
      const cue = tab && tab !== '+' ? tab : { section: '', fingering: '' }
      line.push({ lead: note, ...cue, strings: [] })
    }
  }
  const guide = line.map(({ lead }, i) => ({
    ...lead,
    seconds: Math.min(lead.seconds, (line[i + 1]?.lead.start ?? duration) - lead.start),
  }))
  const eighth = 30 / bpm
  const bars = Math.ceil(duration / (slotsPerBar * eighth) - 1e-8)
  const projected = projectNotes(guide, eighth, bars)
  const picking: NonNullable<ScoreData['picking']> = new Map()
  let played = 0
  for (const note of projected.notes) {
    if (note.rest || note.tied) continue
    const { section, fingering, strings } = line[played++]!
    if (fingering || strings.length) picking.set(note.index, { section, fingering, strings })
  }
  return {
    bpm,
    eighth,
    instrumental: true,
    phrasing: undefined,
    demo,
    ...projected,
    picking,
  }
}

export function fingerstyleSong(input: {
  title: string
  author: string
  search: string
  syncedLyrics?: string
  fingerstyle: { sheet: Record<string, unknown> } | { xml: string } | { midi: string }
}): Song {
  const { title, author, search, fingerstyle } = input
  const info = { title, author, search, preset: 'fingerstyle' as const, format: '吉他指弹' }
  if ('sheet' in fingerstyle) {
    const song = arrange({ ...fingerstyle.sheet, ...info, instrumental: true })
    // 保留分段标题和随谱歌词，独奏不提供弹唱谱或合成乐队。
    return { ...song, ...info, vocal: undefined }
  }
  const sequence =
    'xml' in fingerstyle
      ? readMusicXml(fingerstyle.xml)
      : readMidi(Uint8Array.from(atob(fingerstyle.midi), (c) => c.charCodeAt(0)).buffer)
  const song: Song = { ...info, source: 'personal', solo: fingerstyleScore(sequence) }
  if (input.syncedLyrics) {
    try {
      parseLines(input.syncedLyrics, song)
      song.syncedLyrics = input.syncedLyrics
    } catch {
      // 不匹配的同名字幕不能让可演奏的曲目消失。
    }
  }
  return song
}
