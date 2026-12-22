import { createContext, useContext } from 'react'
import { library, type Song } from '../library/catalog'
import { legacyKey, type Definition } from '../importer/definition'
import { embedded, measureWords, isInstrumental } from '../lyrics/source'
import type { Saved } from './cache'
export interface Entry extends Saved {
  song: Song
}
export const hasWords = (row: Entry) => !!row.raw || embedded(row.song)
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
type Model = {
  entries: Entry[]
  ready: boolean
  issue: string
  reload: () => void
  add: (data: Definition, lyrics: string, audio?: File, backing?: Blob) => Promise<Song>
  saveWords: (row: Entry, raw: string) => Promise<void>
  remove: (row: Entry) => Promise<void>
}
export async function unavailable(): Promise<never> {
  throw new Error('请等待曲库载入。')
}
export const PreviewVolume = createContext(0.65)
export const Collection = createContext<Model>({
  entries: defaults,
  ready: false,
  issue: '',
  reload: () => {},
  add: unavailable,
  saveWords: unavailable,
  remove: unavailable,
})
export const useCollection = () => useContext(Collection)
