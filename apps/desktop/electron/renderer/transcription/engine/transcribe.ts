import { sharedPitch } from './evidence/pitch/vibrato.ts'
import { comparable } from './evidence/coverage.ts'
import type { Phrasing } from '../../../../src/library/score/phrasing'
import { checkRecording, keys, lowestKey, tick, type Recording } from './input.ts'
import { gather, type Evidence } from './evidence/blend.ts'
import { unit } from './evidence/channel.ts'
import { decode, type Note } from './decoder/path.ts'
import type { TransferMode } from './decoder/transfer.ts'

export type Decision = {
  from: 'rest' | 'repeat' | 'change'
  support: number
  fixedSupport: number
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
  burstMs: number
  sustainedMs: number
  vibratoMs: number
  overlapMs: number
}

function describe(note: Note, e: Evidence, duration: number) {
  const { key, start, end } = note
  const prev = start.previous
  let fixed = 0
  let burstMs = 0
  let sustainedMs = 0
  let vibratoMs = 0
  let overlapMs = 0
  let peak = -100,
    mix = 0,
    vocal = 0
  for (let i = start.at; i < end; i++) {
    const a = e.vocal.points[i]!,
      b = e.mix.points[i]!
    // 录音结尾可能不足一整帧，追溯时长不能越过实际音尾。
    const ms = Math.min(tick, duration - i * tick)
    let shared = 0
    if (e.centers[i] === key) {
      vibratoMs += ms
      shared = sharedPitch(e.vocal, e.mix, i, key)
    }
    const p = e.bursts[i]
    if (
      p?.key === key &&
      i < end - (note.tail ?? 0) - (note.release ?? 0) &&
      i >= p.from &&
      e.scores[i * keys + key - lowestKey]! > 0
    )
      burstMs += ms
    if (e.sustained[i] === key) sustainedMs += ms
    if (e.supported[i] === key) overlapMs += ms
    peak = Math.max(peak, a.level)
    const voice = a.pitch[key - lowestKey]! * a.loud
    const raw = b.pitch[key - lowestKey]! * b.loud
    fixed += 0.8 * voice + 0.2 * raw
    vocal += Math.max(voice, shared)
    mix += Math.max(raw, shared)
  }
  const len = end - start.at
  const support = unit((0.8 * vocal + 0.2 * mix) / len)
  const vowel = e.vowels[start.at]
  const endingMs = (frames = 0) =>
    Math.max(0, Math.min(duration, end * tick) - (end - frames) * tick)
  const decision: Decision = {
    from: prev?.end !== start.at ? 'rest' : prev.key === key ? 'repeat' : 'change',
    support,
    fixedSupport: unit(fixed / len),
    vocal: vocal / len >= 0.32,
    mix: mix / len >= 0.32,
    onset: start.edge.onset,
    context: e.matches.weight[start.at]!,
    transitionMs: endingMs(note.tail),
    leadInMs: (start.leadIn ?? 0) * tick,
    landingMs: (start.landing ?? 0) * tick,
    releaseMs: endingMs(note.release),
    vowelSupport:
      prev?.end === start.at && prev.key === key && vowel?.key === key ? vowel.strength : 0,
    stepSupport: start.stepSupport ?? 0,
    transferSupport: start.transferSupport ?? 0,
    shortSupport: note.shortSupport ?? 0,
    burstMs,
    sustainedMs,
    vibratoMs,
    overlapMs,
  }
  const velocity = Math.round(40 + 50 * unit((peak - e.vocal.reference + 23) / 28))
  return { decision, velocity }
}

export function transcribe(
  recording: Recording,
  signal?: AbortSignal,
  mode: TransferMode = 'prefix',
) {
  const duration = checkRecording(recording, signal)
  const evidence = gather(recording, duration, signal)
  return decide(recording, evidence, duration, signal, mode)
}

/** 基线与实验使用完全相同的整句搜索、音量、来源追溯和完整性检查。 */
export function decide(
  recording: Recording,
  evidence: Evidence,
  duration: number,
  signal?: AbortSignal,
  mode: TransferMode = 'prefix',
) {
  const path = decode(evidence, duration, signal, mode)
  const notes: Phrasing = [],
    decisions: Decision[] = []
  let voiced = 0,
    shared = 0,
    clear = 0
  for (const event of path) {
    const { decision, velocity } = describe(event, evidence, duration)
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
