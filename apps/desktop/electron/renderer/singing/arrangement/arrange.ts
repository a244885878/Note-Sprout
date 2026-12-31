import { sourceParts } from './attach'
import { performed } from './performed'
import { arrangeBand, type Hit, type BandTrack } from '../../../../src/band/playback/parts'
import { voicings, type Harmony } from '../../../../src/library/score/arrangement'
import type { ScoreData } from '../../../../src/library/score/score'
import type { PreviewNote } from '../../../host/preview/previewRequest'
import { rate } from '../../../host/meter'

export const lanes = ['hand', 'chord', 'bass', 'beat'] as const
export type Lane = (typeof lanes)[number]
export const names = { hand: '弹唱谱', chord: '和弦', bass: '低音', beat: '节奏' }
export type Levels = Record<Lane, number>
export const initial: Levels = { hand: 100, chord: 70, bass: 76, beat: 64 }
export const laneOf = (hit: Hit) =>
  hit.part === 'bass' || hit.part === 'chord' ? hit.part : 'beat'
export type Source = { vocal: ScoreData; harmony: Harmony[] }

// 使用谱面已有的和弦、强拍偏移与副歌标记。无弹奏音符的休止小节保持留白。
// 同一条辅助轨供片段试听和实时演奏，用户负责的分解和弦不编入自动声部。
export function support({ vocal, harmony }: Source): BandTrack {
  if (!harmony.length || vocal.totalSlots !== 8 * harmony.length)
    throw new Error('弹唱谱和和弦的小节数不同。')
  const recording = sourceParts(vocal)
  if (recording) return performed(vocal, recording)
  const basic = arrangeBand(harmony, 'vocal')
  const track: BandTrack = Array.from({ length: vocal.totalSlots }, () => [])
  const starts = harmony.map((bar, i) => i * 8 + (bar.beatOffset ?? 0))
  for (const [bar, entry] of harmony.entries()) {
    if (vocal.measures[bar]!.every((n) => n.rest)) continue
    const start = starts[bar]!
    const gap = vocal.measures[bar + 1]?.every((n) => n.rest)
    const stop = gap ? (bar + 1) * 8 : (starts[bar + 1] ?? vocal.totalSlots)
    const last = bar === harmony.length - 1
    const strength = entry.chorus ? 1 : 0.8
    for (let j = 0; j < 8 && start + j < stop; j++) {
      const at = start + j
      const append = (hit: Hit) => {
        const slots = Math.min(stop - at, hit.slots)
        if (slots > 0) track[at]!.push({ ...hit, slots, level: hit.level * strength })
      }
      for (const hit of basic[bar * 8 + j]!) {
        if (hit.part === 'chord') continue
        // 收尾小节如果还有一次和弦变化，前一个低音必须先让开。
        if (last && hit.part === 'bass' && entry.chords[0] !== entry.chords[1])
          append({ ...hit, slots: 3.6 })
        else append(hit)
      }
      if (j !== 0 && j !== 4) continue
      const change = entry.chords[0] !== entry.chords[1]
      if (last && j === 4 && !change) continue
      const notes = voicings[entry.chords[j === 0 ? 0 : 1]]
      if (last && j === 4)
        append({ part: 'bass', midi: notes[0], level: 0.78, delay: 0, slots: 3.6 })
      // 和弦置于上方，给手弹根音留出空间。只使用谱中已有的和弦音。
      for (const [i, key] of notes.slice(1).entries()) {
        const slots = last && !change ? 7.4 : entry.chorus ? 3.65 : 3.25
        append({
          part: 'chord',
          midi: key,
          level: entry.chorus ? 0.96 : 0.81,
          delay: 0.012 * i,
          slots,
        })
      }
    }
  }
  return track
}

export function accompanimentNote(hit: Hit & { offset?: number }, time: number, seconds: number) {
  return {
    tone: hit.part === 'chord' ? 'epiano' : hit.part,
    midi: hit.midi || 69,
    at: time + hit.delay,
    offset: hit.offset ?? 0,
    duration: hit.slots * seconds,
    velocity: hit.level * (hit.part === 'chord' ? 32 : 60),
  }
}

// 最慢速度下两个小节为 12 秒，最多再预滚 2 秒，结尾留半秒收音。
export function passage(source: Source, track: BandTrack, bar: number) {
  const { vocal } = source
  if (
    !Number.isInteger(bar) ||
    bar < 0 ||
    bar >= source.harmony.length ||
    track.length !== vocal.totalSlots
  )
    throw new Error('请选择有效小节。')
  const first = bar * 8,
    until = Math.min(first + 16, vocal.totalSlots)
  const seconds = vocal.eighth
  const preroll = Math.min(first * seconds, 2)
  const origin = first * seconds - preroll
  const len = (until - first) * seconds
  const offset = Math.round(preroll * rate)
  const frames = Math.round((len + 0.5) * rate) + offset
  const groups: Record<Lane, PreviewNote[]> = { hand: [], chord: [], bass: [], beat: [] }
  function add(lane: Lane, n: PreviewNote) {
    const from = n.at - origin
    const skip = Math.max(0, -from)
    const duration = Math.min(n.duration - skip, preroll + len - Math.max(0, from))
    if (duration < 0.001 || n.at >= until * seconds) return
    groups[lane].push({ ...n, at: Math.max(0, from), offset: skip, duration })
  }
  for (const note of vocal.notes) {
    if (note.rest || note.start >= until || note.start + note.duration < first - 20) continue
    add('hand', {
      tone: 'piano',
      midi: note.key.midi,
      at: note.start * seconds,
      offset: 0,
      duration: note.seconds + (vocal.pianoPedal?.[note.index] ?? 0),
      velocity: note.velocity,
    })
  }
  for (let i = sourceParts(vocal) ? 0 : Math.max(0, first - 24); i < until; i++)
    for (const hit of track[i]!) add(laneOf(hit), accompanimentNote(hit, i * seconds, seconds))
  return { groups, frames, offset, seconds, len, first, until }
}
export type Passage = ReturnType<typeof passage>

export function sections(harmony: Harmony[]) {
  return harmony.flatMap((bar, i) => {
    const prev = harmony[i - 1]
    if (prev?.section === bar.section && prev.chorus === bar.chorus) return []
    const title = bar.section.trim() || (bar.chorus ? '副歌' : '演唱段')
    return [{ value: i, label: title + ' · 第 ' + (i + 1) + ' 小节' }]
  })
}
