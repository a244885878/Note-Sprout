import { original } from '../demo/demo'
import { slotsPerBar, type ScoreData } from '../../library/score/score'

export type Mode = 'demo' | 'practice' | 'perform'
export type TimedMode = 'perform' | 'demo'
type Timed = {
  mode: TimedMode
  index: number
  countIn: number
  paused?: true
  event?: number
  gap?: boolean
}
type Complete = { mode: 'complete'; finished: Mode }
type Practice = {
  mode: 'practice'
  index: number
  mistake?: number
  heldBy?: string
}
export type Session = { mode: 'idle'; index?: number } | Complete | Practice | Timed
export const idle: Session = { mode: 'idle' }

// 离开页面时只保留当前音，回来后由用户主动重新开始。
export function interrupt(session: Session): Session {
  if (session.mode === 'idle' || session.mode === 'complete') return session
  return { mode: 'idle', index: session.index }
}

// 电脑键按谱上的物理键名匹配，触屏按实际 MIDI 匹配。查询不推进谱位或触发发声。
export function scoreTarget(
  session: Session,
  input: number | string,
  score: ScoreData,
  seconds?: number,
  speed = 1,
) {
  if (session.mode === 'complete' || session.mode === 'demo' || session.index === undefined) return
  if (session.mode === 'perform' && (session.paused || session.countIn > 0)) return
  if (session.mode === 'practice' && session.heldBy) return
  const { notes, eighth } = score
  // 小节线后的延音只供显示。查找力度和表情要用原来的起音位置，
  // 否则稍晚按下就会使用不带分轨表情的备用音色。
  let head = session.index
  while (head > 0 && notes[head]?.tied) head--
  const note = notes[head]
  if (!note) return
  const matches = (n: typeof note) =>
    !n.rest && (typeof input === 'number' ? n.key.midi === input : n.key.code === input)
  const current = matches(note) ? note : undefined
  if (session.mode !== 'perform' || seconds === undefined) return current

  // 音频时钟记录原速秒数。只在相邻按键边缘留出实际 50 ms，慢练不扩大容差。
  const tolerance = 0.05 * speed + 1e-8
  const next = score.nextNote(note.index)
  const early = next && matches(next) ? Math.abs(next.start * eighth - seconds) : Infinity
  // 同键连击按两次起音的距离判断。即使两音之间有几毫秒的休止，
  // 也不能因为刚越过前一音的结束点，就把力度突然切回前一击。
  const approachingRepeat = (from: typeof note) =>
    next?.key.midi === from.key.midi && early <= tolerance && early < seconds - from.start * eighth
  if (current) return approachingRepeat(current) ? next : current
  let i = note.index - 1
  while (notes[i]?.rest || notes[i]?.tied) i--
  const previous = notes[i]
  if (previous && matches(previous)) {
    if (note.rest && approachingRepeat(previous)) return next
    const late = Math.abs(seconds - (previous.start * eighth + previous.seconds))
    if (late <= tolerance && late < early) return previous
  }
  if (early <= tolerance) return next
}

export function scoreVelocity(session: Session, midi: number, score: ScoreData = original) {
  return scoreTarget(session, midi, score)?.velocity
}

// 人声乐句和弹唱谱中有延音的器乐段允许两指交接，长休止和同键重弹仍需先抬指。
export function legatoNext(score: ScoreData, index: number) {
  if (!score.precise && !score.pianoPedal?.[index]) return
  const current = score.notes[index]
  const next = score.nextNote(index)
  if (!current || current.rest || !next || current.key.midi === next.key.midi) return
  const gap = (next.start - current.start - current.duration) * score.eighth
  if (gap <= 0.08 + 1e-8) return next
}

export function playNote(
  session: Session,
  source: string,
  midi?: number,
  score: ScoreData = original,
): Session {
  if (session.mode !== 'practice') return session
  const { notes } = score
  if (session.heldBy) {
    if (midi !== undefined) {
      if (source === session.heldBy) return session
      const next = legatoNext(score, session.index)
      if (!next || next.key.midi !== midi) return session
      return { mode: 'practice', index: next.index, heldBy: source }
    }
    // 接指后松开旧键不能再前进一次。持键时间只引导，不作为通关门槛。
    if (session.heldBy !== source) return session
    const next = score.nextNote(session.index)
    return next
      ? { mode: 'practice', index: next.index }
      : { mode: 'complete', finished: 'practice' }
  }
  if (midi === undefined) return session
  return notes[session.index]?.key.midi === midi
    ? { mode: 'practice', index: session.index, heldBy: source }
    : { ...session, mistake: midi }
}

export function position(
  mode: TimedMode,
  elapsed: number,
  firstSlot = 0,
  { eighth, slotIndex, totalSlots, precise, notes }: ScoreData = original,
): Timed | Complete {
  // 锚点和当前时间相减可能让正好到达的首拍落在上一格末尾。
  const local =
    Math.floor(Math.max(0, elapsed) / eighth + 1e-8) - (mode === 'perform' ? slotsPerBar : 0)
  const slot = firstSlot + Math.max(0, local)
  if (slot >= totalSlots) return { mode: 'complete', finished: mode }
  const countIn = local < 0 ? Math.ceil(-local / 2) : 0
  if (!precise) return { mode, index: slotIndex[slot]!, countIn }
  const at = firstSlot + Math.max(0, elapsed / eighth - (mode === 'perform' ? slotsPerBar : 0))
  if (at >= totalSlots) return { mode: 'complete', finished: mode }
  let index = slotIndex[Math.floor(at)]!
  while (notes[index + 1] && notes[index + 1]!.start <= at + 1e-8) index++
  return { mode, index, countIn }
}
