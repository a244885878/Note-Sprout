import type { Song } from '../library/catalog'
import { slotsPerBar } from '../library/score'
import { embedded, measureWords, isInstrumental } from './source'

import { distributeLines, leadSection, wordTiming } from './singing'
import { tags, timedLine, type Line } from './timestamps'
export type Cue = { at: number; words: string[]; active: number; line: number; missing: boolean }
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
  const offset = (song.leadIn ?? 0) + Number(raw.match(/\[offset:([+-]?\d+)\]/i)?.[1] ?? 0) / 1000
  const seconds = song.solo.totalSlots * song.solo.eighth
  const timed = lines.flatMap((line) => timedLine(line, offset))
  if (raw.includes('\uFFFD') || raw.includes('\0')) throw new Error('请使用 UTF-8 编码的歌词文件。')
  if (lines.some((line) => /\[\d+:/.test(line.replace(tags, ''))))
    throw new Error('时间标记有误，请使用 [分:秒.百分秒] 格式。')
  const plain = lines.filter((line) => !/^\[[a-z]+:/i.test(line))
  if (!plain.length) throw new Error('请先粘贴歌词或选择文件。')
  if (timed.length && plain.some((line) => !line.match(tags)))
    throw new Error('部分歌词没有时间标记，请补齐时间或改用纯文本。')
  const bars = song.solo.measures.length
  const aligned = measureWords(song, raw)
  if (aligned) {
    if (aligned.some((text) => Array.from(text).length > 42))
      throw new Error('每小节最多 42 个字，请缩短歌词。')
    return aligned.map((text, i) => ({
      at: i * slotsPerBar * song.solo.eighth,
      text: text.trim(),
      missing: !text.trim() && !isInstrumental(song, i),
    }))
  }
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

// 不同谱版共用旋律的落字位置。歌词字数和音符数不一致时，按当前句分配。
export function lyricTimeline(song: Song, raw: string, melody = song.solo) {
  const { eighth, totalSlots, measures, notes } = melody
  const partial = !raw && embedded(song)
  const lines: Line[] = raw
    ? parseLines(raw, song)
    : measures.map((measure, i) => ({
        at: measure[0]!.start * eighth,
        text: song.harmony?.[i]?.lyric ?? '',
        missing: !(song.harmony?.[i]?.lyric?.trim() || (partial && isInstrumental(song, i))),
      }))
  const plain =
    raw && melody.demo && !raw.match(tags) && !measureWords(song, raw) && !song.phraseSizes
  const vocals = plain && melody.demo ? leadSection(melody.demo) : melody.demo
  if (plain && melody.demo) {
    const at = distributeLines(
      melody.demo,
      lines.map((line) => splitText(line.text).length),
    )
    if (at)
      lines.forEach((line, i) => {
        line.at = at[i]!
      })
  }
  const cues: Cue[] = []
  let index = 0
  lines.forEach(({ at, text, parts, stop, missing = false }, line) => {
    const end = lines[line + 1]?.at ?? totalSlots * eighth
    if (parts?.length && parts.at(-1)!.at < end) {
      const words = parts.map((p) => p.word)
      parts.forEach((part, i) => cues.push({ at: part.at, words, active: i, line, missing: false }))
      // 有逐字时间但末字没有结束标记时，根据延音和换气找到间奏。
      if (stop === undefined && vocals && end - parts.at(-1)!.at > 1.5) {
        const last = parts.at(-1)!.at
        while (index < vocals.length && vocals[index]!.start + vocals[index]!.seconds <= last)
          index++
        let finish = last + 0.35
        for (let j = index; j < vocals.length; j++) {
          const n = vocals[j]!
          if (n.start > finish + 0.16 || n.start >= end) break
          finish = Math.max(finish, n.start + n.seconds)
        }
        if (end - finish > 1.15) stop = finish + 0.18
      }
      if (stop !== undefined && stop < end)
        cues.push({ at: stop, words: [], active: -1, line: line + 0.5, missing: false })
      return
    }
    const words = missing ? [] : splitText(text)
    if (!words.length) {
      cues.push({ at, words, active: -1, line, missing })
      return
    }
    if (vocals) {
      while (index < vocals.length && vocals[index]!.start + vocals[index]!.seconds <= at) index++
      let j = index
      while (j < vocals.length && vocals[j]!.start < end) j++
      const plan = wordTiming(vocals.slice(index, j), words.length, at, end)
      words.forEach((_, i) =>
        cues.push({
          at: plan?.starts[i] ?? at + (Math.min(end - at, words.length * 0.3) * i) / words.length,
          words,
          active: i,
          line,
          missing,
        }),
      )
      const finish = plan?.until ?? at + Math.max(1.5, words.length * 0.35)
      if (end - finish > 1.15)
        cues.push({ at: finish + 0.18, words: [], active: -1, line: line + 0.5, missing: false })
      return
    }
    while (index < notes.length && notes[index]!.start * eighth < at - 0.0001) index++
    const starts: number[] = []
    while (index < notes.length && notes[index]!.start * eighth < end - 0.0001) {
      const note = notes[index++]!
      if (!note.rest) starts.push(note.start * eighth)
    }
    words.forEach((_, i) => {
      const when =
        starts.length >= words.length
          ? starts[Math.floor((i * starts.length) / words.length)]!
          : at + ((end - at) * i) / words.length
      cues.push({ at: i === 0 ? at : when, words, active: i, line, missing })
    })
  })
  return cues
}

// 部分歌词的空小节只保留紧邻的上句作提示，避免把已唱完的字当成当前歌词。
export function lyricGap(cues: Cue[], cue: Cue) {
  if (!cue.missing) return
  const previous = cues[cues.indexOf(cue) - 1]
  return { measure: cue.line + 1, previous: previous?.words.join('') ?? '' }
}

export function instrumentalLabel(cues: Cue[], cue?: Cue) {
  if (!cue || !cues.some((item) => item.line < cue.line && item.words.length)) return '前奏'
  return cues.some((item) => item.line > cue.line && item.words.length) ? '间奏' : '尾奏'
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
