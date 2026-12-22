import { eighth, notes } from './demo'
import { position, type TimedMode } from './session'
import type { createSynth } from './sound'

export const speeds = [0.5, 0.75, 1, 1.25] as const
export type Speed = (typeof speeds)[number]

type Audio = {
  context: Pick<AudioContext, 'currentTime'>
  play: ReturnType<typeof createSynth>['play']
}
type Voice = { start: number; end: number; release: () => void }
type Snapshot = ReturnType<typeof position>

// 用原速下经过的秒数保存进度，包含预备拍和音符内部的小数部分。
// 只有画面跨过音符、整拍或暂停状态变化时才通知 React。
export function createPlayback(
  mode: TimedMode,
  from: number,
  speed: Speed,
  audio: Audio,
  notify: (state: Snapshot) => void,
) {
  const firstSlot = notes[from]!.start
  const voices = new Map<number, Voice>()
  let pending = from
  let anchor = audio.context.currentTime + 0.03
  let elapsed = 0
  let paused = false
  let stopped = false
  let frame = 0
  let previous: Extract<Snapshot, { mode: TimedMode }> | undefined

  function progress(now: number) {
    return paused ? elapsed : elapsed + Math.max(0, now - anchor) * speed
  }

  function silence() {
    cancelAnimationFrame(frame)
    voices.forEach(({ release }) => release())
    voices.clear()
  }

  function stop() {
    stopped = true
    silence()
  }

  function schedule(now: number, index: number) {
    voices.forEach(({ end }, key) => {
      if (end <= now) voices.delete(key)
    })
    pending = Math.max(pending, index)
    while (pending < notes.length) {
      const note = notes[pending]!
      const onset = (note.start - firstSlot) * eighth
      const start = anchor + (onset - elapsed) / speed
      if (start > now + 0.5) break

      // 继续时只补当前音的余下时值，越接近尾声越轻，避免重新重敲。
      const offset = Math.max(0, now - start)
      const duration = note.seconds / speed
      const remaining = duration - offset
      if (remaining > 0.01) {
        const attack = Math.max(now, start)
        const length = remaining + 0.9
        const velocity = note.velocity * (remaining / duration)
        const release = audio.play(note.key.midi, attack, length, velocity)
        voices.set(pending, { start: attack, end: attack + length, release })
      }
      pending++
    }
  }

  function update() {
    if (stopped) return
    const now = audio.context.currentTime
    const state = position(mode, progress(now), firstSlot)
    if (state.mode === 'complete') {
      stop()
      notify(state)
      return
    }
    if (paused) state.paused = true
    if (
      !previous ||
      previous.index !== state.index ||
      previous.countIn !== state.countIn ||
      previous.paused !== state.paused
    ) {
      previous = state
      notify(state)
    }
    if (paused) return
    if (mode === 'demo') schedule(now, state.index)
    frame = requestAnimationFrame(update)
  }

  function pause() {
    if (paused || stopped) return
    elapsed = progress(audio.context.currentTime)
    paused = true
    silence()
    pending = from
    update()
  }

  function resume() {
    if (!paused || stopped) return
    anchor = audio.context.currentTime
    paused = false
    update()
  }

  function setSpeed(next: Speed) {
    if (stopped || speed === next) return
    const now = audio.context.currentTime
    elapsed = progress(now)
    speed = next
    if (paused) return
    anchor = Math.max(anchor, now)
    // 保留已经发声的音，只撤销旧速度下预排、还未响起的音。
    voices.forEach((voice, index) => {
      if (voice.start > now) {
        voice.release()
        voices.delete(index)
        pending = Math.min(pending, index)
      }
    })
    cancelAnimationFrame(frame)
    update()
  }

  update()
  return { stop, pause, resume, setSpeed }
}
