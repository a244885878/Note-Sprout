import { separate, type ImportOptions } from '../transcribe/separate'
import { audioExtensions, decodeMelody } from '../transcribe/audio'
import { readNotation } from '../notation/read'
import { fromMelody } from './melody'
import { buildSong, type Definition } from './definition'

const notation = ['.mid', '.midi', '.kar', '.musicxml', '.xml']
export const musicFiles = ['.json', ...notation, ...audioExtensions].join(',')
const suffix = (file: File) => file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
export const lyricFiles = '.txt,.lrc'
export const isLyric = (file: File) => lyricFiles.split(',').includes(suffix(file))
export async function readWords(file: File) {
  if (!isLyric(file) || !file.size || file.size > 65536)
    throw new Error('请选择 64 KB 以内的 TXT 或 LRC 歌词。')
  const text = (await file.text()).trim()
  if (!text || text.includes('\uFFFD') || text.includes('\0'))
    throw new Error('请使用非空的 UTF-8 歌词文件。')
  return text
}

export async function readMusic(
  file: File,
  signal: AbortSignal,
  options?: ImportOptions,
): Promise<Definition> {
  const ext = suffix(file)
  const fallback =
    file.name
      .replace(/(?:\.notes)?\.[^.]+$/i, '')
      .trim()
      .slice(0, 30) || '未命名曲目'
  if (!file.size) throw new Error('文件是空的，请重新选择。')
  if (ext === '.json') {
    if (file.size > 262144) throw new Error('音芽曲谱不能超过 256 KB。')
    let sheet
    try {
      sheet = JSON.parse(await file.text()) as Record<string, unknown>
    } catch {
      throw new Error('JSON 格式有误，请检查文件或参考示例。')
    }
    if (
      typeof sheet !== 'object' ||
      !sheet ||
      typeof sheet.title !== 'string' ||
      typeof sheet.author !== 'string'
    )
      throw new Error('请使用包含曲名和作者的音芽曲谱。')
    const data: Definition = {
      format: 'JSON',
      title: sheet.title.trim(),
      author: sheet.author.trim(),
      sheet,
    }
    buildSong(data)
    return data
  }
  if (notation.includes(ext)) {
    const result = await readNotation(file)
    signal.throwIfAborted()
    return {
      title: (result.title?.trim() || fallback).slice(0, 30),
      author: (result.author?.trim() || '').slice(0, 50),
      format: ext.endsWith('xml') ? 'MusicXML' : 'MIDI',
      melody: fromMelody(result),
    }
  }
  if (audioExtensions.includes(ext)) {
    const result = options && (await separate(file, signal, options))
    if (result && 'sections' in result)
      return { title: fallback, author: '作者未知', format: 'JSON', backing: true, sheet: result }
    const melody = result ?? (await decodeMelody(file, signal))
    signal.throwIfAborted()
    return { title: fallback, author: '', format: '音频', melody: fromMelody(melody) }
  }
  throw new Error('无法识别这个文件，请选择音芽曲谱、MIDI、MusicXML 或音频。')
}

export const sample =
  'data:application/json;charset=utf-8,' +
  encodeURIComponent(
    JSON.stringify(
      {
        title: '晨间音阶',
        author: '音芽',
        bpm: 90,
        sections: [
          { name: '练习', bars: ['C 12345432', 'Am 34567654', 'F 4-6-5-4-', 'G/C 32--1---'] },
        ],
      },
      null,
      2,
    ),
  )
