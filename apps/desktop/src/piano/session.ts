import { original } from './demo'
import { slotsPerBar, type ScoreData } from '../library/score'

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

// 同一音高在不同小节可能有不同力度。只跟随当前谱位，不替错音或额外声部改力度。
export function scoreVelocity(session: Session, midi: number, { notes }: ScoreData = original) {
  if (session.mode === 'complete' || session.mode === 'demo' || session.index === undefined) return
  if (session.mode === 'perform' && (session.paused || session.countIn > 0)) return
  if (session.mode === 'practice' && session.heldBy) return
  const note = notes[session.index]
  if (note && !note.rest && note.key.midi === midi) return note.velocity
}

export function playNote(
  session: Session,
  source: string,
  midi?: number,
  { notes }: ScoreData = original,
): Session {
  if (session.mode !== 'practice') return session
  if (session.heldBy) {
    // 其他手指松开不应使当前音提前结束。持键时间只引导，不作为通关门槛。
    if (session.heldBy !== source || midi !== undefined) return session
    let index = session.index + 1
    while (notes[index]?.rest || notes[index]?.tied) index++
    return index < notes.length
      ? { mode: 'practice', index }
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
  const local = Math.floor(Math.max(0, elapsed) / eighth) - (mode === 'perform' ? slotsPerBar : 0)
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
