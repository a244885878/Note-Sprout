import type { Song } from '../library/catalog'
import { slotsPerBar } from '../library/score'

type Line = { at: number; text: string }
export type Cue = { at: number; words: string[]; active: number; line: number; solfege: boolean }
const maxSize = 65536

function splitText(text: string) {
  const words = Array.from(text.matchAll(/[\p{L}\p{N}]+|[^\p{L}\p{N}]+/gu), (match) => match[0])
  const result: string[] = []
  for (const word of words) {
    if (/^[a-zA-Z]+$/.test(word)) result.push(word)
    else if (/^[\p{Z}\p{P}]+$/u.test(word) && result.length) result[result.length - 1] += word
    else result.push(...Array.from(word))
  }
  return result
}

// 输入的毫秒时间以原速为基准。纯文本优先一行对应一小节或一句，其余按演唱段落均分。
export function parseLines(raw: string, song: Song): Line[] {
  if (raw.length > maxSize) throw new Error('歌词过长，请精简后再试。')
  const lines = raw
    .trim()
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
  const tags = /\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]/g
  const offset = Number(raw.match(/\[offset:([+-]?\d+)\]/i)?.[1] ?? 0) / 1000
  const seconds = song.solo.totalSlots * song.solo.eighth
  const timed = lines.flatMap((line) => {
    const text = line.replace(tags, '').trim()
    return Array.from(line.matchAll(tags), (m) => ({
      at: Math.max(0, Number(m[1]) * 60 + Number(m[2]) + Number('0.' + (m[3] ?? 0)) - offset),
      text,
    }))
  })
  if (raw.includes('\uFFFD') || raw.includes('\0')) throw new Error('请使用 UTF-8 编码的歌词文件。')
  if (lines.some((line) => /\[\d+:/.test(line.replace(tags, ''))))
    throw new Error('时间标记有误，请使用 [分:秒.百分秒] 格式。')
  const plain = lines.filter((line) => !/^\[[a-z]+:/i.test(line))
  if (!plain.length) throw new Error('请先粘贴歌词或选择文件。')
  if (timed.length && plain.some((line) => !line.match(tags)))
    throw new Error('部分歌词没有时间标记，请补齐时间或改用纯文本。')
  const bars = song.solo.measures.length
  if (!timed.length && song.phraseSizes) {
    const syllables = Array.from(plain.join('').replace(/[\s\p{P}]/gu, ''))
    const expected = song.phraseSizes.reduce((sum, n) => sum + n, 0)
    if (expected && syllables.length === expected) {
      let offset = 0
      return song.phraseSizes.map((size, i) => {
        const text = syllables.slice(offset, offset + size).join('')
        offset += size
        return { at: i * slotsPerBar * song.solo.eighth, text }
      })
    }
  }
  const result = timed.length
    ? timed.sort((a, b) => a.at - b.at)
    : plain.map((text, i) => ({
        at: Math.floor((i * bars * slotsPerBar) / plain.length) * song.solo.eighth,
        text,
      }))
  if (
    result.length > song.solo.totalSlots ||
    result.some((line) => Array.from(line.text).length > 42)
  )
    throw new Error('歌词太密了，请把长句分行，或缩短歌词。')
  if (result.some((line) => line.at >= seconds))
    throw new Error('时间超出这版练习谱，请调整时间或改用纯文本。')
  if (!result.some((line) => line.text)) throw new Error('未找到歌词内容。')
  return result
}

const names = ['Do', '', 'Re', '', 'Mi', 'Fa', '', 'Sol', '', 'La', '', 'Si']

// 不同谱版共用旋律的落字位置。歌词字数和音符数不一致时，按当前句分配。
export function lyricTimeline(song: Song, raw: string) {
  const { eighth, totalSlots, measures, notes } = song.solo
  const lines = raw
    ? parseLines(raw, song)
    : measures.map((measure, i) => ({
        at: measure[0]!.start * eighth,
        text: song.harmony?.[i]?.lyric ?? '',
      }))
  const cues: Cue[] = []
  let index = 0
  lines.forEach(({ at, text }, line) => {
    const end = lines[line + 1]?.at ?? totalSlots * eighth
    const solfege = !raw && !text
    const words = solfege
      ? measures[line]!.map((note) => names[note.key.midi % 12]!)
      : splitText(text)
    if (!words.length) {
      cues.push({ at, words, active: -1, line, solfege })
      return
    }
    while (index < notes.length && notes[index]!.start * eighth < at - 0.0001) index++
    const starts: number[] = []
    while (index < notes.length && notes[index]!.start * eighth < end - 0.0001)
      starts.push(notes[index++]!.start * eighth)
    words.forEach((_, i) => {
      const when =
        starts.length >= words.length
          ? starts[Math.floor((i * starts.length) / words.length)]!
          : at + ((end - at) * i) / words.length
      cues.push({ at: i === 0 ? at : when, words, active: i, line, solfege })
    })
  })
  return cues
}

export function cueAt(cues: Cue[], seconds: number) {
  let lo = 0,
    hi = cues.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (cues[mid]!.at <= seconds + 0.00001) lo = mid + 1
    else hi = mid
  }
  return cues[lo - 1]
}

// 只在歌词切字时重绘这一行。换速、暂停和跳转都复用音频时钟，无独立计时器。
export function lyricClock() {
  let time = 0
  const listeners = new Set<() => void>()
  return {
    read: () => time,
    publish(value: number) {
      time = value
      listeners.forEach((listener) => listener())
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
