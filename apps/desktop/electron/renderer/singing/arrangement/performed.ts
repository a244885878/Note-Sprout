import type { BandTrack, Hit } from '../../../../src/band/playback/parts'
import { voicings } from '../../../../src/library/score/arrangement'
import type { ScoreData } from '../../../../src/library/score/score'
import type { Parts } from './profile'

// 只按八分格建立索引。格内的毫秒偏移交给预览和实弹，保留原曲切分。
export function performed(vocal: ScoreData, parts: Parts) {
  const { totalSlots, eighth, measures } = vocal
  const track: BandTrack = Array.from({ length: totalSlots }, () => [])
  const silent = measures.map((row) => row.every((n) => n.rest))
  let stop = totalSlots
  const stops = silent.map(() => stop)
  for (let i = silent.length - 1; i >= 0; i--) {
    if (silent[i]) stop = i * 8
    stops[i] = stop
  }
  function add(part: Hit['part'], ms: number, duration: number, level: number, midi = 0) {
    if (!level) return
    const exact = ms / (1000 * eighth)
    const position = Math.abs(exact - Math.round(exact)) < 1e-8 ? Math.round(exact) : exact
    const slot = Math.floor(position)
    if (slot >= totalSlots || silent[Math.floor(slot / 8)]) return
    const remaining = stops[Math.floor(slot / 8)]! - position
    const slots = Math.min(duration / (eighth * 1000), remaining)
    if (slots * eighth < 0.001) return
    track[slot]!.push({ part, midi, slots, level: level / 100, delay: (position - slot) * eighth })
  }
  for (const [at, kick, snare, hat] of parts.beat) {
    add('kick', at, 180, kick)
    add('snare', at, 168, snare)
    add('hat', at, 105, hat)
  }
  for (const [at, duration, key, level] of parts.bass)
    add('bass', at, duration, key < 32 ? Math.min(100, level * 1.08) : level, key)
  for (const [at, duration, name, level] of parts.chord) {
    const keys = voicings[name].slice(1)
    for (const [i, key] of keys.entries()) {
      const delay = i * 9
      add('chord', at + delay, duration - delay, level, key)
    }
  }
  for (const hits of track) hits.sort((a, b) => a.delay - b.delay)
  return track
}
