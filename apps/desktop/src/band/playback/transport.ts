import { playableMidi } from '@notesprout/music-theory'
import type { BandTrack, Hit } from './parts'

export type PlayBand = (hit: Hit, start: number, slotSeconds: number) => () => void

// 练习每次只允许排到当前目标音结束，示范和演奏则连续预排。
// 速度改变时只取消未来的拍子，关掉乐队时也要让已经发声的低音和和声淡出。
export function createBand(track: BandTrack, play: PlayBand, enabled: boolean) {
  const voices = new Map<number, { at: number; end: number; release: () => void }>()
  let next = 0
  let pitch = 0
  function cancel(after = -Infinity) {
    voices.forEach((voice, slot) => {
      if (voice.at > after) {
        voice.release()
        voices.delete(slot)
        next = Math.min(next, slot)
      }
    })
  }
  function reset(start = 0) {
    cancel()
    // 逐音选点可能落在两个八分格之间。合成伴奏从下一格排起，时钟仍保留小数位置。
    next = Math.ceil(start - 1e-8)
  }
  function schedule(now: number, slot: number, seconds: number, until = track.length) {
    if (!enabled) return
    voices.forEach(({ end }, key) => {
      if (end <= now) voices.delete(key)
    })
    next = Math.max(next, Math.ceil(slot - 0.025 / seconds))
    while (next < until && next < track.length) {
      const at = now + (next - slot) * seconds
      if (at > now + 0.22) break
      const hits = track[next]!
      const start = Math.max(now, at)
      const releases = hits.map((hit) => {
        const pitched = pitch && (hit.part === 'bass' || hit.part === 'chord')
        return play(
          pitched ? { ...hit, midi: playableMidi(hit.midi + pitch) } : hit,
          start,
          seconds,
        )
      })
      const end = start + Math.max(0.25, ...hits.map((hit) => hit.slots * seconds + hit.delay))
      voices.set(next++, {
        at: start,
        end,
        release: () => releases.forEach((release) => release()),
      })
    }
  }
  function switchBand(value: boolean) {
    enabled = value
    if (!enabled) reset()
  }
  return {
    schedule,
    cancel,
    reset,
    switchBand,
    setPitch(steps: number) {
      if (pitch === steps) return
      pitch = steps
      cancel()
    },
    setSpeed: (_rate: number, now: number) => cancel(now),
  }
}

export function createPracticeBand(
  band: ReturnType<typeof createBand> | undefined,
  clock: Pick<AudioContext, 'currentTime'>,
  eighth: number,
  speed: number,
  publishTime?: (seconds: number) => void,
) {
  let frame = 0
  let anchor = 0
  let from = 0
  let until = 0
  const position = () => from + ((clock.currentTime - anchor) * speed) / eighth
  function update() {
    const slot = position()
    publishTime?.(Math.min(slot, until - 0.001) * eighth)
    if (slot >= until) {
      band?.cancel(clock.currentTime)
      return
    }
    band?.schedule(clock.currentTime, slot, eighth / speed, until)
    frame = requestAnimationFrame(update)
  }
  function release() {
    cancelAnimationFrame(frame)
    band?.cancel(clock.currentTime)
    until = 0
  }
  function follow(start: number, duration: number, joined = false) {
    // 在拍点附近接指时只更换跟练的截止时间，不重复暂停、定位和启动录音。
    if (joined && until && Math.abs(position() - start) * eighth <= 0.08)
      cancelAnimationFrame(frame)
    else release()
    anchor = clock.currentTime
    from = start
    until = start + duration
    update()
  }
  function setSpeed(next: number) {
    if (next === speed) return
    if (until) {
      from = position()
      anchor = clock.currentTime
      band?.setSpeed(next, anchor)
    }
    speed = next
  }
  return {
    follow,
    release,
    setSpeed,
    switchBand: (enabled: boolean) => band?.switchBand(enabled),
    stop() {
      release()
      band?.reset()
    },
  }
}
