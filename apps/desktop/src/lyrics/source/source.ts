import type { Song } from '../../library/catalog/catalog'

// 旧库恢复后按新谱的前奏和主旋律对齐，保留原小节中已有的歌词。
export function lyricSource(song: Song, restored?: Pick<Song, 'solo' | 'harmony'>): Song {
  if (!restored) return song
  const harmony = restored.harmony?.map((bar, i) => ({
    ...bar,
    lyric: song.harmony?.[i]?.lyric ?? bar.lyric,
  }))
  return { ...song, solo: restored.solo, harmony: harmony ?? song.harmony }
}

export const embedded = (song: Song) =>
  !!song.syncedLyrics || !!song.harmony?.some((bar) => bar.lyric?.trim())

export function embeddedText(song: Song) {
  if (song.syncedLyrics) return song.syncedLyrics
  if (!embedded(song)) return ''
  return song.harmony!.map((bar) => bar.lyric?.replace(/[\r\n]+/g, ' ') ?? '').join('\n')
}

// 补写随谱歌词时，前奏、中间缺词和尾奏的空行也占一个小节。换成整份 TXT 或 LRC 时走原有分句。
export function measureWords(song: Song, text: string) {
  if (!song.harmony || !embedded(song) || /\[(?:\d+|[a-z]+):/i.test(text)) return
  const lines = text.split(/\r?\n/)
  if (lines.length === song.solo.measures.length) return lines
}

export function savedText(song: Song, text: string) {
  if (text === embeddedText(song)) return ''
  return measureWords(song, text) ? text : text.trim()
}

export function sectionLabel(song: Song, index: number) {
  const first = song.solo.measures[index]?.[0]
  const section =
    song.harmony?.[index]?.section ?? (first && song.solo.picking?.get(first.index)?.section)
  return section?.trim().match(/^(前奏|间奏|尾奏)/)?.[1]
}

export function isInstrumental(song: Song, index: number) {
  return (
    !!sectionLabel(song, index) ||
    song.phraseSizes?.[index] === 0 ||
    !!song.solo.measures[index]?.every((note) => note.rest)
  )
}
