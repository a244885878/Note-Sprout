import { playableMidi } from '@notesprout/music-theory'
import type { BandTrack } from '../../../../src/band/playback/parts'
import type { PlayBand, createBand } from '../../../../src/band/playback/transport'

// 原曲的几次切分可能都在同一格内。按实测时间预排，每个起音都能独立取消。
// 起点包含、终点不含，选点、跟练交接和续播用同一判定。
export function recordedBand(
  track: BandTrack,
  eighth: number,
  play: PlayBand,
): ReturnType<typeof createBand> {
  const events = track.flatMap((hits, slot) =>
    hits.map((hit) => ({ at: slot + hit.delay / eighth, hit })),
  )
  const voices = new Map<number, { start: number; stop: number; release: () => void }>()
  let next = 0,
    pitch = 0,
    enabled = true,
    seek: number | undefined = 0
  const epsilon = 1e-8

  function cancel(after = -Infinity) {
    for (const [i, voice] of voices)
      if (voice.start > after) {
        voice.release()
        voices.delete(i)
        next = Math.min(next, i)
      }
  }
  function reset(start = 0) {
    cancel()
    next = 0
    seek = start
  }

  function schedule(now: number, slot: number, seconds: number, until = track.length) {
    if (!enabled) return
    for (const [i, voice] of voices) if (voice.stop <= now) voices.delete(i)
    const position = Math.max(seek ?? slot, slot)
    const first = seek !== undefined
    if (position >= until - epsilon || (position - slot) * seconds > 0.22) return
    seek = undefined
    for (; next < events.length; next++) {
      const { at, hit } = events[next]!
      if (at >= until - epsilon || (at - slot) * seconds > 0.22) break
      if (voices.has(next)) continue
      const pitched = hit.part === 'bass' || hit.part === 'chord'
      const skipped = position - at > epsilon ? position - at : 0
      if (!pitched && skipped && (first || skipped * seconds > 0.025)) continue
      const slots = hit.slots - (pitched ? skipped : 0)
      if (slots * seconds < 0.001) continue
      const time = now + Math.max(0, Math.max(at, position) - slot) * seconds
      // 处在持续音中间时从对应采样位置继续，不把气口之前的鼓点补回来。
      const event = {
        ...hit,
        slots,
        delay: 0,
        offset: pitched ? skipped * seconds : 0,
        midi: pitched && pitch ? playableMidi(hit.midi + pitch) : hit.midi,
      }
      const release = play(event, time, seconds)
      voices.set(next, { start: time, stop: time + Math.max(0.25, slots * seconds), release })
    }
  }

  // 鼓点不受移调影响。变速时由 cancel(now) 先撤掉未来的事件，
  // 正在响的鼓保留，贝斯和和弦按新调或新速度续播。
  function retune() {
    for (const [i, voice] of voices) {
      const part = events[i]!.hit.part
      if (part === 'chord' || part === 'bass') {
        voice.release()
        voices.delete(i)
      }
    }
    next = 0
    seek ??= 0
  }
  return {
    schedule,
    cancel,
    reset,
    switchBand(value) {
      enabled = value
      if (!enabled) reset()
    },
    setPitch(steps) {
      if (steps === pitch) return
      pitch = steps
      retune()
    },
    setSpeed(_speed, now) {
      cancel(now)
      retune()
    },
  }
}
