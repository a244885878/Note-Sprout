import { fileKey } from '../importer/fileKey'
import { readAudioInfo, suggestTrackTitle } from '../importer/audioInfo'
import { copyTitle, normalizeTitle, type Definition } from '../importer/definition'
import { isAudio, readAudio, readMusic } from '../importer/read'
import { maxAudioBytes } from '../transcribe/audio'
import type { ImportOptions } from '../transcribe/separate'
import { originalFile } from './cache'
import type { Entry } from './context'

export function byTitle(entries: Entry[], title: string) {
  const name = normalizeTitle(title)
  return entries.find((row) => normalizeTitle(row.song.title) === name)
}

function correction(file: File, row: Entry) {
  if (!row.data || row.song.format !== '音频') return
  const title = suggestTrackTitle(file.name, row.song.title, row.song.author)
  return title && normalizeTitle(title) ? title : undefined
}

type Inspection =
  | { duplicate: Entry; identical: boolean; suggestedTitle?: string; music?: never; key?: never }
  | {
      music: Awaited<ReturnType<typeof readMusic>>
      key?: string
      duplicate?: never
      identical?: never
      suggestedTitle?: never
    }

// 旧库只存原音，不存摘要。逐首核对，避免一次加载所有原音或读入伴奏。
const checked = new WeakMap<Definition, { size: number; key?: string }>()
async function matchingAudio(
  file: File,
  key: string | undefined,
  entries: Entry[],
  signal: AbortSignal,
) {
  const matches = key ? entries.filter((row) => row.fileKey === key) : []
  let incoming: Uint8Array | undefined
  for (const row of entries) {
    signal.throwIfAborted()
    if (key && row.fileKey) continue
    const data = row.data
    if (!data || row.song.format !== '音频') continue
    // 已经命中复核谱时，只需再核对可能更名的无摘要旧谱。
    if (matches.length && !correction(file, row)) continue
    const cached = checked.get(data)
    if (cached && cached.size !== file.size) continue
    if (key && cached?.key) {
      if (cached.key === key) matches.push(row)
      continue
    }
    const original = await originalFile(row.id)
    signal.throwIfAborted()
    if (!original) continue
    const info = {
      size: original.size,
      key: key && original.size === file.size ? await fileKey(original, signal) : undefined,
    }
    checked.set(data, info)
    if (original.size !== file.size) continue
    if (key) {
      if (info.key === key) matches.push(row)
      continue
    }
    // 局域网 HTTP 页面可能没有 Web Crypto，此时逐字节比较，不能仅按大小判重。
    incoming ??= new Uint8Array(await file.arrayBuffer())
    const saved = new Uint8Array(await original.arrayBuffer())
    signal.throwIfAborted()
    if (incoming.every((value, i) => value === saved[i])) matches.push(row)
  }
  return matches
}

function sameScore(data: Definition, entries: Entry[]) {
  const score = JSON.stringify(data.format === 'JSON' ? data.sheet : data.melody)
  return entries.find(({ data: old }) => {
    if (!old || old.format !== data.format) return false
    if (old.format === 'JSON') return !old.backing && JSON.stringify(old.sheet) === score
    return JSON.stringify(old.melody) === score
  })
}

// 必须先核对内容和曲名，再启动音频解码与模型。只有明确的「重新识别」
// 允许同一原音另存新谱。曲名相同但文件不同，需先由用户选择是否继续。
export async function inspectImport(
  file: File,
  signal: AbortSignal,
  options: ImportOptions,
  entries: Entry[],
  source?: Entry,
  version = false,
): Promise<Inspection> {
  signal.throwIfAborted()
  const audio = !!source || isAudio(file)
  if (audio && (!file.size || file.size > maxAudioBytes))
    throw new Error('请选择非空且不超过 64 MB 的音频。')
  const parsed = audio ? undefined : await readMusic(file, signal, options)
  signal.throwIfAborted()
  const key = await fileKey(file, signal)
  const titles = entries.map((row) => row.song.title)
  if (source) {
    const music = await readAudio(file, signal, options, {
      title: copyTitle(source.song.title, titles),
      author: source.song.author,
    })
    return { music, key }
  }
  if (parsed) {
    const legacy = key ? entries.filter((row) => !row.fileKey) : entries
    const duplicate =
      (key && entries.find((row) => row.fileKey === key)) || sameScore(parsed, legacy)
    if (duplicate) return { duplicate, identical: true }
  } else {
    const matches = await matchingAudio(file, key, entries, signal)
    // 同一原音允许明确重新识别为另一份谱。只有一个可确定的旧编号时，
    // 才显示更名入口，避免 IndexedDB 返回的记录顺序影响建议。
    const candidates = matches.flatMap((row) => {
      const suggestedTitle = correction(file, row)
      return suggestedTitle ? [{ duplicate: row, suggestedTitle }] : []
    })
    const match = candidates.length === 1 ? candidates[0] : undefined
    if (match && !byTitle(entries, match.suggestedTitle)) return { ...match, identical: true }
    if (matches[0]) return { duplicate: matches[0], identical: true }
  }
  const info = parsed ?? (await readAudioInfo(file, signal))
  const conflict = byTitle(entries, info.title)
  if (conflict && !version) return { duplicate: conflict, identical: false }
  const music = parsed ?? (await readAudio(file, signal, options, info))
  if (conflict) music.title = copyTitle(info.title, titles)
  return { music, key }
}
