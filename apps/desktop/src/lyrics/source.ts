import type { Song } from '../library/catalog'

export const embedded = (song: Song) => song.harmony?.some((bar) => bar.lyric?.trim()) ?? false

export function embeddedText(song: Song) {
  if (!embedded(song)) return ''
  return song.harmony!.map((bar) => bar.lyric?.replace(/[\r\n]+/g, ' ') ?? '').join('\n')
}

// 补写随谱歌词时，前奏、中间缺词和尾奏的空行也占一个小节。换成整份 TXT 或 LRC 时走原有分句。
export function measureWords(song: Song, text: string) {
  if (!embedded(song) || /\[(?:\d+|[a-z]+):/i.test(text)) return
  const lines = text.split(/\r?\n/)
  if (lines.length === song.solo.measures.length) return lines
}

export function savedText(song: Song, text: string) {
  if (text === embeddedText(song)) return ''
  return measureWords(song, text) ? text : text.trim()
}

export function sectionLabel(song: Song, index: number) {
  return song.harmony?.[index]?.section.trim().match(/^(前奏|间奏|尾奏)/)?.[1]
}

export function isInstrumental(song: Song, index: number) {
  return (
    !!sectionLabel(song, index) ||
    song.phraseSizes?.[index] === 0 ||
    !!song.solo.measures[index]?.every((note) => note.rest)
  )
}
