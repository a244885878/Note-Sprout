import { importKey, matchesFile } from '../../importer/files/fileKey'
import { suggestTrackTitle } from '../../importer/files/audioInfo'
import { copyTitle, normalizeTitle, type Definition } from '../../importer/files/definition'
import { isAudio, readAudio, readMusic } from '../../importer/files/read'
import { maxAudioBytes } from '../../transcribe/pipeline/audio'
import type { ImportOptions } from '../../transcribe/pipeline/separate'
import { originalFile } from '../store/cache'
import type { Entry } from '../store/context'

function correction(file: File, row: Entry) {
  if (!row.data || row.song.format !== '音频') return
  const title = suggestTrackTitle(file.name, row.song.title, row.song.author)
  return title && normalizeTitle(title) ? title : undefined
}

type Inspection =
  | { duplicate: Entry; suggestedTitle?: string; music?: never; key?: never }
  | {
      music: Awaited<ReturnType<typeof readMusic>>
      key: string
      reanalyze?: boolean
      duplicate?: never
      suggestedTitle?: never
    }

// 旧库只存原音，不存摘要。逐首核对，避免一次加载所有原音或读入伴奏。
const checked = new WeakMap<Definition, { size: number; key?: string }>()
async function matchingAudio(
  file: File,
  key: string,
  entries: Entry[],
  signal: AbortSignal,
  source?: Entry,
) {
  const matches = entries.filter((row) => matchesFile(row, key))
  for (const row of entries) {
    signal.throwIfAborted()
    if (row.fileKey) continue
    const data = row.data
    if (!data || row.song.format !== '音频') continue
    // 已经命中复核谱时，只需再核对可能更名的无摘要旧谱。
    if (matches.length && row.id !== source?.id && !correction(file, row)) continue
    const cached = checked.get(data)
    if (cached && cached.size !== file.size) continue
    if (cached?.key) {
      if (cached.key === key) matches.push(row)
      continue
    }
    const original = await originalFile(row.id)
    signal.throwIfAborted()
    if (!original) continue
    const info = {
      size: original.size,
      key: original.size === file.size ? await importKey(original, signal) : undefined,
    }
    checked.set(data, info)
    if (info.key === key) matches.push(row)
  }
  return matches
}

// 旧 JSON 保留了原始谱面。MIDI 和 MusicXML 只留下简化旋律，
// 无法由简化后的几个音判定原始文件相同。
function legacyScore(data: Definition, entries: Entry[]) {
  if (data.format !== 'JSON') return
  const score = JSON.stringify(data.sheet)
  return entries.find(
    ({ fileKey, data: old }) =>
      !fileKey && old?.format === 'JSON' && !old.backing && JSON.stringify(old.sheet) === score,
  )
}

// 在音频解码与分轨前检查文件内容。只有主动重新识别自己的原音才可另存。
export async function inspectImport(
  file: File,
  signal: AbortSignal,
  options: ImportOptions,
  entries: Entry[],
  source?: Entry,
): Promise<Inspection> {
  signal.throwIfAborted()
  const audio = !!source || isAudio(file)
  if (audio && (!file.size || file.size > maxAudioBytes))
    throw new Error('请选择非空且不超过 64 MB 的音频。')
  const parsed = audio ? undefined : await readMusic(file, signal, options)
  const key = await importKey(file, signal)
  if (parsed) {
    const duplicate = entries.find((row) => matchesFile(row, key)) ?? legacyScore(parsed, entries)
    return duplicate ? { duplicate } : { music: parsed, key }
  }
  const matches = await matchingAudio(file, key, entries, signal, source)
  const reanalyze = source && matches.some((row) => row.id === source.id)
  if (matches[0] && !reanalyze) {
    // 同一原音可有多份复核谱。只为唯一可确定的旧音轨编号建议更名。
    const candidates = matches.flatMap((row) => {
      const suggestedTitle = correction(file, row)
      return suggestedTitle ? [{ duplicate: row, suggestedTitle }] : []
    })
    if (candidates.length === 1) return candidates[0]!
    return { duplicate: matches[0] }
  }
  const info = source && {
    title: copyTitle(
      source.song.title,
      entries.map((row) => row.song.title),
    ),
    author: source.song.author,
  }
  const music = await readAudio(file, signal, options, info)
  return { music, key, reanalyze }
}
