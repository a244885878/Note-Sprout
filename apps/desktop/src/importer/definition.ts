import { attach } from '../../electron/renderer/singing/attach'
import { analysisVersion, instrumentalVersion } from '../transcribe/version'
import { arrange } from '../library/arrangement'
import type { Song } from '../library/catalog'
import { fromMelody, practiceScore } from './melody'
import { parseLines } from '../lyrics/timeline'

export type Definition = {
  title: string
  author: string
} & (
  | { format: 'JSON'; backing?: boolean; sheet: Record<string, unknown> }
  | { format: 'MIDI' | 'MusicXML' | '音频'; melody: ReturnType<typeof fromMelody> }
)

export function buildSong(data: Definition, localId?: string): Song {
  const { title, author, format } = data
  if (!title.trim() || title.length > 30 || author.length > 50)
    throw new Error('请检查曲名和作者。')
  if (data.format === 'JSON') {
    const arranged = arrange({ ...data.sheet, title, author })
    if (
      import.meta.env.MODE === 'desktop' &&
      data.backing &&
      !arranged.solo.instrumental &&
      data.sheet.accompanimentVersion === 1
    )
      attach(arranged, data.sheet.accompaniment)
    // 转谱工具保存的曲谱自带曲名，可能已被手工校正，不能按旧版自动谱处理。
    const automatic = !!data.backing && !data.sheet.title
    return {
      ...arranged,
      backing: data.backing,
      legacyVoice:
        automatic &&
        !arranged.solo.instrumental &&
        !data.sheet.nativeVersion &&
        data.sheet.vocalAnalysis !== analysisVersion,
      legacyInstrumental:
        automatic &&
        !!arranged.solo.instrumental &&
        data.sheet.instrumentalAnalysis !== instrumentalVersion,
      format: data.backing
        ? import.meta.env.MODE === 'desktop' && data.sheet.title
          ? '曲谱 + 伴奏'
          : '音频'
        : format,
      localId,
    }
  }
  return {
    title,
    author,
    source: 'personal',
    search: '',
    draft: true,
    leadIn: data.melody.leadIn,
    format,
    localId,
    ...practiceScore(data.melody),
  }
}

export const normalizeTitle = (title: string) =>
  title
    .normalize('NFKC')
    .replace(/[\s《》]/g, '')
    .toLowerCase()

// 旧谱仍可试听，重新识别的副本使用可编辑的独立曲名。不要截断代理对。
export function copyTitle(title: string, titles: string[]) {
  const taken = new Set(titles.map(normalizeTitle))
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? ' · 新谱' : ' · 新谱 ' + i
    const base = title
      .slice(0, 30 - suffix.length)
      .replace(/[\uD800-\uDBFF]$/, '')
      .trimEnd()
    if (!taken.has(normalizeTitle(base + suffix))) return base + suffix
  }
}
export function prepare(data: Definition, raw: string, titles: string[]) {
  const name = normalizeTitle(data.title)
  if (!name) throw new Error('请填写曲名。')
  if (titles.some((title) => normalizeTitle(title) === name))
    throw new Error('曲库里已有这首曲子，请修改曲名再添加。')
  const song = buildSong(data)
  if (raw) parseLines(raw, song)
  return name
}
export function legacyKey(song: Song) {
  return JSON.stringify([
    'notesprout.lyrics',
    song.title,
    song.author,
    song.solo.bpm,
    song.solo.totalSlots,
  ])
}
export function legacyLyrics(song: Song) {
  try {
    const raw = localStorage.getItem(legacyKey(song)) ?? ''
    if (raw) parseLines(raw, song)
    return raw
  } catch {
    return ''
  }
}
