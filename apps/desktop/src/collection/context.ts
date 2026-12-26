import type { Tone } from '../piano/timbres'
import { createContext, useContext } from 'react'
import { library, type Song } from '../library/catalog'
import { cachedAudioAuthor } from '../importer/audioInfo'
import { buildSong, legacyKey, legacyLyrics, type Definition } from '../importer/definition'
import { embedded, measureWords, isInstrumental } from '../lyrics/source'
import { checkedAlignment, parseLines } from '../lyrics/timeline'
import { rememberVocal } from '../transcribe/restore'
import type { Saved } from './cache'
export interface Entry extends Saved {
  song: Song
}
export const canRemove = (row: Entry) => row.song.source === 'personal' && !row.song.preset
export const hasWords = (row: Entry) => !!row.raw || embedded(row.song)
export function removalNote(row: Entry) {
  if (!row.data) {
    return row.raw ? '同时删除在此浏览器中编辑的歌词。' : '只从当前浏览器的曲库中移除。'
  }
  const files = ['曲谱']
  if (hasWords(row)) files.push('歌词')
  if (row.song.format === '音频') files.push('音频')
  return '将清除本机缓存的' + files.join('、') + '。'
}

export function lyricLabel(row: Entry) {
  if (!hasWords(row)) return '无歌词'
  const lines = row.raw
    ? measureWords(row.song, row.raw)
    : row.song.harmony?.map((bar) => bar.lyric)
  return lines?.some((line, i) => !line?.trim() && !isInstrumental(row.song, i))
    ? '部分歌词'
    : '有歌词'
}
export const defaults = library.songs.map(
  (song) => ({ song, id: legacyKey(song), revision: 0, raw: '' }) as Entry,
)

export function restoreEntries(catalog: Entry[], records: Saved[]) {
  const songs: Entry[] = []
  let invalid = 0
  for (const record of records) {
    if (record.deleted || !record.data) continue
    try {
      const song = buildSong(record.data, record.id)
      // 旧版音频直接用文件名做曲名。只补全显示信息，不改写曲库索引或重读音频。
      if (song.format === '音频') song.author = cachedAudioAuthor(song.title, song.author)
      if (record.raw) parseLines(record.raw, song)
      rememberVocal(song, record.data)
      songs.push({ ...record, song, aligned: checkedAlignment(song, record.raw, record.aligned) })
    } catch {
      invalid++
    }
  }
  const byId = new Map(records.map((item) => [item.id, item]))
  const fixed = catalog
    .filter((row) => !canRemove(row) || !byId.get(row.id)?.deleted)
    .map((row) => {
      const stored = byId.get(row.id)
      if (!stored) return { ...row, raw: legacyLyrics(row.song) }
      try {
        if (stored.raw) parseLines(stored.raw, row.song)
        return { ...row, raw: stored.raw, revision: stored.revision }
      } catch {
        invalid++
        return { ...row, revision: stored.revision }
      }
    })
  return { rows: [...fixed, ...songs], invalid }
}

export type ImportDetails = {
  audio?: File
  backing?: Blob
  aligned?: string
  fileKey?: string
  reanalyze?: boolean
}

type Model = {
  entries: Entry[]
  ready: boolean
  issue: string
  reload: () => void
  add: (data: Definition, lyrics: string, details: ImportDetails) => Promise<Song>
  rename: (row: Entry, title: string) => Promise<Song>
  saveWords: (row: Entry, raw: string, aligned?: string) => Promise<void>
  remove: (row: Entry) => Promise<void>
}
export async function unavailable(): Promise<never> {
  throw new Error('请等待曲库载入。')
}
export const PreviewSettings = createContext<{ volume: number; tone: Tone }>({
  volume: 0.65,
  tone: 'piano',
})
export const Collection = createContext<Model>({
  entries: defaults,
  ready: false,
  issue: '',
  reload: () => {},
  add: unavailable,
  rename: unavailable,
  saveWords: unavailable,
  remove: unavailable,
})
export const useCollection = () => useContext(Collection)
