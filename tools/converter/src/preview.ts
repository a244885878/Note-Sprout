import { demoTrack } from '../../../apps/desktop/src/library/score/phrasing'
import { createSynth, type Tone } from '../../../apps/desktop/src/piano/sound/sound'
import { prepareGrand, usesGrand } from '../../../apps/desktop/src/piano/sound/grand'
import { readBacking, recordedPcm } from '../../../apps/desktop/src/band/recording/recordingPcm'
import { voicings } from '../../../apps/desktop/src/library/score/arrangement'
import type { Draft } from './score'

let synth: ReturnType<typeof createSynth> | undefined
let backing: HTMLAudioElement | undefined
let recording: Blob | undefined
let samples: Promise<DataView | undefined> | undefined
let mix: { shared: boolean; instrumental: boolean } | undefined
let currentTone: Tone = 'piano'
function applyMix() {
  if (!mix) return
  const piano = currentTone === 'piano' && !mix.instrumental
  synth?.setRecording(true, piano ? 0.55 : undefined, mix.shared)
}
export function changeTone(tone: Tone) {
  currentTone = tone
  synth?.changeTone(tone)
  applyMix()
}
export function setBacking(blob?: Blob) {
  if (backing) {
    backing.pause()
    URL.revokeObjectURL(backing.src)
  }
  backing = blob ? new Audio(URL.createObjectURL(blob)) : undefined
  recording = blob
  samples = undefined
}
let timer: number | undefined
export function stop() {
  backing?.pause()
  window.clearInterval(timer)
  void synth?.context.close()
  synth = undefined
  mix = undefined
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
  currentTone = tone
  player.volume.value = 0.55
  await player.context.resume()
  if (synth !== player) return
  // 单文件版的采样已随页面下载。非钢琴开场也要允许中途切到钢琴。
  const vocal = !draft.instrumental && usesGrand(track)
  if (vocal) await prepareGrand()
  if (synth !== player) return
  const pcm =
    recording && !single
      ? await (samples ??= readBacking(recording).catch(() => undefined))
      : undefined
  if (synth !== player) return
  if (vocal) player.beginTake(track, pcm)
  const direct =
    pcm &&
    recordedPcm(player.context, { samples: pcm, bus: player.recordingBus(), volume: player.volume })
  if (backing && !single) {
    // 老版本伴奏仍可能经过独立的媒体元素播放，给两路叠加保留安全余量。
    mix = { shared: !!direct, instrumental: !!draft.instrumental }
    applyMix()
  }
  const step = 30 / draft.bpm
  const end = single ? start + 1 : draft.bars.length * 8
  if (!single && backing && !direct) {
    backing.currentTime = start * step
    backing.volume = 0.55
    await backing.play()
    if (synth !== player) return
  }
  const origin = player.context.currentTime + (backing && !single && !direct ? 0 : 0.05)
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
    direct?.schedule(origin + Math.max(0, now), start * step + Math.max(0, now))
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
