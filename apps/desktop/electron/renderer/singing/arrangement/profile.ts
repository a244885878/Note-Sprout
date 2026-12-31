import type { ScoreData } from '../../../../src/library/score/score'
import { voicings, type Harmony } from '../../../../src/library/score/arrangement'
import type { Drum, Timed } from '../analysis/attacks'
import type { Comp, Stroke } from '../analysis/playAlong'

export type Parts = {
  bpm: number
  symbols: string[]
  hand: Stroke[]
  chord: Comp[]
  bass: Timed[]
  beat: Drum[]
}
export type Arrangement = { vocal: ScoreData; harmony: Harmony[] }

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

export function profile({ vocal, harmony }: Arrangement, input: unknown): input is Parts {
  if (!input || typeof input !== 'object' || vocal.totalSlots !== harmony.length * 8) return false
  const { bpm, symbols, hand, chord, bass, beat } = input as Parts
  const step = vocal.eighth * 1000
  const end = Math.ceil(step * vocal.totalSlots)
  if (
    bpm !== vocal.bpm ||
    !Array.isArray(symbols) ||
    symbols.length !== harmony.length ||
    !harmony.every(({ chords: [a, b] }, i) => symbols[i] === (a === b ? a : a + '/' + b))
  )
    return false
  if (
    !Array.isArray(hand) ||
    !hand.length ||
    hand.length > vocal.totalSlots ||
    !Array.isArray(beat) ||
    beat.length > Math.ceil(end / 75) ||
    !Array.isArray(chord) ||
    chord.length > 2 * harmony.length ||
    !Array.isArray(bass) ||
    bass.length > Math.ceil(end / 85)
  )
    return false
  let previous = -1,
    prior = -1
  for (const row of hand) {
    if (!Array.isArray(row) || row.length !== 3) return false
    const [slot, at, key] = row
    if (
      !integer(slot, previous + 1, vocal.totalSlots - 1) ||
      !integer(at, prior + 1, end - 30) ||
      !integer(key, 21, 108) ||
      Math.abs(at - slot * step) > 0.6 * step + 1 ||
      Math.floor(at / (step * 8)) !== Math.floor(slot / 8)
    )
      return false
    const n = vocal.notes[vocal.slotIndex[slot]!]
    if (!n || n.rest || n.start !== slot || n.key.midi !== key) return false
    previous = slot
    prior = at
  }
  let before = -75
  for (const row of beat) {
    if (
      !Array.isArray(row) ||
      row.length !== 4 ||
      !integer(row[0], before + 75, end - 1) ||
      !integer(row[1], 0, 100) ||
      !integer(row[2], 0, 100) ||
      !integer(row[3], 0, 100) ||
      !row.slice(1).some(Boolean)
    )
      return false
    before = row[0]
  }
  // 低音允许转位，和弦则必须能在对应半小节找到。实奏可以在强拍
  // 前弱起，也可以延至本段末格进入，持续音不得穿过下一次换和弦。
  const changes = harmony.flatMap(({ chords, beatOffset }, i) =>
    chords.map((key, j) => ({
      start: (8 * i + (beatOffset ?? 0) + 4 * j) * step,
      key,
    })),
  )
  let head = 0
  function matches(at: number, duration: number, name: string) {
    while (changes[head] && changes[head]!.start + 4 * step < at - 1) head++
    for (let j = head; j < changes.length && changes[j]!.start <= at + step + 1; j++) {
      if (changes[j]!.key !== name) continue
      let k = j + 1
      while (k < changes.length && changes[k]!.key === name) k++
      if (!changes[k] || at + duration <= changes[k]!.start + 1) return true
    }
    return false
  }
  function timed(list: Timed[] | Comp[], isBass: boolean) {
    let next = 0
    for (const row of list) {
      if (!Array.isArray(row) || row.length !== 4) return false
      const [at, duration, key, level] = row
      if (
        !integer(at, next, end - 1) ||
        !integer(duration, isBass ? 85 : 75, end - at) ||
        !integer(level, 1, 100)
      )
        return false
      if (isBass) {
        if (!integer(key, 21, 60)) return false
      } else if (
        typeof key !== 'string' ||
        !Object.hasOwn(voicings, key) ||
        !matches(at, duration, key)
      )
        return false
      next = at + duration
    }
    return true
  }
  return timed(bass, true) && timed(chord, false)
}
