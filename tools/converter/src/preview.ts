import { demoTrack } from '../../../apps/desktop/src/library/phrasing'
import { createSynth, type Tone } from '../../../apps/desktop/src/piano/sound'
import { voicings } from '../../../apps/desktop/src/library/arrangement'
import type { Draft } from './score'

let synth: ReturnType<typeof createSynth> | undefined
let backing: HTMLAudioElement | undefined
export function changeTone(tone: Tone) {
  synth?.changeTone(tone)
}
export function setBacking(blob?: Blob) {
  if (backing) {
    backing.pause()
    URL.revokeObjectURL(backing.src)
  }
  backing = blob ? new Audio(URL.createObjectURL(blob)) : undefined
}
let timer: number | undefined
export function stop() {
  backing?.pause()
  window.clearInterval(timer)
  void synth?.context.close()
  synth = undefined
}

export async function play(
  draft: Draft,
  start: number,
  show: (slot: number) => void,
  done: () => void,
  single = false,
  tone: Tone = 'piano',
) {
  stop()
  const track = draft.phrasing && !single ? demoTrack(draft.phrasing, draft.expression) : undefined
  const player = createSynth(tone)
  synth = player
  player.volume.value = 0.55
  await player.context.resume()
  if (synth !== player) return
  const step = 30 / draft.bpm
  const end = single ? start + 1 : draft.bars.length * 8
  if (!single && backing) {
    backing.currentTime = start * step
    backing.volume = 0.55
    await backing.play()
    if (synth !== player) return
  }
  const origin = player.context.currentTime + (backing && !single ? 0 : 0.05)
  let event = 0
  let next = start,
    shown = -1
  // 只排程接下来的少量音符，长曲和停止试听时均保持响应。
  function tick() {
    const now = player.context.currentTime - origin
    const cursor = start + Math.floor(now / step)
    if (cursor >= end && now >= (end - start) * step + (single ? 0.55 : 0.15)) {
      done()
      return
    }
    if (cursor >= start && cursor < end && shown !== cursor) {
      shown = cursor
      show(cursor)
    }
    while (track && event < track.length) {
      const item = track[event]!
      const at = item.start - start * step
      if (at >= now + 0.18) break
      const offset = Math.max(0, now - at)
      if (item.seconds - offset > 0.01)
        player.playDemo(track, event, origin + Math.max(at, now), offset, 1, draft.instrumental)
      event++
    }
    while (next < end && (next - start) * step < now + 0.18) {
      const bar = draft.bars[Math.floor(next / 8)]!
      const slot = next % 8
      const at = origin + (next - start) * step
      if (!backing && !single && slot % 4 === 0) {
        const keys = voicings[bar.chords[slot / 4]!]
        for (const midi of keys) player.play(midi, at, step * 3.8, 31)
      }
      const note = bar.slots[slot]
      if (!track && note?.midi) {
        let length = 1
        while (slot + length < 8 && !bar.slots[slot + length]) length++
        player.play(note.midi, at, single ? 0.75 : length * step + 0.1, note.velocity)
      }
      next++
    }
  }
  timer = window.setInterval(tick, 32)
  tick()
}
