import { original } from '../piano/demo'
import { arrange, type Harmony } from './arrangement'
import { fingerstyleSong } from './fingerstyle'
import type { ScoreData } from './score'

export interface Song {
  localId?: string
  preset?: 'fingerstyle'
  backing?: boolean
  legacyVoice?: boolean
  legacyInstrumental?: boolean
  format?: string
  draft?: boolean
  leadIn?: number
  source: 'original' | 'personal'
  title: string
  author: string
  search: string
  solo: ScoreData
  vocal?: ScoreData
  harmony?: Harmony[]
  lyricPage?: string
  syncedLyrics?: string
  practiceText?: string
  phraseSizes?: number[]
}

export const sprout: Song = {
  source: 'original',
  title: '窗台上的芽',
  author: '音芽原创',
  search: '自己作曲 chuangtaishangdeya ctsdy NoteSprout',
  solo: original,
}

export function catalog(data: unknown) {
  const songs: Song[] = [sprout]
  let invalid = 0
  if (Array.isArray(data)) {
    for (const item of data) {
      try {
        const song = item?.fingerstyle ? fingerstyleSong(item) : arrange(item)
        if (songs.some((s) => s.title === song.title)) throw new Error('重名曲谱')
        songs.push(song)
      } catch {
        invalid++
      }
    }
  }
  return { songs, invalid }
}

// 开发时每次刷新读取最新的本机曲库，公开构建不会读取私人目录。
const local =
  import.meta.env.DEV && typeof document !== 'undefined'
    ? document.getElementById('personal-scores')?.textContent
    : undefined
export const library = catalog(local ? JSON.parse(local) : import.meta.env.NS_PERSONAL_SCORES)
export function matches(song: Song, text: string) {
  const normalize = (value: string) => value.toLowerCase().replace(/[\s《》]/g, '')
  return normalize(
    [song.title, song.author, song.search, song.source === 'personal' ? '第三方' : '原创'].join(
      ' ',
    ),
  ).includes(normalize(text))
}
