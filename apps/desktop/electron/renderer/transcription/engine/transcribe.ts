import { comparable } from './evidence/coverage.ts'
import type { Phrasing } from '../../../../src/library/score/phrasing'
import { checkRecording, lowestKey, tick, type Recording } from './input.ts'
import { gather, type Evidence } from './evidence/blend.ts'
import { unit } from './evidence/channel.ts'
import { decode, type Note } from './decoder/path.ts'

export type Decision = {
  from: 'rest' | 'repeat' | 'change'
  support: number
  vocal: boolean
  mix: boolean
  onset: number
  context: number
  transitionMs: number
  leadInMs: number
  landingMs: number
  releaseMs: number
  vowelSupport: number
  stepSupport: number
  transferSupport: number
  shortSupport: number
  overlapMs: number
}

function describe(note: Note, e: Evidence) {
  const { key, start, end } = note
  const prev = start.previous
  let overlapMs = 0
  let peak = -100,
    mix = 0,
    vocal = 0
  for (let i = start.at; i < end; i++) {
    const a = e.vocal.points[i]!,
      b = e.mix.points[i]!
    if (e.supported[i] === key) overlapMs += tick
    peak = Math.max(peak, a.level)
    vocal += a.pitch[key - lowestKey]! * a.loud
    mix += b.pitch[key - lowestKey]! * b.loud
  }
  const len = end - start.at
  const support = unit((0.8 * vocal + 0.2 * mix) / len)
  const vowel = e.vowels[start.at]
  const decision: Decision = {
    from: prev?.end !== start.at ? 'rest' : prev.key === key ? 'repeat' : 'change',
    support,
    vocal: vocal / len >= 0.32,
    mix: mix / len >= 0.32,
    onset: start.edge.onset,
    context: e.matches.weight[start.at]!,
    transitionMs: (note.tail ?? 0) * tick,
    leadInMs: (start.leadIn ?? 0) * tick,
    landingMs: (start.landing ?? 0) * tick,
    releaseMs: (note.release ?? 0) * tick,
    vowelSupport:
      prev?.end === start.at && prev.key === key && vowel?.key === key ? vowel.strength : 0,
    stepSupport: start.stepSupport ?? 0,
    transferSupport: start.transferSupport ?? 0,
    shortSupport: note.shortSupport ?? 0,
    overlapMs,
  }
  const velocity = Math.round(40 + 50 * unit((peak - e.vocal.reference + 23) / 28))
  return { decision, velocity }
}

export function transcribe(recording: Recording, signal?: AbortSignal) {
  const duration = checkRecording(recording, signal)
  const evidence = gather(recording, duration, signal)
  const path = decode(evidence, duration, signal)
  const notes: Phrasing = [],
    decisions: Decision[] = []
  let voiced = 0,
    shared = 0,
    clear = 0
  for (const event of path) {
    const { decision, velocity } = describe(event, evidence)
    const a = tick * event.start.at,
      b = Math.min(duration, tick * event.end)
    notes.push([a, b, event.key, velocity])
    decisions.push(decision)
    voiced += b - a
    if (decision.vocal && decision.mix) shared += b - a
    if (decision.vocal && decision.support > 0.5) clear += b - a
  }
  signal?.throwIfAborted()
  // 空白、无法确定歌声的单路输出和超过存档上限的结果不能被标成已核验。
  const verified =
    notes.length <= 8000 &&
    clear >= 300 &&
    clear >= 0.55 * voiced &&
    shared >= 0.4 * voiced &&
    comparable(recording, evidence)
  return { notes, decisions, verified }
}
