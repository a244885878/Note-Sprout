import { readAudioInfo } from '../importer/audioInfo'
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

// 只保存文件内容摘要。文件名、修改时间、用户改过的曲名和歌词都不参与。
async function fileKey(file: Blob, signal: AbortSignal) {
  if (!crypto.subtle) return
  const bytes = await file.arrayBuffer()
  signal.throwIfAborted()
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  signal.throwIfAborted()
  return Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('')
}

// 旧库只存原音，不存摘要。逐首核对，避免一次加载所有原音或读入伴奏。
const checked = new WeakMap<Definition, { size: number; key?: string }>()
async function sameAudio(
  file: File,
  key: string | undefined,
  entries: Entry[],
  signal: AbortSignal,
) {
  let incoming: Uint8Array | undefined
  for (const row of entries) {
    signal.throwIfAborted()
    const data = row.data
    if (!data || row.song.format !== '音频') continue
    const cached = checked.get(data)
    if (cached && cached.size !== file.size) continue
    if (key && cached?.key) {
      if (cached.key === key) return row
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
      if (info.key === key) return row
      continue
    }
    // 局域网 HTTP 页面可能没有 Web Crypto，此时逐字节比较，不能仅按大小判重。
    incoming ??= new Uint8Array(await file.arrayBuffer())
    const saved = new Uint8Array(await original.arrayBuffer())
    signal.throwIfAborted()
    if (incoming.every((value, i) => value === saved[i])) return row
  }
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
) {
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
  const legacy = key ? entries.filter((row) => !row.fileKey) : entries
  const same =
    (key && entries.find((row) => row.fileKey === key)) ||
    (parsed ? sameScore(parsed, legacy) : await sameAudio(file, key, legacy, signal))
  if (same) return { duplicate: same, identical: true }
  const info = parsed ?? (await readAudioInfo(file, signal))
  const conflict = byTitle(entries, info.title)
  if (conflict && !version) return { duplicate: conflict, identical: false }
  const music = parsed ?? (await readAudio(file, signal, options, info))
  if (conflict) music.title = copyTitle(info.title, titles)
  return { music, key }
}
