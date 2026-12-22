import { eighth, notes, slotIndex, slotsPerBar, totalSlots } from './demo'

export type Mode = 'demo' | 'practice' | 'perform'
export type TimedMode = 'perform' | 'demo'
type Timed = { mode: TimedMode; index: number; countIn: number; paused?: true }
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

export function playNote(session: Session, source: string, midi?: number): Session {
  if (session.mode !== 'practice') return session
  if (session.heldBy) {
    // 其他手指松开不应使当前音提前结束。持键时间只引导，不作为通关门槛。
    if (session.heldBy !== source || midi !== undefined) return session
    const index = session.index + 1
    return index < notes.length
      ? { mode: 'practice', index }
      : { mode: 'complete', finished: 'practice' }
  }
  if (midi === undefined) return session
  return notes[session.index]?.key.midi === midi
    ? { mode: 'practice', index: session.index, heldBy: source }
    : { ...session, mistake: midi }
}

export function position(mode: TimedMode, elapsed: number, firstSlot = 0): Timed | Complete {
  const local = Math.floor(Math.max(0, elapsed) / eighth) - (mode === 'perform' ? slotsPerBar : 0)
  const slot = firstSlot + Math.max(0, local)
  if (slot >= totalSlots) return { mode: 'complete', finished: mode }
  return { mode, index: slotIndex[slot]!, countIn: local < 0 ? Math.ceil(-local / 2) : 0 }
}
