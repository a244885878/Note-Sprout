import { decodeLyrics } from '../../lyrics/source/decode'
import { parseLines } from '../../lyrics/timing/timeline'
import { embeddedText } from '../../lyrics/source/source'
import type { Song } from '../../library/catalog/catalog'
import { separate, type ImportOptions } from '../../transcribe/pipeline/separate'
import { audioExtensions, decodeMelody } from '../../transcribe/pipeline/audio'
import { readNotation } from '../../notation/read'
import { readAudioInfo } from './audioInfo'
import { fromMelody } from '../vocal/melody'
import { buildSong, type Definition } from './definition'

const notation = ['.mid', '.midi', '.kar', '.musicxml', '.xml']
export const musicFiles = ['.json', ...notation, ...audioExtensions].join(',')
export const audioFiles = audioExtensions.join(',')
const suffix = (file: File) => file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
export const isAudio = (file: File) => audioExtensions.includes(suffix(file))
export const lyricFiles = '.txt,.lrc'
export const isLyric = (file: File) => lyricFiles.split(',').includes(suffix(file))
export async function readWords(file: File) {
  if (!isLyric(file) || file.size > 65536) throw new Error('请选择 64 KB 以内的 TXT 或 LRC 歌词。')
  return decodeLyrics(new Uint8Array(await file.arrayBuffer()))
}

export function importWords(song: Song, audioLyrics?: string[], raw?: string) {
  // 用户选择的文件和手工修改（包括清空）优先于音频内嵌歌词。
  if (raw !== undefined) return raw
  for (const text of audioLyrics ?? []) {
    try {
      parseLines(text, song)
      return text
    } catch {
      // 忽略不适用的时间轴或损坏的歌词，仍允许导入音频。
    }
  }
  return embeddedText(song)
}

export async function readMusic(
  file: File,
  signal: AbortSignal,
  options?: ImportOptions,
): Promise<Definition & { audioLyrics?: string[] }> {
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
  if (isAudio(file)) return readAudio(file, signal, options)
  throw new Error('无法识别这个文件，请选择音芽曲谱、MIDI、MusicXML 或音频。')
}

// 本机旧曲库保存的是音频字节，没有原始文件名。直接解码并沿用已确认的曲名和作者。
export async function readAudio(
  file: File,
  signal: AbortSignal,
  options?: ImportOptions,
  cached?: Pick<Song, 'title' | 'author'>,
): Promise<Definition & { audioLyrics?: string[] }> {
  const result =
    (options && (await separate(file, signal, options))) ?? (await decodeMelody(file, signal))
  signal.throwIfAborted()
  const info = cached ?? (await readAudioInfo(file, signal))
  if ('sections' in result) return { ...info, format: 'JSON', backing: true, sheet: result }
  return { ...info, format: '音频', melody: fromMelody(result) }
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
