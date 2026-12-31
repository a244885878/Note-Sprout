import {
  keyboardMap,
  minOctave,
  maxOctave,
  octaveSpan,
  planOctaves,
  playableMidi,
} from '@notesprout/music-theory'
import type { DemoEvent } from '../../library/score/phrasing'
import { scoreNote, type ScoreData } from '../../library/score/score'
import type { Session } from '../session/session'
import { demoRange } from '../../../electron/renderer/keys/mapping'

const maps = Array.from({ length: maxOctave - minOctave + 1 }, (_, i) => {
  const octave = i + minOctave
  const keys = keyboardMap(octave)
  return { octave, keys: new Map(keys.map((k) => [k.midi, k])) }
})

export function fits(score: ScoreData, register: number, semitones = 0) {
  const shift = register * 12 + semitones
  const valid = (midi: number) => midi + shift >= 21 && midi + shift <= 108
  return (
    Number.isInteger(register) &&
    Number.isInteger(semitones) &&
    score.notes.every((n) => n.rest || valid(n.key.midi)) &&
    (score.demo?.every((n) => valid(n.midi)) ?? true)
  )
}

// 电脑键盘始终能走到两端。少数曲目在映射到顶或到底后还能整体移调，保留这些档位。
export function availableRegisters(score: ScoreData, base: number) {
  let low = minOctave - base
  let high = maxOctave - base
  while (low > -octaveSpan && fits(score, low - 1)) low--
  while (high < octaveSpan && fits(score, high + 1)) high++
  return Array.from({ length: high - low + 1 }, (_, i) => low + i)
}

export function transpose(
  score: ScoreData,
  register: number,
  semitones = 0,
  edges: 'strict' | 'fold' = 'strict',
): ScoreData {
  const shift = register * 12 + semitones
  if (
    !shift ||
    !Number.isInteger(shift) ||
    (edges === 'strict' && !fits(score, register, semitones))
  )
    return score
  // 只重算音高和键位。沿用原来的索引与时值，保留十六分音符、跨线延音和同拨弦。
  const pitch = (midi: number) => playableMidi(midi + shift)
  const move = (event: DemoEvent) => ({ ...event, midi: pitch(event.midi) })
  const groups = score.precise ? [score.notes] : score.measures
  const octaves = planOctaves(
    groups.map((bar) => bar.filter((n) => !n.rest).map((n) => pitch(n.key.midi))),
  )
  let played = 0
  const notes = score.notes.map((n) =>
    n.rest
      ? n
      : scoreNote(
          pitch(n.key.midi),
          octaves[played++]!,
          n.velocity,
          n.index,
          n.measure,
          n.offset,
          n.duration,
          score.eighth,
          n.tied,
        ),
  )
  const picking: ScoreData['picking'] = score.picking && new Map()
  if (picking && score.picking) {
    for (const [index, pick] of score.picking) {
      picking.set(index, { ...pick, strings: pick.strings.map(move) })
    }
  }
  return {
    ...replaceNotes(score, notes),
    transposition: shift,
    phrasing: score.phrasing?.map(([a, b, m, v]) => [a, b, pitch(m), v]),
    demo: score.demo?.map(move),
    picking,
  }
}

// 调整的是物理键位，绝不改变示范的 MIDI 音高。超出键盘时沿用原谱的自动换区。
export function applyRange(score: ScoreData, octave: number, followPhrase = false): ScoreData {
  const preferred = maps[octave - minOctave]!
  const notes = score.notes.map((note) => {
    if (note.rest) return { ...note, octave }
    const key = preferred.keys.get(note.key.midi)
    return key ? { ...note, key, octave } : note
  })
  const mapped = followPhrase ? accompanimentKeys(notes, octave) : notes
  return { ...replaceNotes(score, mapped), preferredOctave: octave }
}

// 弹唱前奏里高音与低音会交替出现。如果每个音都立即切回常用区，
// 两个不同八度的音可能连续提示同一颗电脑键。只重新安排必须换区的小节。
const positions = new Map<string, [number, number]>()
for (const [y, row] of ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'].entries()) {
  const offset = [0, 0.25, 0.5, 1][y]!
  for (const [x, label] of Array.from(row).entries()) positions.set(label, [x + offset, y])
}
type Key = ScoreData['notes'][number]['key']
type Route = { key: Key; octave: number; index: number; cost: number; prior?: Route }

function move(from: Route, key: Key, octave: number, rest: boolean) {
  if (rest) return from.cost + Number(from.octave !== octave)
  const a = positions.get(from.key.label)!,
    b = positions.get(key.label)!
  const span = Math.hypot(a[0] - b[0], a[1] - b[1])
  // 超过一手约五个键宽，逐渐增加移手代价。跨区后还指向同一键尤其难跟。
  const shift = from.octave === octave ? 0 : span === 0 ? 18 : 6
  return from.cost + shift + span + 3 * Math.max(0, span - 5) ** 2
}

function accompanimentKeys(notes: ScoreData['notes'], home: number) {
  const outside = new Set(notes.filter((n) => !n.rest && n.octave !== home).map((n) => n.measure))
  if (!outside.size) return notes
  let routes: Route[] = []
  for (const n of notes) {
    if (n.rest) continue
    const next: Route[] = []
    for (const { keys, octave } of maps) {
      if (octave !== home && !outside.has(n.measure)) continue
      const key = keys.get(n.key.midi)
      if (!key) continue
      let prior: Route | undefined
      let best = Infinity
      for (const route of routes) {
        const old = notes[route.index]!
        // 只消除已有换区，不能把休止处的换区挪进连奏，也不新增同键异音。
        if (
          route.octave !== octave &&
          (old.octave === n.octave ||
            route.key.midi === key.midi ||
            (route.key.code === key.code && old.key.code !== n.key.code))
        )
          continue
        const cost = move(route, key, octave, route.index + 1 < n.index)
        if (cost < best) {
          prior = route
          best = cost
        }
      }
      if (!prior && routes.length) continue
      next.push({
        key,
        octave,
        index: n.index,
        cost: (prior ? best : 0) + Math.abs(octave - home),
        prior,
      })
    }
    if (!next.length) return notes
    routes = next
  }
  const mapped = notes.slice()
  let path: Route | undefined = routes.reduce((a, b) => (a.cost <= b.cost ? a : b))
  while (path) {
    const { key, octave, index } = path
    mapped[index] = { ...notes[index]!, key, octave }
    path = path.prior
  }
  // 休止时提前显示下一音的键位，避免经过空拍先跳回常用区。
  for (let i = mapped.length - 2; i >= 0; i--) {
    if (mapped[i]!.rest) mapped[i] = { ...mapped[i]!, octave: mapped[i + 1]!.octave }
  }
  const changes = (line: ScoreData['notes']) =>
    line.reduce((n, item, i) => n + Number(i > 0 && item.octave !== line[i - 1]!.octave), 0)
  return changes(mapped) > changes(notes) ? notes : mapped
}

function replaceNotes(score: ScoreData, notes: ScoreData['notes']): ScoreData {
  const measures = score.measures.map((bar) => bar.map((note) => notes[note.index]!))
  return {
    ...score,
    notes,
    measures,
    nextNote(index) {
      const next = score.nextNote(index)
      return next && notes[next.index]
    },
  }
}

// 快速经过音未必有独立的谱面格，示范期间键盘和提示跟随实际发声。
export function guideNotes(
  score: ScoreData,
  session: Exclude<Session, { mode: 'complete' }>,
  index: number,
) {
  const note = score.notes[index]!
  if (score.precise) {
    const next = score.nextNote(index)
    return { note: note.rest && next ? { ...note, octave: next.octave } : note, next }
  }
  if (session.mode !== 'demo' || session.event === undefined || !score.demo)
    return { note, next: score.nextNote(index) }
  const event = session.event
  function at(i: number) {
    const sound = score.demo?.[i]
    if (!sound) return
    const slot = Math.floor(sound.start / score.eighth)
    const base = score.notes[score.slotIndex[slot]!] ?? note
    const preferred = maps[(score.preferredOctave ?? base.octave) - minOctave]!
    const fallback = maps[base.octave - minOctave]!
    const range =
      (import.meta.env.MODE === 'desktop'
        ? demoRange(score, sound.midi, base.octave)
        : undefined) ?? [preferred, fallback, ...maps].find((r) => r.keys.has(sound.midi))!
    return {
      ...base,
      rest: false,
      key: range.keys.get(sound.midi)!,
      octave: range.octave,
      seconds: sound.seconds,
      velocity: sound.velocity,
      touch: sound.velocity < 60 ? '轻弹' : sound.velocity < 85 ? '自然弹' : '稍用力',
    }
  }
  return session.gap
    ? { note: { ...note, rest: true }, next: at(event) }
    : { note: at(event) ?? note, next: at(event + 1) }
}
