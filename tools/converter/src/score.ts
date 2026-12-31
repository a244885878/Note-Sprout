import type { ImportOptions } from '../../../apps/desktop/src/transcribe/pipeline/separate'
import { expressionRow, type Expression } from '../../../apps/desktop/src/library/score/expression'
import type { Phrasing } from '../../../apps/desktop/src/library/score/phrasing'
import { arrange, type Chord } from '../../../apps/desktop/src/library/score/arrangement'
import type { Song } from '../../../apps/desktop/src/library/catalog/catalog'
import {
  fromMelody,
  practiceScore,
  type Transcription,
} from '../../../apps/desktop/src/importer/vocal/melody'
import { readMusic } from '../../../apps/desktop/src/importer/files/read'
import {
  createReviewRetry,
  reviewImport,
  reviewNotice,
} from '../../../apps/desktop/src/importer/enhance/reviewImport'
import {
  audioProgress,
  type AudioProgress,
} from '../../../apps/desktop/src/importer/files/audioModes'
import { buildSong } from '../../../apps/desktop/src/importer/files/definition'
import { readSequence } from '../../../apps/desktop/src/notation/read'
import { toSeconds } from '../../../apps/desktop/src/notation/sequence'
import { audioExtensions } from '../../../apps/desktop/src/transcribe/pipeline/audio'

type Slot = { midi: number; velocity: number } | null
type Measure = {
  slots: Slot[]
  chords: [Chord, Chord]
  pattern?: 'loop' | number[]
  strum?: number[]
  carry?: number
  beatOffset?: number
  lyric: string
  name: string
  chorus: boolean
}
export type Draft = {
  title: string
  author: string
  bpm: number
  bars: Measure[]
  instrumental?: boolean
  phrasing?: Phrasing
  expression?: (Expression | null)[]
  leadIn: number
  phraseSizes?: number[]
  practiceText?: string
  search?: string
}
export type Input = {
  draft: Draft
  audio?: boolean
  backing?: Blob
  reviewNotice?: string
  retryReview?: (signal: AbortSignal, progress: (value: AudioProgress) => void) => Promise<Input>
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
      pattern: part.pattern,
      strum: part.strum,
      carry: part.carry,
      beatOffset: part.beatOffset,
      lyric: part.lyric ?? '',
      name: part.section,
      chorus: part.chorus,
    }
  })
  return {
    title: song.title,
    author: song.author,
    bpm: song.solo.bpm,
    ...(song.solo.instrumental ? { instrumental: true } : {}),
    phrasing: song.solo.phrasing,
    expression: song.solo.demo?.some((n) => n.expression)
      ? song.solo.demo.map((n) => n.expression ?? null)
      : undefined,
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
  mode: ImportOptions['mode'],
  progress: (value: AudioProgress) => void,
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
      progress: (value, download) => progress(audioProgress(value, download)),
      store: (blob) => {
        backing = blob
      },
    })
    // 仅未完成复核的初稿保留重试入口。编辑和导出都不写入原始录音或重试状态。
    const retryReview = createReviewRetry(data, file, backing)
    async function review(
      request: AbortSignal,
      notify: (value: AudioProgress) => void,
      retry = false,
    ): Promise<Input> {
      const reviewed = retry
        ? await retryReview(request, notify)
        : await reviewImport(data, file, backing, request, notify)
      const draft = unpack(reviewed.preview)
      draft.author = data.author
      if ('fallback' in reviewed && reviewed.fallback) {
        return {
          draft,
          audio: true,
          backing,
          reviewNotice: reviewNotice(data),
          retryReview: (signal, progress) => review(signal, progress, true),
        }
      }
      return { draft, audio: true, backing }
    }
    return review(signal, progress)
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
    pattern: bar.pattern,
    strum: bar.strum,
    carry: bar.carry,
    beatOffset: bar.beatOffset,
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
  // 较长的录音先压缩曲线，保持原有导出体积限制和毫秒级音符时间。
  const tooLarge = (data: unknown = sheet) => new Blob([JSON.stringify(data)]).size > 262144
  while (sheet.expression && tooLarge()) {
    const curves = sheet.expression
    // 先缩短重复字段名，再考虑降低时间精度。保留 backingDb 和亮度，
    // 让长曲重新打开后仍能使用分轨钢琴和原有力度。
    sheet.expression = curves.map((n) => {
      if (!n || (n.pianoBalanceDb === undefined && n.pianoDampDb === undefined)) return n
      const { pianoJoinDb, pianoAccentDb, pianoDipDb, pianoBalanceDb, pianoDampDb, ...curve } = n
      return {
        ...curve,
        piano: [pianoJoinDb, pianoAccentDb, pianoDipDb, pianoBalanceDb, pianoDampDb],
      }
    })
    if (!tooLarge()) break
    // 先无损省去重复字段名，再考虑降低时间分辨率。每轮从完整曲线生成，
    // 不把已压缩的行送回下一轮降采样。
    const coarser = curves.some((n) => n && n.step < 0.08)
    // 优先保留钢琴实测补偿。到 80 ms 仍超限时，最后尝试只省去这两列。
    for (const measured of coarser ? [true] : [true, false]) {
      const compact = { ...sheet, expression: curves.map((n) => n && expressionRow(n, measured)) }
      if (!tooLarge(compact)) {
        arrange(compact)
        return compact
      }
    }
    if (!coarser) {
      sheet.expression = undefined
      break
    }
    sheet.expression = curves.map((n) =>
      n && n.step < 0.08
        ? {
            backingDb: n.backingDb,
            pianoJoinDb: n.pianoJoinDb,
            pianoAccentDb: n.pianoAccentDb,
            pianoDipDb: n.pianoDipDb,
            pianoBalanceDb: n.pianoBalanceDb,
            pianoDampDb: n.pianoDampDb,
            step: n.step * 2,
            cents: n.cents.filter((_, i) => i % 2 === 0),
            brightness: n.brightness?.filter((_, i) => i % 2 === 0),
            levels: n.levels.filter((_, i) => i % 2 === 0),
          }
        : n,
    )
  }
  arrange(sheet)
  if (tooLarge()) throw new Error('曲谱超过 256 KB，请先将原曲分段。')
  return sheet
}

// 只把改过音符的小节换成人工校正的时间格，保留其他小节的弱起和切分音。
export function revise(draft: Draft, patch: Partial<Draft>, index: number): Draft {
  const result = { ...draft, ...patch }
  if (!draft.phrasing) return result
  const bar = patch.bars?.[index]
  if (patch.bpm !== undefined && patch.bpm !== draft.bpm) {
    // 伴奏时钟固定，改写整曲速度时改用手工谱。
    result.phrasing = undefined
    result.expression = undefined
  } else if (bar && bar.slots !== draft.bars[index]?.slots) {
    const time = (slot: number) => Math.round(((index * 8 + slot) * 30000) / draft.bpm)
    const start = time(0),
      end = time(8)
    const notes: Phrasing = []
    for (const [s, e, m, v] of draft.phrasing) {
      if (s < start && Math.min(e, start) - s >= 30) notes.push([s, Math.min(e, start), m, v])
      if (e > end && e - Math.max(s, end) >= 30) notes.push([Math.max(s, end), e, m, v])
    }
    bar.slots.forEach((n, i) => {
      if (!n?.midi) return
      const next = bar.slots.findIndex((p, j) => j > i && p !== null)
      notes.push([time(i), next < 0 ? end : time(next), n.midi, n.velocity])
    })
    result.phrasing = notes.length ? notes.sort((a, b) => a[0] - b[0]) : undefined
    if (draft.expression) {
      const intact = new Map(
        draft.phrasing.map(([s, e], i) => [s, { end: e, curve: draft.expression?.[i] }]),
      )
      result.expression = result.phrasing?.map(([s, e]) => {
        const prior = intact.get(s)
        return (s >= end || e <= start) && prior?.end === e ? (prior.curve ?? null) : null
      })
    }
  }
  return result
}
