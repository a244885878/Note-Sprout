import { original } from '../../piano/demo/demo'
import { arrange, type Harmony } from '../score/arrangement'
import { fingerstyleSong } from './fingerstyle'
import { qingtian } from './qingtian'
import type { ScoreData } from '../score/score'

export interface Song {
  localId?: string
  fileKey?: string
  preset?: 'fingerstyle'
  backing?: boolean
  legacyVoice?: boolean
  legacyInstrumental?: boolean
  format?: string
  draft?: boolean
  leadIn?: number
  source: 'original' | 'published' | 'personal'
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
  const songs: Song[] = [sprout, qingtian]
  const seen = new Set<string>()
  let invalid = 0
  if (Array.isArray(data)) {
    for (const item of data) {
      try {
        const song: Song = item?.fingerstyle ? fingerstyleSong(item) : arrange(item)
        const key = item.fileKey ?? JSON.stringify(item)
        if (seen.has(key)) throw new Error('曲谱文件重复')
        if (item.fileKey) song.fileKey = item.fileKey
        if (song.preset === 'fingerstyle') {
          // 只有本机指定的指弹预设可以替换内置谱。同名普通曲目始终单独列出。
          const index = songs.indexOf(qingtian)
          if (index < 0 || song.title !== qingtian.title) throw new Error('指弹预设无效')
          songs[index] = song
        } else songs.push(song)
        seen.add(key)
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

export function initialSong(search: string) {
  if (new URLSearchParams(search).get('song') !== 'qingtian') return sprout
  return library.songs.find((song) => song.preset === 'fingerstyle') ?? qingtian
}

export function matches(song: Song, text: string) {
  const normalize = (value: string) => value.toLowerCase().replace(/[\s《》]/g, '')
  return normalize(
    [song.title, song.author, song.search, song.source === 'original' ? '原创' : '第三方'].join(
      ' ',
    ),
  ).includes(normalize(text))
}
