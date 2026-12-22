import { frequency } from '@notesprout/music-theory'
import type { DemoEvent } from '../library/phrasing'
import { timbres, type Tone } from './timbres'

export type DemoTrack = readonly DemoEvent[]
export type Release = (() => void) & {
  retime?: (now: number, offset: number, speed: number) => void
}

function valueAt(samples: number[], frame: number) {
  const i = Math.min(samples.length - 1, Math.floor(frame))
  const value = samples[i]!
  return value + ((samples[i + 1] ?? value) - value) * (frame - i)
}

// 每个乐句共用一根持续振荡的弦或气柱，换音时保留相位。真休止和大跳重新起音。
export function createLegato(context: AudioContext, output: AudioNode) {
  function open(track: DemoTrack, tone: Tone, wave: PeriodicWave, start: number) {
    const source = context.createOscillator()
    const volume = context.createGain()
    const gate = context.createGain()
    const color =
      timbres[tone].brightness || tone === 'saxophone' ? context.createBiquadFilter() : undefined
    source.setPeriodicWave(wave)
    if (color) source.connect(color).connect(volume)
    else source.connect(volume)
    volume.connect(gate).connect(output)
    source.start(start)
    return {
      source,
      color,
      level: volume.gain,
      gate: gate.gain,
      start,
      track,
      tone,
      index: -1,
      end: start,
      cut: Infinity,
      lastPitch: 0,
      lastLevel: 0,
    }
  }
  let active: ReturnType<typeof open> | undefined

  return function play(
    tone: Tone,
    wave: PeriodicWave,
    track: DemoTrack,
    index: number,
    start: number,
    offset: number,
    speed: number,
  ): Release {
    const note = track[index]!
    const curve = note.expression
    const pitch = frequency(note.midi)
    const { attack, gain, sustain, vibrato, brightness } = timbres[tone]
    const peak = gain * (note.velocity / 80) ** 1.5
    const interval = Math.abs(note.midi - (track[index - 1]?.midi ?? note.midi))
    const rest = active ? (start - active.end) * speed : Infinity
    const previous =
      active &&
      active.track === track &&
      active.index === index - 1 &&
      active.tone === tone &&
      interval <= 7 &&
      offset === 0 &&
      active.end + 0.065 > context.currentTime &&
      rest >= -1e-6 &&
      rest <= 0.09 + 1e-6
        ? active
        : undefined
    const phrase = previous ?? open(track, tone, wave, start)
    const { source, level, color, gate } = phrase
    const hz = source.frequency
    function target(seconds: number) {
      const frame = curve ? seconds / curve.step : 0
      const cents = curve
        ? valueAt(curve.cents, frame)
        : vibrato
          ? vibrato[1] * Math.sin(2 * Math.PI * vibrato[0] * seconds) * Math.min(1, seconds / 0.38)
          : 0
      const shape = curve
        ? valueAt(curve.levels, frame)
        : 1 - ((1 - (sustain ?? 1)) * seconds) / note.seconds
      return { pitch: pitch * 2 ** (cents / 1200), level: peak * shape }
    }

    function schedule(at: number, from: number, rate: number, retime = false) {
      const remaining = (note.seconds - from) / rate
      const end = at + remaining
      const initial = target(from)
      if (retime) {
        // 变速时取消后续音的调制与淡出，从原声时间轴上的同一帧接续。
        gate.cancelScheduledValues(at)
        gate.setValueAtTime(1, at)
        phrase.cut = Infinity
        hz.cancelScheduledValues(at)
        level.cancelScheduledValues(at)
        color?.frequency.cancelScheduledValues(at)
        hz.setValueAtTime(initial.pitch, at)
        level.setValueAtTime(initial.level, at)
      } else if (previous) {
        // 仅撤销上一音的尾音，保留边界处的音高与力度，避免重复触发起音。
        level.cancelScheduledValues(phrase.end + 1e-6)
        // 短辅音按原速时长换气，慢速不延长滑音，也不会把同一乐句切成两段。
        if (rest > 1e-6) {
          hz.setValueAtTime(phrase.lastPitch, at)
          level.linearRampToValueAtTime(phrase.lastLevel * (1 - rest / 0.11), at)
        }
      } else {
        hz.setValueAtTime(initial.pitch, at)
        level.setValueAtTime(0, at)
      }
      // 弱吹时收起高频，渐强时再打开，避免长音从头到尾保持同一种明亮度。
      if (tone === 'saxophone' && color && !previous) {
        color.frequency.setValueAtTime(Math.max(480, initial.pitch * 1.75), at)
      }
      if (brightness && color) {
        const [first, last, floor, delay] = brightness
        if (!previous && !retime) color.frequency.setValueAtTime(Math.min(12000, pitch * first), at)
        color.frequency.linearRampToValueAtTime(
          Math.min(12000, Math.max(pitch * last, floor)),
          at + Math.min(delay, remaining),
        )
      }
      const rise = previous ? (interval > 4 ? 0.012 : 0.024) : from ? 0.009 : attack
      const join = at + Math.min(rise, remaining * 0.32)
      const next = track[index + 1]
      const repeat =
        next && next.midi === note.midi && next.start - note.start - note.seconds < 0.045
      function ramp(time: number, weight = 1) {
        const point = target(Math.min(note.seconds, from + (time - at) * rate))
        if (tone === 'saxophone' && color) {
          const strength = Math.min(1, point.level / gain)
          color.frequency.linearRampToValueAtTime(
            Math.max(480, point.pitch * (1.55 + strength * 2.9)),
            time,
          )
        }
        hz.linearRampToValueAtTime(point.pitch, time)
        level.linearRampToValueAtTime(point.level * weight, time)
      }
      // 按原声帧的时间排入曲线。断点续播可从两帧之间开始，后面的音高峰谷不跟着平移。
      const step = curve?.step ?? (vibrato ? 0.02 : note.seconds)
      let frame = Math.floor(from / step) + 1
      if (!previous && !retime) {
        for (; frame * step < from + (join - at) * rate; frame++) {
          const time = at + (frame * step - from) / rate
          ramp(time, (time - at) / (join - at))
        }
      }
      ramp(join)
      for (; frame * step < note.seconds; frame++) {
        const time = at + (frame * step - from) / rate
        if (time > join + 1e-6) ramp(time)
      }
      const last = target(note.seconds)
      phrase.lastPitch = last.pitch
      phrase.lastLevel = last.level * (repeat ? 0.72 : 0.94)
      hz.linearRampToValueAtTime(phrase.lastPitch, end)
      level.linearRampToValueAtTime(phrase.lastLevel, end)
      level.linearRampToValueAtTime(0, end + 0.065)
      source.stop(end + 0.065)
      phrase.index = index
      phrase.end = end
      active = phrase
    }
    schedule(start, offset, speed)
    function release() {
      if (active === phrase) active = undefined
      const now = context.currentTime
      const cut = Math.max(now, start)
      if (cut >= phrase.cut || now >= phrase.end + 0.065) return
      phrase.cut = cut
      gate.setTargetAtTime(0, cut, 0.008)
      source.stop(now < phrase.start ? now : cut + 0.045)
    }
    release.retime = (at: number, from: number, rate: number) => schedule(at, from, rate, true)
    return release
  }
}
