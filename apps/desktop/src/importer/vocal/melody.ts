import { makeScores, voicings, type Chord, type Harmony } from '../../library/score/arrangement'
import type { Bar } from '../../library/score/score'
import type { Song } from '../../library/catalog/catalog'

export interface Transcription {
  notes: { midi: number; start: number; end: number; velocity?: number }[]
  bpm: number
  duration: number
}
type Onset = { pitch: number; strength: number }
const chords = Object.keys(voicings) as Chord[]

// 用相邻乐音与三和弦的重合度估算一个小节的伴奏，不声称还原原版和声。
function chordFor(bar: Bar, previous: Chord) {
  let best = previous
  let maximum = -Infinity
  for (const chord of chords) {
    const tones = voicings[chord].map((n) => n % 12)
    let score = chord === previous ? 0.25 : 0
    bar[0].forEach((midi, i) => {
      if (midi === null) return
      if (tones.includes(midi % 12)) score += i % 4 === 0 ? 2 : 1
      if (midi % 12 === tones[0]) score += 0.35
    })
    if (score > maximum) {
      best = chord
      maximum = score
    }
  }
  return best
}

export function fromMelody({ notes, bpm, duration }: Transcription) {
  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > 900 ||
    !Number.isFinite(bpm) ||
    bpm <= 0
  )
    throw new Error('请使用 15 分钟以内、有明确速度的曲子。')
  const tempo = Math.min(200, Math.max(40, Math.round(bpm)))
  const starts = new Map<number, Onset>()
  let last = -1
  let end = 0
  for (const { midi, start, end: off, velocity = 76 } of notes) {
    if (
      !Number.isInteger(midi) ||
      midi < 21 ||
      midi > 108 ||
      !Number.isFinite(start) ||
      start < 0 ||
      !Number.isFinite(off) ||
      off <= start ||
      off > 901
    )
      continue
    const slot = Math.round((start * tempo) / 30)
    // 同拍多声部保留上声部，空隙在简化谱中延音，跨小节重新起音。
    if ((starts.get(slot)?.pitch ?? 0) < midi)
      starts.set(slot, { pitch: midi, strength: Math.max(1, Math.min(127, Math.round(velocity))) })
    last = Math.max(last, slot)
    end = Math.max(end, Math.round((off * tempo) / 30))
  }
  if (!starts.size) throw new Error('没有识别到钢琴音域内的旋律，请试试清晰的单音录音或乐谱。')
  const bars: Bar[] = []
  let carry: Onset | undefined
  const first = Math.min(...starts.keys())
  const length = Math.max(last + 1, end)
  for (let offset = first; offset < length; offset += 8) {
    const pitches: (number | null)[] = []
    const strengths: number[] = []
    for (let i = 0; i < 8; i++) {
      const event = starts.get(offset + i) ?? (i === 0 ? carry : undefined)
      pitches.push(event?.pitch ?? null)
      if (event) {
        strengths.push(event.strength)
        carry = event
      }
    }
    bars.push([pitches, strengths])
  }
  return { bars, bpm: tempo, leadIn: (first * 30) / tempo }
}

export function practiceScore({
  bars,
  bpm,
}: ReturnType<typeof fromMelody>): Pick<Song, 'solo' | 'harmony' | 'vocal'> {
  if (
    !Array.isArray(bars) ||
    !bars.length ||
    bars.length > 800 ||
    !Number.isInteger(bpm) ||
    bpm < 40 ||
    bpm > 200
  )
    throw new Error('简化谱数据无效。')
  let previous: Chord = 'C'
  const harmony = bars.map((bar): Harmony => {
    previous = chordFor(bar, previous)
    return { chords: [previous, previous], section: '练习谱', chorus: false }
  })
  return makeScores(bars, harmony, bpm)
}
